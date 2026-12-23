/**
 * Custom error classes for MCP Server
 * Provides structured error handling with codes for client consumption
 */

export class MCPError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, statusCode: number = 500, details?: Record<string, unknown>) {
    super(message);
    this.name = 'MCPError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;

    // Maintains proper stack trace in V8 environments
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, MCPError);
    }
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      statusCode: this.statusCode,
      details: this.details,
    };
  }
}

// Authentication & Authorization Errors
export class AuthenticationError extends MCPError {
  constructor(message: string = 'Authentication required', details?: Record<string, unknown>) {
    super('AUTHENTICATION_FAILED', message, 401, details);
    this.name = 'AuthenticationError';
  }
}

export class AuthorizationError extends MCPError {
  constructor(message: string = 'Insufficient permissions', details?: Record<string, unknown>) {
    super('AUTHORIZATION_FAILED', message, 403, details);
    this.name = 'AuthorizationError';
  }
}

export class InvalidApiKeyError extends MCPError {
  constructor(message: string = 'Invalid or expired API key', details?: Record<string, unknown>) {
    super('INVALID_API_KEY', message, 401, details);
    this.name = 'InvalidApiKeyError';
  }
}

export class RateLimitError extends MCPError {
  public readonly retryAfterMs: number;

  constructor(retryAfterMs: number, message: string = 'Rate limit exceeded') {
    super('RATE_LIMIT_EXCEEDED', message, 429, { retryAfterMs });
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

// Validation Errors
export class ValidationError extends MCPError {
  public readonly fields: Record<string, string[]>;

  constructor(fields: Record<string, string[]>, message: string = 'Validation failed') {
    super('VALIDATION_ERROR', message, 400, { fields });
    this.name = 'ValidationError';
    this.fields = fields;
  }
}

// External Service Errors
export class ERPError extends MCPError {
  public readonly erpStatusCode: number;

  constructor(erpStatusCode: number, message: string, details?: Record<string, unknown>) {
    super('ERP_ERROR', message, 502, { ...details, erpStatusCode });
    this.name = 'ERPError';
    this.erpStatusCode = erpStatusCode;
  }
}

export class SupabaseError extends MCPError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('SUPABASE_ERROR', message, 502, details);
    this.name = 'SupabaseError';
  }
}

export class ExternalApiError extends MCPError {
  public readonly service: string;
  public readonly originalStatus?: number;

  constructor(service: string, message: string, originalStatus?: number, details?: Record<string, unknown>) {
    super('EXTERNAL_API_ERROR', `${service}: ${message}`, 502, { ...details, service, originalStatus });
    this.name = 'ExternalApiError';
    this.service = service;
    this.originalStatus = originalStatus;
  }
}

// Tool Execution Errors
export class ToolExecutionError extends MCPError {
  public readonly toolName: string;
  public readonly toolArgs: Record<string, unknown>;

  constructor(toolName: string, toolArgs: Record<string, unknown>, message: string, details?: Record<string, unknown>) {
    super('TOOL_EXECUTION_ERROR', `Tool '${toolName}': ${message}`, 500, { ...details, toolName, toolArgs });
    this.name = 'ToolExecutionError';
    this.toolName = toolName;
    this.toolArgs = toolArgs;
  }
}

export class ToolNotFoundError extends MCPError {
  constructor(toolName: string) {
    super('TOOL_NOT_FOUND', `Tool '${toolName}' not found`, 404, { toolName });
    this.name = 'ToolNotFoundError';
  }
}

// Security Errors
export class SqlInjectionAttemptError extends MCPError {
  constructor(field: string, value: string) {
    super('SQL_INJECTION_ATTEMPT', 'Potential SQL injection detected', 400, { field, value: '[REDACTED]' });
    this.name = 'SqlInjectionAttemptError';
  }
}

export class PiiDetectedError extends MCPError {
  constructor(field: string, type: string) {
    super('PII_DETECTED', 'Personally identifiable information detected in input', 400, { field, type });
    this.name = 'PiiDetectedError';
  }
}

// Helper to determine if error is operational (expected) vs programmer error
export function isOperationalError(error: Error): boolean {
  return error instanceof MCPError;
}

// Error code constants for client handling
export const ErrorCodes = {
  AUTHENTICATION_FAILED: 'AUTHENTICATION_FAILED',
  AUTHORIZATION_FAILED: 'AUTHORIZATION_FAILED',
  INVALID_API_KEY: 'INVALID_API_KEY',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  ERP_ERROR: 'ERP_ERROR',
  SUPABASE_ERROR: 'SUPABASE_ERROR',
  EXTERNAL_API_ERROR: 'EXTERNAL_API_ERROR',
  TOOL_EXECUTION_ERROR: 'TOOL_EXECUTION_ERROR',
  TOOL_NOT_FOUND: 'TOOL_NOT_FOUND',
  SQL_INJECTION_ATTEMPT: 'SQL_INJECTION_ATTEMPT',
  PII_DETECTED: 'PII_DETECTED',
} as const;

export type ErrorCode = typeof ErrorCodes[keyof typeof ErrorCodes];