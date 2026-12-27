import crypto from 'node:crypto';
import type { Server } from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config, getAllowedMcpApiKeys, MCP_SERVER_VERSION } from '../config.js';
import { createMcpServer, registerAllTools } from '../server.js';
import { initializeAuditLogger } from '../security/audit-logger.js';

const RATE_LIMIT_BUCKETS = new Map<string, { count: number; resetAt: number }>();

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getRequestHostName(req: Request): string {
  const raw = req.headers.host || '';
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end >= 0 ? raw.slice(1, end).toLowerCase() : raw.toLowerCase();
  }
  return raw.split(':')[0].toLowerCase();
}

function enforceAllowedHosts(req: Request, res: Response, next: NextFunction): void {
  const configured = config.MCP_ALLOWED_HOSTS.split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (configured.length === 0 || configured.includes('*')) {
    next();
    return;
  }
  const host = getRequestHostName(req);
  if (!host || !configured.includes(host)) {
    res.status(403).json({
      error: { code: 'FORBIDDEN_HOST', message: 'Host não permitido para este servidor MCP.' },
    });
    return;
  }
  next();
}

function requireMcpAuth(req: Request, res: Response, next: NextFunction): void {
  const allowedKeys = getAllowedMcpApiKeys();
  if (allowedKeys.length === 0) {
    res.status(401).json({
      error: {
        code: 'AUTH_NOT_CONFIGURED',
        message: 'Nenhuma chave MCP_AUTH_API_KEY/MCP_API_KEYS configurada no servidor.',
      },
    });
    return;
  }

  const header = req.headers.authorization || '';
  const apiKeyHeader = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
  const bearerToken = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  const token = bearerToken || apiKeyHeader;

  if (!token || !allowedKeys.some((expected) => timingSafeMatch(token, expected))) {
    res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Token Bearer ou x-api-key inválido ou ausente.' },
    });
    return;
  }

  (req as Request & { mcpClientKeyHash?: string }).mcpClientKeyHash = crypto
    .createHash('sha256')
    .update(token)
    .digest('hex')
    .slice(0, 12);
  next();
}

function enforceRateLimit(req: Request, res: Response, next: NextFunction): void {
  const key =
    (req as Request & { mcpClientKeyHash?: string }).mcpClientKeyHash || req.ip || 'anonymous';
  const now = Date.now();
  const bucket = RATE_LIMIT_BUCKETS.get(key);

  if (!bucket || now >= bucket.resetAt) {
    RATE_LIMIT_BUCKETS.set(key, { count: 1, resetAt: now + config.MCP_RATE_LIMIT_WINDOW_MS });
    next();
    return;
  }

  if (bucket.count >= config.MCP_RATE_LIMIT_MAX) {
    res.status(429).json({
      error: { code: 'RATE_LIMITED', message: 'Limite de requisições MCP excedido. Tente novamente.' },
    });
    return;
  }

  bucket.count += 1;
  next();
}

export async function startHttpTransport(): Promise<Server> {
  const logger = initializeAuditLogger();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4.3mb' }));

  const corsOrigins = config.MCP_CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (corsOrigins.length > 0) {
    app.use(
      cors({
        origin: (origin, cb) => {
          if (!origin || corsOrigins.includes(origin)) cb(null, true);
          else cb(null, false);
        },
        credentials: false,
      }),
    );
  }

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      transport: 'http',
      version: MCP_SERVER_VERSION,
      authConfigured: getAllowedMcpApiKeys().length > 0,
      erpApiUrl: config.ERP_API_URL,
    });
  });

  app.post('/mcp', enforceAllowedHosts, requireMcpAuth, enforceRateLimit, async (req, res) => {
    const server = createMcpServer();
    registerAllTools(server);

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      logger.error('Failed to handle MCP HTTP request', {
        err: error instanceof Error ? error.message : String(error),
      });
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  });

  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed in stateless Streamable HTTP mode. Use POST /mcp.',
      },
      id: null,
    });
  };

  app.get('/mcp', enforceAllowedHosts, requireMcpAuth, methodNotAllowed);
  app.delete('/mcp', enforceAllowedHosts, requireMcpAuth, methodNotAllowed);

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logger.error('Unhandled HTTP transport error', { err: err.message });
    if (!res.headersSent) {
      res.status(500).json({
        error: { code: 'INTERNAL_ERROR', message: 'Erro interno no servidor MCP HTTP.' },
      });
    }
  });

  return await new Promise<Server>((resolve) => {
    const httpServer = app.listen(config.MCP_HTTP_PORT, config.MCP_HTTP_HOST, () => {
      logger.info('MCP Server listening over Streamable HTTP', {
        url: `http://${config.MCP_HTTP_HOST}:${config.MCP_HTTP_PORT}/mcp`,
        version: MCP_SERVER_VERSION,
        authConfigured: getAllowedMcpApiKeys().length > 0,
      });
      resolve(httpServer);
    });

    const shutdown = () => {
      logger.info('Shutting down MCP HTTP server');
      httpServer.close(() => process.exit(0));
    };

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });
}