import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const EnvSchema = z.object({
  // ERP REST API (server.ts)
  ERP_API_URL: z.string().url().default('http://localhost:3000'),
  ERP_API_KEY: z.string().optional().default(''),
  ERP_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),

  // Supabase (opcional)
  SUPABASE_URL: z.string().optional().default(''),
  SUPABASE_ANON_KEY: z.string().optional().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),

  // Autenticação do servidor MCP (HTTP)
  MCP_AUTH_API_KEY: z.string().optional().default(''),
  MCP_API_KEYS: z.string().optional().default(''),
  MCP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  MCP_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),

  // Transporte
  MCP_TRANSPORT: z.enum(['stdio', 'http']).default('stdio'),
  MCP_HTTP_PORT: z.coerce.number().int().positive().default(3001),
  MCP_HTTP_HOST: z.string().default('127.0.0.1'),
  MCP_ALLOWED_HOSTS: z.string().optional().default('localhost,127.0.0.1'),
  MCP_CORS_ORIGINS: z.string().optional().default(''),

  // Contexto padrão
  DEFAULT_COMPANY_ID: z.string().default('00000000-0000-0000-0000-000000000001'),

  // Logging e segurança
  MCP_LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  MCP_AUDIT_LOG_PATH: z.string().default('./logs/mcp-audit.log'),
  MCP_SQL_GUARD_ENABLED: z.coerce.boolean().default(true),
  MCP_PII_MASKING_ENABLED: z.coerce.boolean().default(true),
});

export type Config = z.infer<typeof EnvSchema>;
export const config: Config = EnvSchema.parse(process.env);
export const MCP_SERVER_VERSION = '1.0.0';

export function getConfig(): Config {
  return config;
}

export function getAllowedMcpApiKeys(): string[] {
  const keys = [
    ...(config.MCP_AUTH_API_KEY ? [config.MCP_AUTH_API_KEY] : []),
    ...config.MCP_API_KEYS.split(','),
  ]
    .map((k) => k.trim())
    .filter(Boolean);
  return Array.from(new Set(keys));
}