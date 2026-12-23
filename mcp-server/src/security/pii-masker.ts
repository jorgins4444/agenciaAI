/**
 * PII (Personally Identifiable Information) Masking
 * Automatically detects and masks sensitive data in logs and outputs
 */

// Pre-compiled regex patterns for performance
const PII_PATTERNS = [
  // Phone numbers (E.164 and Brazilian formats)
  {
    type: 'phone',
    pattern: /(\+?[1-9]\d{1,14})/g,
    mask: (match: string) => {
      // Keep country code + last 4 digits
      if (match.length >= 8) {
        const visible = match.slice(-4);
        const masked = 'X'.repeat(match.length - 4);
        return masked + visible;
      }
      return '[PHONE]';
    },
  },
  // Email addresses
  {
    type: 'email',
    pattern: /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
    mask: (match: string) => {
      const [local, domain] = match.split('@');
      const maskedLocal = local.length > 2
        ? local[0] + '*'.repeat(local.length - 2) + local[local.length - 1]
        : '***';
      return `${maskedLocal}@${domain}`;
    },
  },
  // CPF (Brazilian individual taxpayer registry)
  {
    type: 'cpf',
    pattern: /(\d{3}\.?\d{3}\.?\d{3}-?\d{2})/g,
    mask: () => '[CPF]',
  },
  // CNPJ (Brazilian corporate taxpayer registry)
  {
    type: 'cnpj',
    pattern: /(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/g,
    mask: () => '[CNPJ]',
  },
  // Credit card numbers (basic pattern)
  {
    type: 'credit_card',
    pattern: /(\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4})/g,
    mask: (match: string) => {
      const digits = match.replace(/\D/g, '');
      if (digits.length >= 4) {
        return '**** **** **** ' + digits.slice(-4);
      }
      return '[CARD]';
    },
  },
  // API Keys (common patterns)
  {
    type: 'api_key',
    pattern: /(sk_[a-zA-Z0-9]{20,}|pk_[a-zA-Z0-9]{20,}|tvly_[a-zA-Z0-9]{20,}|mcp_[a-zA-Z0-9_]{20,})/g,
    mask: () => '[API_KEY]',
  },
  // JWT tokens
  {
    type: 'jwt',
    pattern: /(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g,
    mask: () => '[JWT]',
  },
  // URLs with tokens in query params
  {
    type: 'url_token',
    pattern: /([?&](?:api_key|token|access_token|secret|password)=)([^&]+)/gi,
    mask: (match: string) => match.replace(/=.*/, '=[REDACTED]'),
  },
  // Authorization headers
  {
    type: 'auth_header',
    pattern: /(Authorization:\s*)(Bearer\s+[A-Za-z0-9._-]+)/gi,
    mask: (match: string) => match.replace(/Bearer\s+[A-Za-z0-9._-]+/, 'Bearer [REDACTED]'),
  },
] as const;

export type PiiType = typeof PII_PATTERNS[number]['type'];

/**
 * Mask PII in a string
 */
export function maskPii(text: string): string {
  let result = text;
  for (const { pattern, mask } of PII_PATTERNS) {
    result = result.replace(pattern, mask);
  }
  return result;
}

/**
 * Mask PII in an object (recursively)
 */
export function maskPiiInObject<T extends Record<string, unknown>>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    return obj.map(item => maskPiiInObject(item)) as any;
  }

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    // Check if key name suggests sensitive data
    const sensitiveKeyPatterns = [
      'password', 'token', 'secret', 'key', 'auth',
      'credential', 'private', 'ssn', 'cpf', 'cnpj',
      'phone', 'email', 'card', 'cvv', 'pin'
    ];

    const isSensitiveKey = sensitiveKeyPatterns.some(p =>
      key.toLowerCase().includes(p)
    );

    if (isSensitiveKey && typeof value === 'string') {
      result[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      result[key] = maskPii(value);
    } else if (typeof value === 'object' && value !== null) {
      result[key] = maskPiiInObject(value as Record<string, unknown>);
    } else {
      result[key] = value;
    }
  }

  return result as T;
}

/**
 * Detect PII types present in text (for audit logging)
 */
export function detectPiiTypes(text: string): PiiType[] {
  const detected: PiiType[] = [];
  for (const { type, pattern } of PII_PATTERNS) {
    if (pattern.test(text)) {
      detected.push(type);
    }
  }
  return detected;
}

/**
 * Check if text contains any PII
 */
export function containsPii(text: string): boolean {
  return PII_PATTERNS.some(({ pattern }) => pattern.test(text));
}

/**
 * Create a Pino serializer for automatic PII masking
 */
export function createPiiSerializer() {
  return (obj: Record<string, unknown>) => maskPiiInObject(obj);
}

/**
 * Default sensitive field names for serialization
 */
export const DEFAULT_SENSITIVE_FIELDS = [
  'password',
  'token',
  'secret',
  'key',
  'api_key',
  'apikey',
  'access_token',
  'refresh_token',
  'authorization',
  'auth',
  'credential',
  'private_key',
  'privateKey',
  'ssn',
  'cpf',
  'cnpj',
  'phone',
  'email',
  'card_number',
  'cardNumber',
  'cvv',
  'pin',
  'apiKey',
  'apiSecret',
];