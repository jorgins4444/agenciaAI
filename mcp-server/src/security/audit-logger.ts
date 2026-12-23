import pino, { type Logger } from 'pino';
import { existsSync, mkdirSync, createWriteStream } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import { maskPiiInObject } from './pii-masker.js';

export interface AuditLogEntry {
  timestamp: string;
  mcp_key_id: string;
  company_id: string;
  tool_name: string;
  tool_args: Record<string, unknown>;
  result: 'success' | 'error';
  error_message?: string;
  error_code?: string;
  duration_ms: number;
  ip_address?: string;
  user_agent?: string;
  transport: 'stdio' | 'http';
}

export interface AuditLogger {
  log(entry: AuditLogEntry): Promise<void>;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  debug(message: string, meta?: Record<string, unknown>): void;
}

let supabaseClient: SupabaseClient | null = null;
let pinoLogger: Logger | null = null;

export function initializeAuditLogger(): AuditLogger {
  if (!pinoLogger) {
    // Em transporte stdio, stdout é reservado estritamente para JSON-RPC do MCP!
    const isStdio = (process.env.MCP_TRANSPORT || config.MCP_TRANSPORT) === 'stdio';
    let destination: pino.DestinationStream = pino.destination(2); // stderr

    if (!isStdio) {
      try {
        const logPath = resolve(config.MCP_AUDIT_LOG_PATH);
        const logDir = dirname(logPath);
        if (!existsSync(logDir)) {
          mkdirSync(logDir, { recursive: true });
        }
        destination = createWriteStream(logPath, { flags: 'a' });
      } catch {
        destination = pino.destination(2);
      }
    }

    pinoLogger = pino(
      {
        level: config.MCP_LOG_LEVEL,
        timestamp: pino.stdTimeFunctions.isoTime,
        formatters: {
          level: (label) => ({ level: label }),
        },
      },
      destination,
    );

    if (config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY) {
      try {
        supabaseClient = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
      } catch {
        supabaseClient = null;
      }
    }
  }

  const logger = pinoLogger;

  return {
    async log(entry: AuditLogEntry): Promise<void> {
      const maskedArgs = config.MCP_PII_MASKING_ENABLED
        ? maskPiiInObject(entry.tool_args)
        : entry.tool_args;
      const payload = { ...entry, tool_args: maskedArgs };

      if (entry.result === 'success') {
        logger.info(payload, `MCP tool executed: ${entry.tool_name}`);
      } else {
        logger.error(payload, `MCP tool failed: ${entry.tool_name}`);
      }

      if (supabaseClient) {
        supabaseClient
          .from('mcp_audit_logs')
          .insert({
            mcp_key_id: entry.mcp_key_id,
            company_id: entry.company_id,
            tool_name: entry.tool_name,
            tool_args: maskedArgs,
            result: entry.result,
            error_message: entry.error_message,
            error_code: entry.error_code,
            duration_ms: entry.duration_ms,
            ip_address: entry.ip_address || null,
            user_agent: entry.user_agent || null,
            transport: entry.transport,
            created_at: entry.timestamp,
          })
          .then(({ error }) => {
            if (error) {
              logger.debug({ err: error.message }, 'Audit log not persisted to Supabase');
            }
          });
      }
    },
    info(message: string, meta?: Record<string, unknown>): void {
      if (meta) logger.info(meta, message);
      else logger.info(message);
    },
    warn(message: string, meta?: Record<string, unknown>): void {
      if (meta) logger.warn(meta, message);
      else logger.warn(message);
    },
    error(message: string, meta?: Record<string, unknown>): void {
      if (meta) logger.error(meta, message);
      else logger.error(message);
    },
    debug(message: string, meta?: Record<string, unknown>): void {
      if (meta) logger.debug(meta, message);
      else logger.debug(message);
    },
  };
}

export function getPinoLogger(): Logger | null {
  return pinoLogger;
}

export function createAuditEntry(params: {
  mcpKeyId: string;
  companyId: string;
  toolName: string;
  toolArgs: Record<string, unknown>;
  result: 'success' | 'error';
  error?: Error;
  durationMs: number;
  ipAddress?: string;
  userAgent?: string;
  transport: 'stdio' | 'http';
}): AuditLogEntry {
  return {
    timestamp: new Date().toISOString(),
    mcp_key_id: params.mcpKeyId,
    company_id: params.companyId,
    tool_name: params.toolName,
    tool_args: params.toolArgs,
    result: params.result,
    error_message: params.error?.message,
    error_code:
      params.error && 'code' in params.error ? String((params.error as { code?: unknown }).code) : undefined,
    duration_ms: params.durationMs,
    ip_address: params.ipAddress,
    user_agent: params.userAgent,
    transport: params.transport,
  };
}