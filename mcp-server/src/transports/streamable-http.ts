/**
 * Streamable HTTP Transport for MCP Server
 * Used for remote MCP connections (production deployment)
 */

import express, { Request, Response, NextFunction, Express } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { initializeAuditLogger, AuditLogger, createAuditEntry, getPinoLogger } from '../security/audit-logger.js';
import { config } from '../config.js';
import { createMcpServer, registerAllTools } from '../server.js';
import { validateObjectSqlSafe } from '../security/sql-guard.js';
import { maskPiiInObject } from '../security/pii-masker.js';
import { AuthenticationError, InvalidApiKeyError, RateLimitError } from '../utils/errors.js';
import { verifyApiKey, generateRandomString } from '../utils/helpers.js';

export interface HttpTransportOptions {
  port?: number;
  host?: string;
  corsOrigins?: string[];
}

interface AuthenticatedRequest extends Request {
  mcpKeyId?: string;
  companyId?: string;
  scopes?: string[];
}

/**
 * In-memory store for session transports (in production, use Redis)
 */
const sessionTransports = new Map<string, StreamableHTTPServerTransport>();

/**
 * Rate limiter using token bucket algorithm (in-memory, use Redis for production)
 */
interface RateLimitBucket {
  tokens: number;
  lastRefill: number;
}

const rateLimitBuckets = new Map<string, RateLimitBucket>();

function checkRateLimit(key: string, maxTokens: number, refillRatePerSec: number): { allowed: boolean; retryAfterMs?: number } {
  const now = Date.now();
  let bucket = rateLimitBuckets.get(key);

  if (!bucket) {
    bucket = { tokens: maxTokens, lastRefill: now };
    rateLimitBuckets.set(key, bucket);
  }

  // Refill tokens based on time elapsed
  const elapsedSec = (now - bucket.lastRefill) / 1000;
  bucket.tokens = Math.min(maxTokens, bucket.tokens + elapsedSec * refillRatePerSec);
  bucket.lastRefill = now;

  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return { allowed: true };
  }

  const retryAfterMs = Math.ceil((1 - bucket.tokens) / refillRatePerSec * 1000);
  return { allowed: false, retryAfterMs };
}

/**
 * Clean up old rate limit buckets periodically
 */
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateLimitBuckets.entries()) {
    if (now - bucket.lastRefill > 3600000) { // 1 hour
      rateLimitBuckets.delete(key);
    }
  }
}, 300000); // Every 5 minutes

/**
 * API Key verification middleware
 */
async function authenticateApiKey(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  // Skip auth for health check endpoint
  if (req.path === '/health' || req.path === '/health/') {
    return next();
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid Authorization header' });
    return;
  }

  const apiKey = authHeader.substring(7); // Remove 'Bearer '

  // In production, validate against hashed keys in Supabase
  // For now, validate against environment variable or mock
  const validKeys = config.MCP_API_KEYS.split(',').map(k => k.trim()).filter(Boolean);

  let keyData: { keyId: string; companyId: string; scopes: string[] } | null = null;

  if (validKeys.includes(apiKey)) {
    // Simple validation - in production, lookup in database
    keyData = {
      keyId: generateRandomString(16),
      companyId: 'default-company', // Would come from key metadata
      scopes: ['leads:read', 'leads:write', 'clients:read', 'clients:write', 'products:read', 'products:write',
        'proposals:read', 'proposals:write', 'sales:read', 'sales:write', 'financials:read', 'financials:write',
        'intel:read', 'admin:all'],
    };
  } else {
    // Check against stored hashed keys (Supabase)
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const supabase = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY);

      const { data: keys, error } = await supabase
        .from('mcp_api_keys')
        .select('id, key_hash, company_id, scopes, expires_at, revoked')
        .eq('revoked', false);

      if (!error && keys) {
        for (const key of keys) {
          if (key.expires_at && new Date(key.expires_at) < new Date()) continue;

          const isValid = await verifyApiKey(apiKey, key.key_hash);
          if (isValid) {
            keyData = {
              keyId: key.id,
              companyId: key.company_id,
              scopes: key.scopes || [],
            };
            break;
          }
        }
      }
    } catch (error) {
      // Fall through to error
    }
  }

  if (!keyData) {
    const logger = getPinoLogger();
    logger?.warn({ ip: req.ip, path: req.path }, 'Invalid API key attempt');
    throw new InvalidApiKeyError();
  }

  // Check if key has required scope for this tool (will be checked per-tool)
  req.mcpKeyId = keyData.keyId;
  req.companyId = keyData.companyId;
  req.scopes = keyData.scopes;

  next();
}

/**
 * Rate limiting middleware
 */
function rateLimitMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const key = req.mcpKeyId || req.ip || 'anonymous';
  const { allowed, retryAfterMs } = checkRateLimit(
    `ratelimit:${key}`,
    config.MCP_RATE_LIMIT_MAX,
    config.MCP_RATE_LIMIT_WINDOW_MS / 1000
  );

  if (!allowed) {
    const logger = getPinoLogger();
    logger?.warn({ key, path: req.path }, 'Rate limit exceeded');
    throw new RateLimitError(retryAfterMs || config.MCP_RATE_LIMIT_WINDOW_MS);
  }

  next();
}

/**
 * Scope validation middleware factory
 */
function createScopeMiddleware(requiredScopes: string | string[]) {
  const scopes = Array.isArray(requiredScopes) ? requiredScopes : [requiredScopes];

  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const hasScope = scopes.some(scope =>
      req.scopes?.includes(scope) || req.scopes?.includes('admin:all')
    );

    if (!hasScope) {
      const logger = getPinoLogger();
      logger?.warn(
        { keyId: req.mcpKeyId, required: scopes, has: req.scopes },
        'Insufficient scope for tool'
      );
      throw new AuthenticationError(`Required scope: ${scopes.join(' or ')}`);
    }

    next();
  };
}

/**
 * Request logging middleware
 */
function requestLoggerMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const startTime = Date.now();
  const logger = getPinoLogger();

  res.on('finish', () => {
    const durationMs = Date.now() - startTime;
    logger?.info({
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs,
      keyId: req.mcpKeyId,
      companyId: req.companyId,
      ip: req.ip,
    }, 'HTTP Request');
  });

  next();
}

/**
 * Error handling middleware
 */
function errorHandler(err: Error, req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const logger = getPinoLogger();
  const statusCode = 'statusCode' in err ? (err as any).statusCode : 500;
  const code = 'code' in err ? (err as any).code : 'INTERNAL_ERROR';

  logger?.error({ err, path: req.path, keyId: req.mcpKeyId }, 'Request error');

  res.status(statusCode).json({
    error: {
      code,
      message: err.message,
      details: 'details' in err ? (err as any).details : undefined,
    },
  });
}

/**
 * Initialize and start Streamable HTTP transport
 */
export async function startHttpTransport(options: HttpTransportOptions = {}): Promise<Express> {
  const logger = initializeAuditLogger();
  logger.info('Starting MCP Server with Streamable HTTP transport');

  const app = express();

  // Middleware
  app.use(express.json({ limit: '10mb' }));
  app.use(requestLoggerMiddleware);
  app.use(authenticateApiKey);
  app.use(rateLimitMiddleware);

  // CORS
  if (options.corsOrigins && options.corsOrigins.length > 0) {
    const cors = (await import('cors')).default;
    app.use(cors({
      origin: options.corsOrigins,
      credentials: true,
    }));
  }

  // Health check endpoint (no auth required)
  app.get('/health', (req: Request, res: Response) => {
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: config.npm_package_version || '1.0.0',
    });
  });

  // MCP endpoint - Streamable HTTP
  app.post('/mcp', async (req: AuthenticatedRequest, res: Response) => {
    // Create a new transport for each request (stateless)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => req.mcpKeyId || generateRandomString(16),
      // Enable DNS rebinding protection
      enableDnsRebindingProtection: true,
      allowedHosts: config.MCP_ALLOWED_HOSTS?.split(',') || ['localhost', '127.0.0.1'],
    });

    // Create server instance for this request
    const server = createMcpServer();
    registerAllTools(server);

    // Wrap tool execution with audit logging
    wrapToolExecutionForHttp(server, req, logger);

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      logger.error({ err: error }, 'Error handling MCP request');
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' });
      }
    } finally {
      // Clean up transport
      await transport.close();
    }
  });

  // Handle GET for Server-Sent Events (if needed)
  app.get('/mcp', async (req: AuthenticatedRequest, res: Response) => {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => req.mcpKeyId || generateRandomString(16),
      enableDnsRebindingProtection: true,
      allowedHosts: config.MCP_ALLOWED_HOSTS?.split(',') || ['localhost', '127.0.0.1'],
    });

    const server = createMcpServer();
    registerAllTools(server);
    wrapToolExecutionForHttp(server, req, logger);

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      logger.error({ err: error }, 'Error handling MCP GET request');
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' });
      }
    } finally {
      await transport.close();
    }
  });

  // Error handler (must be last)
  app.use(errorHandler);

  // Start server
  const port = options.port || config.MCP_HTTP_PORT;
  const host = options.host || config.MCP_HTTP_HOST;

  return new Promise((resolve) => {
    const server = app.listen(port, host, () => {
      logger.info(`MCP HTTP Server listening on http://${host}:${port}`);
      logger.info(`MCP endpoint: http://${host}:${port}/mcp`);
      logger.info(`Health check: http://${host}:${port}/health`);
    });

    // Graceful shutdown
    process.on('SIGTERM', async () => {
      logger.info('SIGTERM received, shutting down gracefully');
      server.close(() => {
        logger.info('Server closed');
        process.exit(0);
      });
    });

    resolve(app);
  });
}

/**
 * Wrap tool execution for HTTP transport
 */
function wrapToolExecutionForHttp(
  server: McpServer,
  req: AuthenticatedRequest,
  logger: AuditLogger
): void {
  const originalRegisterTool = server.registerTool.bind(server);

  server.registerTool = function(name: string, schema: any, handler: any) {
    const wrappedHandler = async (args: Record<string, unknown>, extra: any) => {
      const startTime = Date.now();

      // Validate arguments for SQL injection
      try {
        validateObjectSqlSafe(args, name);
      } catch (error) {
        logger.error({ err: error, tool: name, args: maskPiiInObject(args), keyId: req.mcpKeyId }, 'SQL injection attempt blocked');
        throw error;
      }

      let result: any;
      let error: Error | null = null;

      try {
        // Add auth context to extra
        const enhancedExtra = {
          ...extra,
          mcpKeyId: req.mcpKeyId,
          companyId: req.companyId,
          scopes: req.scopes,
        };
        result = await handler(args, enhancedExtra);
      } catch (err) {
        error = err as Error;
        throw err;
      } finally {
        const durationMs = Date.now() - startTime;

        // Create and log audit entry
        const auditEntry = createAuditEntry({
          mcpKeyId: req.mcpKeyId || 'unknown',
          companyId: req.companyId || 'unknown',
          toolName: name,
          toolArgs: args,
          result: error ? 'error' : 'success',
          error: error || undefined,
          durationMs,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          transport: 'http',
        });

        await logger.log(auditEntry);
      }

      return result;
    };

    return originalRegisterTool(name, schema, wrappedHandler);
  };
}

/**
 * Create a standalone HTTP server runner
 */
export async function runHttpServer(options: HttpTransportOptions = {}): Promise<void> {
  try {
    await startHttpTransport(options);
  } catch (error) {
    const logger = initializeAuditLogger();
    logger.error({ err: error }, 'Failed to start HTTP server');
    process.exit(1);
  }
}

// Auto-run if this is the main module
if (import.meta.url === `file://${process.argv[1]}`) {
  runHttpServer().catch(console.error);
}