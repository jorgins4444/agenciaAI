/**
 * SQL Injection Prevention Guard
 * Defense-in-depth: validates inputs against common SQL injection patterns
 * NOTE: Primary protection is parameterized queries / prepared statements.
 * This is an additional layer for logging and blocking obvious attempts.
 */

import { SqlInjectionAttemptError } from '../utils/errors.js';

// Common SQL injection patterns (case-insensitive)
const SQL_INJECTION_PATTERNS = [
  // Comment terminators
  /\s--\s/,
  /\s--$/,
  /#/,
  /\/\*/,
  /\*\//,

  // Union attacks
  /\bUNION\s+(ALL\s+)?SELECT\b/i,

  // Boolean-based blind SQLi
  /\bOR\s+\d+\s*=\s*\d+/i,
  /\bAND\s+\d+\s*=\s*\d+/i,
  /\bOR\s+['"]\w+['"]\s*=\s*['"]\w+['"]/i,
  /\bAND\s+['"]\w+['"]\s*=\s*['"]\w+['"]/i,

  // Time-based blind SQLi
  /\bWAITFOR\s+DELAY\b/i,
  /\bSLEEP\s*\(/i,
  /\bBENCHMARK\s*\(/i,
  /\bpg_sleep\s*\(/i,

  // Stacked queries
  /;\s*(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|EXEC|EXECUTE)\b/i,

  // Information schema / system tables
  /\bINFORMATION_SCHEMA\b/i,
  /\bSYSOBJECTS\b/i,
  /\bSYSCOLUMNS\b/i,
  /\bpg_catalog\b/i,
  /\bmysql\b/i,

  // SQL functions commonly used in injection
  /\bCONCAT\s*\(/i,
  /\bCHAR\s*\(/i,
  /\bASCII\s*\(/i,
  /\bSUBSTRING\s*\(/i,
  /\bVERSION\s*\(/i,
  /\bUSER\s*\(/i,
  /\bDATABASE\s*\(/i,

  // Hex/char encoding
  /0x[0-9a-f]+/i,
  /CHAR\(\d+(,\d+)*\)/i,

  // Always true/false conditions
  /\b1\s*=\s*1\b/i,
  /\b1\s*=\s*2\b/i,
  /['"]\s*OR\s*['"]\s*=\s*['"]/i,
  /['"]\s*AND\s*['"]\s*=\s*['"]/i,
] as const;

/**
 * Check if a string contains potential SQL injection patterns
 * Returns true if suspicious patterns detected
 */
export function detectSqlInjection(input: string): { detected: boolean; patterns: string[] } {
  const detectedPatterns: string[] = [];

  for (const pattern of SQL_INJECTION_PATTERNS) {
    if (pattern.test(input)) {
      detectedPatterns.push(pattern.source);
    }
  }

  return {
    detected: detectedPatterns.length > 0,
    patterns: detectedPatterns,
  };
}

/**
 * Validate that a string is safe from SQL injection
 * Throws SqlInjectionAttemptError if suspicious patterns found
 */
export function validateSqlSafe(input: string, fieldName: string = 'input'): void {
  const { detected, patterns } = detectSqlInjection(input);

  if (detected) {
    throw new SqlInjectionAttemptError(fieldName, input);
  }
}

/**
 * Validate all string values in an object recursively
 */
export function validateObjectSqlSafe(obj: Record<string, unknown>, prefix: string = ''): void {
  for (const [key, value] of Object.entries(obj)) {
    const fieldName = prefix ? `${prefix}.${key}` : key;

    if (typeof value === 'string') {
      validateSqlSafe(value, fieldName);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (typeof item === 'string') {
          validateSqlSafe(item, `${fieldName}[${index}]`);
        } else if (typeof item === 'object' && item !== null) {
          validateObjectSqlSafe(item as Record<string, unknown>, `${fieldName}[${index}]`);
        }
      });
    } else if (typeof value === 'object' && value !== null) {
      validateObjectSqlSafe(value as Record<string, unknown>, fieldName);
    }
  }
}

/**
 * Sanitize string for safe use in SQL (last resort - prefer parameterized queries)
 * Removes/escaped dangerous characters
 */
export function sanitizeForSql(input: string): string {
  return input
    .replace(/'/g, "''")           // Escape single quotes
    .replace(/;/g, '')             // Remove semicolons
    .replace(/--/g, '')            // Remove SQL comments
    .replace(/\/\*/g, '')          // Remove block comment start
    .replace(/\*\//g, '')          // Remove block comment end
    .replace(/\\/g, '\\\\');       // Escape backslashes
}

/**
 * Middleware factory for automatic SQL injection validation
 * Use on tool arguments before execution
 */
export function createSqlGuardMiddleware() {
  return function sqlGuardMiddleware(toolName: string, args: Record<string, unknown>): void {
    // Skip validation for certain tool arguments that are known safe
    const skipFields = ['query', 'sql', 'raw_query']; // If tool intentionally accepts SQL

    const filteredArgs = Object.fromEntries(
      Object.entries(args).filter(([key]) => !skipFields.includes(key))
    );

    validateObjectSqlSafe(filteredArgs, toolName);
  };
}

/**
 * Allowed SQL patterns for specific use cases
 * Only use when parameterized queries are not possible
 */
export const ALLOWED_SQL_PATTERNS = {
  // UUID format
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,

  // ISO date/time
  isoDate: /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z?)?$/,

  // Simple alphanumeric identifiers
  identifier: /^[a-zA-Z_][a-zA-Z0-9_]*$/,

  // Numeric ID
  numericId: /^\d+$/,

  // Email (basic)
  email: /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,

  // Phone E.164
  phone: /^\+?[1-9]\d{1,14}$/,
};

/**
 * Validate input against allowed pattern (whitelist approach)
 */
export function validateAllowedPattern(
  input: string,
  pattern: keyof typeof ALLOWED_SQL_PATTERNS,
  fieldName: string
): void {
  if (!ALLOWED_SQL_PATTERNS[pattern].test(input)) {
    throw new SqlInjectionAttemptError(
      fieldName,
      `Input does not match allowed pattern '${pattern}'`
    );
  }
}