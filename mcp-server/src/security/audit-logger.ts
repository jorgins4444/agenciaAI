/**
 * Structured Audit Logging for MCP Server
 * Logs to both file (Pino) and Supabase (for querying/analysis)
 */

import pino, { Logger, LoggerOptions } from 'pino';
import { createWriteStream } from 'fs';
import { resolve } from 'path';
import { mkdirSync, existsSync } from 'fs';
import { config } from '../config.js';
import { maskPiiInObject } from './pii-masker.js';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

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
let isInitialized = false;

/**
 * Initialize the audit logger
 * Creates Pino logger with file transport and Supabase client
 */
export function initializeAuditLogger(): AuditLogger {
  if (isInitialized && pinoLogger) {
    return createAuditLoggerInterface();
  }

  // Ensure log directory exists
  const logPath = resolve(config.MCP_AUDIT_LOG_PATH);
  const logDir = logPath.substring(0, logPath.lastIndexOf('/'));
  if (!existsSync(logDir)) {
    mkdirSync(logDir, { recursive: true });
  }

  // Create Pino logger with file transport
  const fileStream = createWriteStream(logPath, { flags: 'a' });

  const pinoOptions: LoggerOptions = {
    level: config.MCP_LOG_LEVEL,
    formatters: {
      level: (label) => ({ level: label }),
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: {
      req: (req) => maskPiiInObject(req as Record<string, unknown>),
      res: (res) => maskPiiInObject(res as Record<string, unknown>),
      err: pino.stdSerializers.err,
    },
  };

  // Pretty print for development, file for production
  if (process.env.NODE_ENV !== 'production') {
    pinoLogger = pino({
      ...pinoOptions,
      transport: {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'HH:MM:ss Z' },
      },
    });
  } else {
    pinoLogger = pino(pinoOptions, fileStream);
  }

  // Initialize Supabase client for audit log persistence
  try {
    supabaseClient = createClient(
      config.SUPABASE_URL,
      config.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false } }
    );
  } catch (error) {
    pinoLogger.warn({ err: error }, 'Failed to initialize Supabase client for audit logs');
  }

  isInitialized = true;
  return createAuditLoggerInterface();
}

/**
 * Create the audit logger interface
 */
function createAuditLoggerInterface(): AuditLogger {
  const logger = pinoLogger!;

  return {
    async log(entry: AuditLogEntry): Promise<void> {
      // 1. Log to Pino (file/console) with PII masking
      const maskedEntry = {
        ...entry,
        tool_args: config.MCP_PII_MASKING_ENABLED ? maskPiiInObject(entry.tool_args) : entry.tool_args,
      };

      if (entry.result === 'success') {
        logger.info(maskedEntry, `MCP Tool Executed: ${entry.tool_name}`);
      } else {
        logger.error(maskedEntry, `MCP Tool Failed: ${entry.tool_name}`);
      }

      // 2. Persist to Supabase (async, fire-and-forget)
      if (supabaseClient) {
        persistToSupabase(entry).catch(err => {
          logger.error({ err }, 'Failed to persist audit log to Supabase');
        });
      }
    },

    info(message: string, meta?: Record<string, unknown>): void {
      logger.info(meta, message);
    },

    warn(message: string, meta?: Record<string, unknown>): void {
      logger.warn(meta, message);
    },

    error(message: string, meta?: Record<string, unknown>): void {
      logger.error(meta, message);
    },

    debug(message: string, meta?: Record<string, unknown>): void {
      logger.debug(meta, message);
    },
  };
}

/**
 * Persist audit log entry to Supabase
 * Table: mcp_audit_logs (needs to be created via migration)
 */
async function persistToSupabase(entry: AuditLogEntry): Promise<void> {
  if (!supabaseClient) return;

  const { error } = await supabaseClient
    .from('mcp_audit_logs')
    .insert({
      mcp_key_id: entry.mcp_key_id,
      company_id: entry.company_id,
      tool_name: entry.tool_name,
      tool_args: config.MCP_PII_MASKING_ENABLED ? maskPiiInObject(entry.tool_args) : entry.tool_args,
      result: entry.result,
      error_message: entry.error_message,
      error_code: entry.error_code,
      duration_ms: entry.duration_ms,
      ip_address: entry.ip_address,
      user_agent: entry.user_agent,
      transport: entry.transport,
      created_at: entry.timestamp,
    });

  if (error) {
    throw new Error(`Supabase audit log insert failed: ${error.message}`);
  }
}

/**
 * Get the Pino logger instance (for direct use if needed)
 */
export function getPinoLogger(): Logger | null {
  return pinoLogger;
}

/**
 * Create a child logger with bound context
 */
export function createChildLogger(bindings: Record<string, unknown>): Logger {
  if (!pinoLogger) {
    initializeAuditLogger();
  }
  return pinoLogger!.child(bindings);
}

/**
 * Migration SQL for mcp_audit_logs table
 * Run this in Supabase to create the audit log table
 */
export const AUDIT_LOG_MIGRATION_SQL = `
-- MCP Audit Logs Table
CREATE TABLE IF NOT EXISTS public.mcp_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  mcp_key_id TEXT NOT NULL,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  tool_args JSONB NOT NULL DEFAULT '{}',
  result TEXT NOT NULL CHECK (result IN ('success', 'error')),
  error_message TEXT,
  error_code TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  ip_address INET,
  user_agent TEXT,
  transport TEXT NOT NULL CHECK (transport IN ('stdio', 'http')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_mcp_audit_company_time
  ON public.mcp_audit_logs (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mcp_audit_key_time
  ON public.mcp_audit_logs (mcp_key_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mcp_audit_tool_result
  ON public.mcp_audit_logs (tool_name, result, created_at DESC);

-- Enable RLS
ALTER TABLE public.mcp_audit_logs ENABLE ROW LEVEL SECURITY;

-- Policy: Company admins can view their audit logs
DROP POLICY IF EXISTS company_admin_mcp_audit_policy ON public.mcp_audit_logs;
CREATE POLICY company_admin_mcp_audit_policy ON public.mcp_audit_logs
  FOR SELECT USING (
    company_id IN (
      SELECT company_id FROM public.profiles WHERE id = auth.uid()
    )
  );

-- Policy: Service role can insert (for MCP server)
DROP POLICY IF EXISTS service_role_mcp_audit_insert ON public.mcp_audit_logs;
CREATE POLICY service_role_mcp_audit_insert ON public.mcp_audit_logs
  FOR INSERT WITH CHECK (true);
`;

/**
 * Helper to create audit log entry from tool execution
 */
export function createAuditEntry(
  params: {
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
  }
): AuditLogEntry {
  return {
    timestamp: new Date().toISOString(),
    mcp_key_id: params.mcpKeyId,
    company_id: params.companyId,
    tool_name: params.toolName,
    tool_args: params.toolArgs,
    result: params.result,
    error_message: params.error?.message,
    error_code: params.error instanceof Error && 'code' in params.error
      ? (params.error as any).code
      : undefined,
    duration_ms: params.durationMs,
    ip_address: params.ipAddress,
    user_agent: params.userAgent,
    transport: params.transport,
  };
}