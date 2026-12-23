import { z } from 'zod';
import dotenv from 'dotenv';

// Load .env file
dotenv.config();

/**
 * Environment configuration schema with validation
 * All values validated at startup - fails fast on invalid config
 */
const EnvSchema = z.object({
  // ERP REST API
  ERP_API_URL: z.string().url().default('http://localhost:3000'),
  ERP_API_KEY: z.string().min(1, 'ERP_API_KEY is required'),

  // Supabase Direct Access
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1, 'SUPABASE_SERVICE_ROLE_KEY is required'),

  // MCP Server Auth
  MCP_AUTH_API_KEY: z.string().min(1, 'MCP_AUTH_API_KEY is required'),
  MCP_RATE_LIMIT_RPS: z.coerce.number().int().positive().default(10),
  MCP_RATE_LIMIT_BURST: z.coerce.number().int().positive().default(100),

  // Transport
  MCP_TRANSPORT: z.enum(['stdio', 'http']).default('stdio'),
  MCP_HTTP_PORT: z.coerce.number().int().positive().default(3001),

  // Logging
  MCP_LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  MCP_AUDIT_LOG_PATH: z.string().default('./logs/mcp-audit.log'),
  MCP_AUDIT_LOG_MAX_FILES: z.coerce.number().int().positive().default(30),
  MCP_AUDIT_LOG_MAX_SIZE: z.string().default('10m'),

  // Security
  MCP_SQL_GUARD_ENABLED: z.coerce.boolean().default(true),
  MCP_PII_MASKING_ENABLED: z.coerce.boolean().default(true),

  // External APIs
  TAVILY_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  WHATSAPP_EVOLUTION_API_URL: z.string().url().optional(),
  WHATSAPP_EVOLUTION_API_KEY: z.string().optional(),
});

/**
 * Parsed and validated configuration
 * Throws ZodError if any required variable is missing or invalid
 */
export const config = EnvSchema.parse(process.env);

/**
 * Type-safe config access
 */
export type Config = z.infer<typeof EnvSchema>;

/**
 * Helper to get config with defaults for optional values
 */
export function getConfig(): Config {
  return config;
}

/**
 * Validate that external API keys are present when needed
 * Call this before using tools that require external APIs
 */
export function validateExternalApis(required: string[]): void {
  const missing = required.filter(key => !config[key as keyof Config]);
  if (missing.length > 0) {
    throw new Error(`Missing required external API keys: ${missing.join(', ')}`);
  }
}