# Plano de Integração — Servidor MCP para Agência Digital IA

**Baseado em:** `erp-technical-diagnostic.md`  
**Especificação:** 13 seções do desafio MCP  
**Data:** 2026-12-23

---

## Visão Geral da Arquitetura MCP

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         CLIENTE MCP (Claude Code)                           │
│  ┌─────────────────┐         ┌─────────────────────────────────────────┐   │
│  │  STDIO Transport │◄──────►│         MCP SERVER (Node.js/TS)         │   │
│  └─────────────────┘         │  ┌─────────────────────────────────┐   │   │
│                              │  │  Tool Registry (7 categorias)   │   │   │
│  ┌─────────────────┐         │  │  • leads_crm                    │   │   │
│  │ Streamable HTTP  │◄──────►│  │  • clients_commerce             │   │   │
│  │   (Port 3001)    │         │  │  • products_services          │   │   │
│  └─────────────────┘         │  │  • proposals_sales              │   │   │
│                              │  │  • financials                   │   │   │
│                              │  │  • commercial_intelligence      │   │   │
│                              │  │  • communications_whatsapp      │   │   │
│                              │  └─────────────────────────────────┘   │   │
│                              │           │                    │        │   │
│                              │  ┌────────▼────────┐  ┌───────▼───────┐  │   │
│                              │  │  ERP REST Client │  │Supabase Client│  │   │
│                              │  │  (server.ts API) │  │  (Direct SQL) │  │   │
│                              │  └────────┬─────────┘  └───────┬───────┘  │   │
│                              │           │                    │           │   │
│                              │  ┌────────▼────────────────────▼───────┐   │   │
│                              │  │        Auth & Security Layer         │   │   │
│                              │  │  • API Key Validation (scopes)      │   │   │
│                              │  │  • Rate Limiting (Token Bucket)     │   │   │
│                              │  │  • Audit Logging (Pino)             │   │   │
│                              │  │  • SQL Injection Guard              │   │   │
│                              │  │  • PII Encryption (logs)            │   │   │
│                              │  └──────────────────────────────────────┘   │   │
│                              └─────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                    ┌───────────────┼───────────────┐
                    ▼               ▼               ▼
            ┌─────────────┐ ┌─────────────┐ ┌─────────────┐
            │  ERP REST   │ │  Supabase   │ │  External   │
            │  (server.ts)│ │  (PostgreSQL)│ │  (Tavily,   │
            │  :3000      │ │  :5432      │ │   Gemini,   │
            │             │ │             │ │   WhatsApp) │
            └─────────────┘ └─────────────┘ └─────────────┘
```

---

## 1. Especificação das 7 Categorias de Tools (45 Tools Total)

### Categoria 1: Leads & CRM (8 tools)
| Tool | ERP Endpoint | Descrição |
|------|--------------|-----------|
| `leads_list` | `GET /api/leads` | Lista leads com filtros (status, niche, city, search) |
| `leads_get` | `GET /api/leads/:id` | Detalhes completos do lead |
| `leads_create` | `POST /api/leads` | Cria novo lead (validação Zod) |
| `leads_update` | `PATCH /api/leads/:id` | Atualiza campos do lead |
| `leads_delete` | `DELETE /api/leads/:id` | Soft delete (status = 'arquivado') |
| `leads_consent` | `POST /api/leads/:id/consent` | Gerencia consentimento LGPD |
| `suppression_list` | `GET/POST/DELETE /api/suppression` | Lista de supressão (opt-out) |
| `leads_analyze` | `gemini:analyze_lead` | Análise IA do lead (score, insights) |

### Categoria 2: Clients & Commerce (8 tools)
| Tool | ERP Endpoint | Descrição |
|------|--------------|-----------|
| `clients_list` | `GET /api/commerce?type=clients` | Lista clientes |
| `clients_get` | `GET /api/commerce/:id?type=client` | Detalhes do cliente |
| `clients_create` | `POST /api/commerce` | Cria cliente (type: client) |
| `orders_list` | `GET /api/commerce?type=orders` | Lista pedidos |
| `orders_get` | `GET /api/commerce/:id?type=order` | Detalhes do pedido |
| `orders_create_from_proposal` | `POST /api/orders/from-proposal` | Gera pedido a partir de proposta |
| `payments_list` | `GET /api/commerce?type=payments` | Lista pagamentos |
| `payments_record` | `POST /api/webhooks/payments` | Registra pagamento (HMAC) |

### Categoria 3: Products & Services (6 tools)
| Tool | ERP Endpoint | Descrição |
|------|--------------|-----------|
| `templates_list` | `GET /api/templates` | Lista templates (16 nichos) |
| `templates_get` | `GET /api/templates/:id` | Detalhes do template |
| `demos_list` | `GET /api/demos` | Lista demonstrações |
| `demos_create` | `POST /api/demos/generate` | Gera demonstração automática |
| `hosting_list` | `GET /api/hosting` | Lista sites hospedados |
| `tickets_list` | `GET /api/tickets` | Lista tickets de suporte |

### Categoria 4: Proposals & Sales (7 tools)
| Tool | ERP Endpoint | Descrição |
|------|--------------|-----------|
| `proposals_list` | `GET /api/proposals` | Lista propostas |
| `proposals_get` | `GET /api/proposals/:id` | Detalhes da proposta |
| `proposals_create` | `POST /api/proposals` | Cria proposta completa |
| `proposals_send` | `gemini:create_proposal` + WhatsApp | Envia proposta via WhatsApp |
| `proposals_track` | `GET /api/proposals/:id/tracking` | Tracking de visualização/assinatura |
| `follow_ups_list` | `GET /api/automation?type=follow_ups` | Lista follow-ups agendados |
| `follow_ups_schedule` | `gemini:schedule_follow_up` | Agenda follow-up via IA |

### Categoria 5: Financials (5 tools)
| Tool | ERP Endpoint | Descrição |
|------|--------------|-----------|
| `financials_summary` | `GET /api/reports?type=financial` | Resumo financeiro (receita, custos, margem) |
| `invoices_list` | `GET /api/commerce?type=invoices` | Lista faturas/notas fiscais |
| `invoices_generate` | `POST /api/commerce` (type: invoice) | Gera fatura a partir de pedido |
| `payments_reconcile` | `POST /api/reports/reconcile` | Conciliação bancária |
| `ai_costs_report` | `GET /api/reports?type=ai_costs` | Custos de IA por modelo/ferramenta |

### Categoria 6: Commercial Intelligence (6 tools)
| Tool | ERP Endpoint | Descrição |
|------|--------------|-----------|
| `prospecting_search` | `POST /api/prospecting/jobs` | Inicia job de prospecção Tavily |
| `prospecting_jobs` | `GET /api/prospecting/jobs` | Status de jobs de prospecção |
| `prospecting_import` | `POST /api/prospecting/import` | Importa candidatos validados como leads |
| `prospecting_analytics` | `GET /api/prospecting/history` | Analytics de prospecção (conversão, custo/lead) |
| `market_analysis` | `gemini:search_businesses` + análise | Análise de mercado por nicho/cidade |
| `daily_report` | `gemini:generate_daily_report` | Relatório diário executivo via IA |

### Categoria 7: Communications WhatsApp (5 tools)
| Tool | ERP Endpoint | Descrição |
|------|--------------|-----------|
| `whatsapp_connections` | `GET/POST /api/whatsapp/connections` | Gerencia conexões (Baileys/Evolution) |
| `whatsapp_qr_pair` | `GET/POST /api/whatsapp/connections/:id/qr\|pair` | QR Code ou Pairing Code |
| `whatsapp_conversations` | `GET /api/whatsapp/conversations` | Lista conversas (filtros: unread, status) |
| `whatsapp_send` | `POST /api/whatsapp/conversations/:id/messages` | Envia mensagem (compliance LGPD) |
| `whatsapp_templates` | `GET/POST /api/whatsapp/templates` | Quick replies / templates aprovados |

---

## 2. Schemas Zod para Validação (Exemplos)

```typescript
// shared/schemas.ts
import { z } from 'zod';

// Base
export const CompanyIdSchema = z.string().uuid();
export const PaginationSchema = z.object({
  page: z.number().int().positive().default(1),
  limit: z.number().int().positive().max(100).default(20),
});

// Leads
export const LeadStatusSchema = z.enum([
  'novo', 'qualificado', 'em_negociacao', 'proposta_enviada',
  'ganho', 'perdido', 'arquivado'
]);

export const LeadCreateSchema = z.object({
  name: z.string().min(2).max(200),
  phone: z.string().regex(/^\+?[1-9]\d{1,14}$/), // E.164
  email: z.string().email().optional().nullable(),
  company_name: z.string().max(200).optional().nullable(),
  niche: z.string().max(100).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  source: z.string().max(50).default('manual'),
  notes: z.string().optional().nullable(),
});

export const LeadUpdateSchema = LeadCreateSchema.partial().extend({
  status: LeadStatusSchema.optional(),
  assigned_to: z.string().uuid().optional().nullable(),
  value_estimate: z.number().positive().optional().nullable(),
});

export const LeadsListQuerySchema = PaginationSchema.extend({
  status: LeadStatusSchema.optional(),
  niche: z.string().optional(),
  city: z.string().optional(),
  search: z.string().optional(), // busca em name, phone, email, company_name
  assigned_to: z.string().uuid().optional(),
  date_from: z.string().datetime().optional(),
  date_to: z.string().datetime().optional(),
});

// WhatsApp
export const WhatsAppModeSchema = z.enum(['evolution_api', 'baileys']);

export const WhatsAppConnectionCreateSchema = z.object({
  business_name: z.string().min(2).max(200),
  phone_number: z.string().regex(/^\+?[1-9]\d{1,14}$/),
  connection_mode: WhatsAppModeSchema.default('evolution_api'),
  evolution_api_url: z.string().url().optional(),
  instance_name: z.string().optional(),
  auto_reconnect: z.boolean().default(true),
  always_online: z.boolean().default(true),
});

export const WhatsAppMessageSendSchema = z.object({
  to: z.string().regex(/^\+?[1-9]\d{1,14}$/),
  type: z.enum(['text', 'image', 'document', 'template']),
  body: z.string().optional(),
  media_url: z.string().url().optional(),
  media_caption: z.string().optional(),
  template_name: z.string().optional(),
});

// Prospecção
export const ProspectingJobSchema = z.object({
  niche: z.string().min(2).max(100),
  city: z.string().min(2).max(100),
  radius_km: z.number().int().positive().max(100).default(25),
  max_results: z.number().int().positive().max(500).default(100),
  use_gemini_extraction: z.boolean().default(true),
});

// Propostas
export const ProposalCreateSchema = z.object({
  lead_id: z.string().uuid(),
  template_id: z.string().uuid().optional(),
  items: z.array(z.object({
    name: z.string(),
    description: z.string().optional(),
    quantity: z.number().int().positive(),
    unit_price: z.number().positive(),
  })).min(1),
  discount_percent: z.number().min(0).max(100).default(0),
  validity_days: z.number().int().positive().default(30),
  notes: z.string().optional(),
});
```

---

## 3. Autenticação e Autorização MCP

### API Key Structure
```
mcp_{environment}_{scope}_{random}
Ex: mcp_prod_leads_read_abc123def456
```

### Scopes Granulares
| Scope | Tools Permitidas |
|-------|------------------|
| `leads:read` | leads_list, leads_get, leads_analyze |
| `leads:write` | leads_create, leads_update, leads_delete, leads_consent |
| `suppression:manage` | suppression_list |
| `clients:read` | clients_list, clients_get |
| `clients:write` | clients_create |
| `orders:read` | orders_list, orders_get |
| `orders:write` | orders_create_from_proposal |
| `payments:read` | payments_list |
| `payments:write` | payments_record |
| `templates:read` | templates_list, templates_get |
| `demos:read` | demos_list |
| `demos:write` | demos_create |
| `hosting:read` | hosting_list |
| `tickets:read` | tickets_list |
| `proposals:read` | proposals_list, proposals_get, proposals_track |
| `proposals:write` | proposals_create, proposals_send |
| `follow_ups:read` | follow_ups_list |
| `follow_ups:write` | follow_ups_schedule |
| `financials:read` | financials_summary, invoices_list, ai_costs_report |
| `financials:write` | invoices_generate, payments_reconcile |
| `intelligence:read` | prospecting_jobs, prospecting_analytics, daily_report |
| `intelligence:write` | prospecting_search, prospecting_import, market_analysis |
| `whatsapp:read` | whatsapp_connections, whatsapp_conversations, whatsapp_templates |
| `whatsapp:write` | whatsapp_qr_pair, whatsapp_send |
| `admin:all` | Todos os scopes (apenas para admins) |

### Middleware Auth (Pseudo-código)
```typescript
// mcp-server/auth.ts
interface MCPApiKey {
  key_hash: string; // scrypt hash
  scopes: string[];
  company_id: string; // multi-tenancy
  rate_limit_rps: number;
  expires_at?: Date;
  created_at: Date;
  last_used_at?: Date;
}

async function validateMCPApiKey(rawKey: string): Promise<MCPApiKey | null> {
  // 1. Prefix check
  if (!rawKey.startsWith('mcp_')) return null;
  
  // 2. Lookup hash in Supabase (mcp_api_keys table)
  // 3. Verify scrypt
  // 4. Check expiry
  // 5. Return key metadata with scopes
}

function checkScope(key: MCPApiKey, requiredScope: string): boolean {
  if (key.scopes.includes('admin:all')) return true;
  return key.scopes.includes(requiredScope);
}

// Rate limiting per key
const rateLimiters = new Map<string, TokenBucket>();
function checkRateLimit(keyId: string, rps: number): boolean {
  let bucket = rateLimiters.get(keyId);
  if (!bucket) { bucket = new TokenBucket(rps); rateLimiters.set(keyId, bucket); }
  return bucket.tryConsume(1);
}
```

---

## 4. Integração com ERP REST (`server.ts`)

### Cliente Tipado
```typescript
// mcp-server/erp-client.ts
class ERPClient {
  private baseUrl: string;
  private apiKey: string; // ERP API key (diferente da MCP key)
  
  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
  }
  
  private async request<T>(method: string, path: string, body?: any): Promise<T> {
    const res = await fetch(`${this.baseUrl}/api${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new ERPError(res.status, err.error?.message || 'ERP request failed');
    }
    
    return res.json();
  }
  
  // Leads
  async listLeads(companyId: string, params: LeadsListQuery) {
    const qs = new URLSearchParams(params as any).toString();
    return this.request<{data: Lead[]}>(`GET`, `/leads?${qs}`);
  }
  
  async getLead(companyId: string, id: string) {
    return this.request<{data: Lead}>(`GET`, `/leads/${id}`);
  }
  
  async createLead(companyId: string, data: LeadCreate) {
    return this.request<{data: Lead}>(`POST`, `/leads`, data);
  }
  
  // ... outros métodos
}
```

### Injeção de `company_id` (Multi-tenancy)
```typescript
// Cada tool recebe company_id do contexto da MCP API key
async function leadsListTool(args: LeadsListArgs, context: MCPContext) {
  const { companyId } = context; // vem da API key validada
  const erp = new ERPClient(process.env.ERP_API_URL!, process.env.ERP_API_KEY!);
  return erp.listLeads(companyId, args);
}
```

---

## 5. Acesso Direto ao Supabase (Bypass REST)

### Para Queries Complexas / Relatórios
```typescript
// mcp-server/supabase-client.ts
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } }
);

// RLS é aplicado automaticamente via SET LOCAL app.current_company_id
async function setCompanyContext(companyId: string) {
  await supabase.rpc('set_config', {
    setting_name: 'app.current_company_id',
    setting_value: companyId,
    is_local: true
  });
}

// Ex: Query agregada para financials_summary
async function getFinancialSummary(companyId: string, period: string) {
  await setCompanyContext(companyId);
  
  const { data } = await supabase.rpc('get_financial_summary', {
    p_period: period
  });
  
  return data;
}
```

### Stored Procedures para Relatórios (Exemplo)
```sql
-- supabase/migrations/006_mcp_reporting_functions.sql
CREATE OR REPLACE FUNCTION public.get_financial_summary(p_period TEXT DEFAULT 'current_month')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_start DATE;
  v_end DATE;
  v_result JSONB;
BEGIN
  -- Calcular período
  CASE p_period
    WHEN 'current_month' THEN
      v_start := date_trunc('month', NOW())::DATE;
      v_end := (date_trunc('month', NOW()) + interval '1 month')::DATE;
    WHEN 'last_month' THEN
      v_start := (date_trunc('month', NOW()) - interval '1 month')::DATE;
      v_end := date_trunc('month', NOW())::DATE;
    ELSE
      v_start := (NOW() - interval '30 days')::DATE;
      v_end := NOW()::DATE;
  END CASE;
  
  -- Agregar dados (RLS garante company_id)
  SELECT jsonb_build_object(
    'revenue', COALESCE(SUM(o.total_amount) FILTER (WHERE o.status = 'pago'), 0),
    'orders_count', COUNT(o.id) FILTER (WHERE o.status = 'pago'),
    'pending_revenue', COALESCE(SUM(o.total_amount) FILTER (WHERE o.status = 'pendente'), 0),
    'proposals_sent', COUNT(p.id) FILTER (WHERE p.status = 'enviada'),
    'proposals_accepted', COUNT(p.id) FILTER (WHERE p.status = 'aceita'),
    'conversion_rate', 
      CASE WHEN COUNT(p.id) FILTER (WHERE p.status = 'enviada') > 0
        THEN ROUND(COUNT(p.id) FILTER (WHERE p.status = 'aceita')::NUMERIC / 
                       COUNT(p.id) FILTER (WHERE p.status = 'enviada') * 100, 2)
        ELSE 0 END
  ) INTO v_result
  FROM orders o
  FULL OUTER JOIN proposals p ON p.company_id = o.company_id
  WHERE o.company_id = current_setting('app.current_company_id')::UUID
    AND o.created_at >= v_start AND o.created_at < v_end
    AND p.created_at >= v_start AND p.created_at < v_end;
  
  RETURN v_result;
END $$;
```

---

## 6. Segurança - Camadas de Proteção

### 6.1 Rate Limiting (Token Bucket)
```typescript
// mcp-server/rate-limiter.ts
class TokenBucket {
  private tokens: number;
  private lastRefill: number;
  
  constructor(
    private capacity: number,      // max tokens
    private refillRate: number     // tokens per second
  ) {
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }
  
  tryConsume(tokens: number = 1): boolean {
    this.refill();
    if (this.tokens >= tokens) {
      this.tokens -= tokens;
      return true;
    }
    return false;
  }
  
  private refill() {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }
}

// Por API Key + IP
const limiter = new TokenBucket(100, 10); // 100 burst, 10 rps sustained
```

### 6.2 SQL Injection Guard
```typescript
// mcp-server/sql-guard.ts
// APENAS prepared statements / parameterized queries
// NUNCA string interpolation em SQL

// Supabase client já usa prepared statements internamente
// Para raw queries, usar SEMPRE:
await supabase.rpc('safe_function', { param1: value1, param2: value2 });
// OU
await supabase.from('table').select('*').eq('col', value); // parameterized

// Blocklist de padrões perigosos (defesa em profundidade)
const SQL_INJECTION_PATTERNS = [
  /(\b(UNION|SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b)/i,
  /(--|\/\*|\*\/|;)/,
  /(\bOR\b\s+\d+\s*=\s*\d+)/i,
];

function validateSqlSafe(input: string): boolean {
  return !SQL_INJECTION_PATTERNS.some(p => p.test(input));
}
```

### 6.3 PII Encryption em Logs
```typescript
// mcp-server/pii-masker.ts
const PII_PATTERNS = {
  phone: /(\+?[1-9]\d{1,14})/g,
  email: /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
  cpf: /(\d{3}\.?\d{3}\.?\d{3}-?\d{2})/g,
  cnpj: /(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/g,
  credit_card: /(\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4})/g,
};

function maskPII(text: string): string {
  let result = text;
  for (const [type, pattern] of Object.entries(PII_PATTERNS)) {
    result = result.replace(pattern, (match) => {
      if (type === 'phone') return `+XX ${match.slice(-4).padStart(match.length, 'X')}`;
      if (type === 'email') return match.replace(/(.{2}).*(@.*)/, '$1***$2');
      return '[REDACTED]';
    });
  }
  return result;
}

// Pino logger com serializers
const logger = pino({
  serializers: {
    req: (req) => ({
      method: req.method,
      url: maskPII(req.url),
      headers: maskPII(JSON.stringify(req.headers)),
    }),
    err: pino.stdSerializers.err,
  },
});
```

### 6.4 Audit Logging Estruturado
```typescript
// mcp-server/audit-logger.ts
interface AuditLogEntry {
  timestamp: string;
  mcp_key_id: string;
  company_id: string;
  tool_name: string;
  tool_args: Record<string, any>; // PII masked
  result: 'success' | 'error';
  error_message?: string;
  duration_ms: number;
  ip_address?: string;
}

async function auditLog(entry: AuditLogEntry) {
  // 1. Log local (Pino - arquivo rotativo)
  logger.info({ ...entry, tool_args: maskPII(JSON.stringify(entry.tool_args)) }, 'MCP Tool Execution');
  
  // 2. Persistir no Supabase (tabela mcp_audit_logs)
  await supabase.from('mcp_audit_logs').insert({
    mcp_key_id: entry.mcp_key_id,
    company_id: entry.company_id,
    tool_name: entry.tool_name,
    tool_args: entry.tool_args, // já mascarado
    result: entry.result,
    error_message: entry.error_message,
    duration_ms: entry.duration_ms,
    ip_address: entry.ip_address,
  });
}
```

---

## 7. Estrutura do Projeto MCP Server

```
mcp-server/
├── package.json
├── tsconfig.json
├── .env.example
├── src/
│   ├── index.ts                    # Entry point (STDIO + HTTP)
│   ├── config.ts                   # Configuração (Zod validated)
│   ├── server.ts                   # MCP Server setup (SDK)
│   ├── transports/
│   │   ├── stdio.ts                # STDIO transport
│   │   └── streamable-http.ts      # Streamable HTTP transport
│   ├── auth/
│   │   ├── api-keys.ts             # Validação/scopes MCP API keys
│   │   ├── rate-limiter.ts         # Token bucket
│   │   └── middleware.ts           # Auth middleware
│   ├── tools/
│   │   ├── registry.ts             # Tool registry
│   │   ├── schemas.ts              # Zod schemas (all tools)
│   │   ├── leads-crm.ts            # Categoria 1 (8 tools)
│   │   ├── clients-commerce.ts     # Categoria 2 (8 tools)
│   │   ├── products-services.ts    # Categoria 3 (6 tools)
│   │   ├── proposals-sales.ts      # Categoria 4 (7 tools)
│   │   ├── financials.ts           # Categoria 5 (5 tools)
│   │   ├── commercial-intel.ts     # Categoria 6 (6 tools)
│   │   └── communications-whatsapp.ts # Categoria 7 (5 tools)
│   ├── clients/
│   │   ├── erp-client.ts           # HTTP client para server.ts
│   │   └── supabase-client.ts      # Direct Supabase access
│   ├── security/
│   │   ├── sql-guard.ts            # SQL injection prevention
│   │   ├── pii-masker.ts           # PII masking
│   │   └── audit-logger.ts         # Structured audit logging
│   └── utils/
│       ├── errors.ts               # Custom error classes
│       └── helpers.ts              # Utility functions
├── tests/
│   ├── unit/                       # Vitest unit tests
│   ├── integration/                # Testcontainers integration
│   ├── contract/                   # Schema validation tests
│   ├── chaos/                      # Chaos engineering tests
│   └── load/                       # k6 load tests
├── docs/
│   ├── openapi.yaml                # OpenAPI 3.1 spec
│   ├── README.md                   # Documentation
│   └── claude-code-config.md       # Claude Code integration guide
└── dist/                           # Compiled output
```

---

## 8. Plano de Testes (5 Tipos)

### 8.1 Unit Tests (Vitest)
```typescript
// tests/unit/leads-crm.test.ts
import { describe, it, expect, vi } from 'vitest';
import { leadsListTool } from '../src/tools/leads-crm';
import { ERPClient } from '../src/clients/erp-client';

vi.mock('../src/clients/erp-client');

describe('leadsListTool', () => {
  it('should return paginated leads', async () => {
    const mockLeads = [{ id: '1', name: 'Test Lead', status: 'novo' }];
    vi.mocked(ERPClient.prototype.listLeads).mockResolvedValue({ data: mockLeads });
    
    const result = await leadsListTool({ page: 1, limit: 10 }, { companyId: 'c1', mcpKeyId: 'k1' });
    
    expect(result.data).toHaveLength(1);
    expect(result.data[0].name).toBe('Test Lead');
  });
  
  it('should validate query params', async () => {
    await expect(leadsListTool({ page: 0 }, { companyId: 'c1', mcpKeyId: 'k1' }))
      .rejects.toThrow('Validation error');
  });
});
```

### 8.2 Integration Tests (Testcontainers)
```typescript
// tests/integration/erp-integration.test.ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { GenericContainer, StartedTestContainer } from 'testcontainers';
import { ERPClient } from '../../src/clients/erp-client';

let container: StartedTestContainer;
let erpClient: ERPClient;

beforeAll(async () => {
  container = await new GenericContainer('node:20')
    .withExposedPorts(3000)
    .withEnvironment({ NODE_ENV: 'test' })
    .start();
    
  const port = container.getMappedPort(3000);
  erpClient = new ERPClient(`http://localhost:${port}`, 'test-key');
  
  // Wait for ERP to be ready
  await waitForHealth(`http://localhost:${port}/api/health`);
});

afterAll(async () => {
  await container.stop();
});

describe('ERP Integration', () => {
  it('should create and retrieve lead', async () => {
    const created = await erpClient.createLead('company-1', {
      name: 'Integration Test Lead',
      phone: '+5511999999999',
      niche: 'Restaurante',
    });
    
    const retrieved = await erpClient.getLead('company-1', created.data.id);
    expect(retrieved.data.name).toBe('Integration Test Lead');
  });
});
```

### 8.3 Contract Tests (Schema Validation)
```typescript
// tests/contract/schemas.test.ts
import { describe, it, expect } from 'vitest';
import { LeadCreateSchema, LeadsListQuerySchema } from '../../src/tools/schemas';

describe('Zod Schemas Contract', () => {
  it('LeadCreateSchema should accept valid data', () => {
    const valid = { name: 'João', phone: '+5511999999999', niche: 'Food' };
    expect(() => LeadCreateSchema.parse(valid)).not.toThrow();
  });
  
  it('LeadCreateSchema should reject invalid phone', () => {
    const invalid = { name: 'João', phone: '123' };
    expect(() => LeadCreateSchema.parse(invalid)).toThrow();
  });
  
  it('LeadsListQuerySchema should have defaults', () => {
    const parsed = LeadsListQuerySchema.parse({});
    expect(parsed.page).toBe(1);
    expect(parsed.limit).toBe(20);
  });
});
```

### 8.4 Chaos Tests
```typescript
// tests/chaos/network-failure.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { ChaosMesh } from 'chaos-mesh-client';

describe('Chaos: Network Failure', () => {
  let chaos: ChaosMesh;
  
  beforeEach(async () => {
    chaos = new ChaosMesh({ namespace: 'chaos-testing' });
  });
  
  it('should handle ERP timeout gracefully', async () => {
    // Inject network latency
    await chaos.createNetworkChaos({
      action: 'delay',
      delay: '5s',
      target: 'erp-service',
    });
    
    const start = Date.now();
    try {
      await erpClient.listLeads('company-1', {});
    } catch (err) {
      expect(err.code).toBe('TIMEOUT');
    }
    expect(Date.now() - start).toBeLessThan(6000); // timeout configurado
    
    await chaos.cleanup();
  });
});
```

### 8.5 Load Tests (k6)
```javascript
// tests/load/mcp-tools.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 10 },   // Ramp up
    { duration: '1m', target: 50 },    // Sustained
    { duration: '30s', target: 100 },  // Stress
    { duration: '30s', target: 0 },    // Ramp down
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'],  // 95% < 500ms
    http_req_failed: ['rate<0.01'],    // <1% errors
  },
};

const MCP_URL = __ENV.MCP_URL || 'http://localhost:3001';
const API_KEY = __ENV.MCP_API_KEY;

export default function() {
  const headers = {
    'Authorization': `Bearer ${API_KEY}`,
    'Content-Type': 'application/json',
  };
  
  // Test leads_list tool
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'leads_list',
      arguments: { page: 1, limit: 20 }
    }
  });
  
  const res = http.post(`${MCP_URL}/mcp`, payload, { headers });
  
  check(res, {
    'status 200': (r) => r.status === 200,
    'has result': (r) => JSON.parse(r.body).result !== undefined,
  });
  
  sleep(0.1);
}
```

---

## 9. Documentação (3 Entregáveis)

### 9.1 OpenAPI 3.1 Spec (`docs/openapi.yaml`)
```yaml
openapi: 3.1.0
info:
  title: Agência Digital IA - MCP Server
  version: 1.0.0
  description: Model Context Protocol server for ERP integration
servers:
  - url: http://localhost:3001/mcp
    description: Local development
paths:
  /mcp:
    post:
      summary: MCP JSON-RPC endpoint
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/JSONRPCRequest'
      responses:
        '200':
          description: Success
components:
  schemas:
    JSONRPCRequest:
      type: object
      required: [jsonrpc, id, method, params]
      properties:
        jsonrpc: { type: string, const: '2.0' }
        id: { type: [string, number] }
        method: { type: string, enum: [tools/list, tools/call, resources/list, resources/read] }
        params: { type: object }
    Tool:
      type: object
      required: [name, description, inputSchema]
      properties:
        name: { type: string }
        description: { type: string }
        inputSchema: { type: object }
```

### 9.2 README.md (Estrutura)
```markdown
# Agência Digital IA - MCP Server

Servidor Model Context Protocol para integração do ERP Agência Digital IA com agentes IA (Claude Code, etc.).

## Quick Start

### 1. Instalação
```bash
cd mcp-server
npm install
npm run build
```

### 2. Configuração
```bash
cp .env.example .env
# Editar .env com suas credenciais
```

### 3. Execução
```bash
# STDIO (para Claude Code local)
npm run dev:stdio

# Streamable HTTP (para clientes remotos)
npm run dev:http
```

### 4. Configuração Claude Code
```json
// ~/.claude/mcp.json
{
  "mcpServers": {
    "agencia-digital-erp": {
      "command": "node",
      "args": ["/path/to/mcp-server/dist/index.js"],
      "env": {
        "ERP_API_URL": "http://localhost:3000",
        "ERP_API_KEY": "erp_api_key...",
        "SUPABASE_URL": "https://xxx.supabase.co",
        "SUPABASE_SERVICE_ROLE_KEY": "eyJ...",
        "MCP_AUTH_API_KEY": "mcp_sk_...",
      }
    }
  }
}
```

## Tools Disponíveis (45 tools, 7 categorias)

### Leads & CRM (8)
- `leads_list` - Lista leads com filtros
- `leads_get` - Detalhes do lead
- `leads_create` - Cria lead
- `leads_update` - Atualiza lead
- `leads_delete` - Arquiva lead
- `leads_consent` - Gerencia consentimento LGPD
- `suppression_list` - Lista supressão (opt-out)
- `leads_analyze` - Análise IA do lead

[... demais categorias ...]

## Autenticação

API Keys com scopes granulares:
```
mcp_{env}_{scope}_{random}
```

Scopes: `leads:read`, `leads:write`, `whatsapp:send`, `financials:read`, `admin:all`, etc.

## Segurança

- Rate limiting: Token bucket (configurável por key)
- Audit logging: Estruturado (Pino + Supabase)
- SQL Injection: Prepared statements only
- PII: Mascaramento automático em logs

## Testes

```bash
npm run test:unit        # Vitest
npm run test:integration # Testcontainers
npm run test:contract    # Schema validation
npm run test:chaos       # Chaos Mesh
npm run test:load        # k6
```
```

### 9.3 Claude Code Config Guide (`docs/claude-code-config.md`)
```markdown
# Configuração Claude Code para MCP Server

## 1. Instalação Global (Recomendado)

```bash
# Compilar servidor
cd mcp-server && npm run build

# Adicionar ao Claude Code
claude mcp add agencia-digital-erp node /absolute/path/to/mcp-server/dist/index.js \
  --env ERP_API_URL=http://localhost:3000 \
  --env ERP_API_KEY=your_erp_key \
  --env SUPABASE_URL=https://xxx.supabase.co \
  --env SUPABASE_SERVICE_ROLE_KEY=your_service_role_key \
  --env MCP_AUTH_API_KEY=your_mcp_key
```

## 2. Configuração por Projeto (.mcp.json)

```json
{
  "mcpServers": {
    "agencia-digital-erp": {
      "command": "node",
      "args": ["dist/index.js"],
      "cwd": "/path/to/mcp-server",
      "env": {
        "ERP_API_URL": "http://localhost:3000",
        "ERP_API_KEY": "${ERP_API_KEY}",
        "SUPABASE_URL": "${SUPABASE_URL}",
        "SUPABASE_SERVICE_ROLE_KEY": "${SUPABASE_SERVICE_ROLE_KEY}",
        "MCP_AUTH_API_KEY": "${MCP_AUTH_API_KEY}",
        "MCP_RATE_LIMIT_RPS": "10",
        "MCP_AUDIT_LOG_PATH": "./logs/mcp-audit.log"
      }
    }
  }
}
```

## 3. Uso no Claude Code

```bash
# Iniciar conversa com MCP ativo
claude chat --mcp-config .mcp.json

# Ou usar comando direto
claude mcp call agencia-digital-erp leads_list '{"page": 1, "limit": 10}'
```

## 4. Exemplos de Prompts

> "Liste os 10 leads mais recentes com status 'novo' no nicho 'Restaurante'"

> "Crie uma proposta para o lead ID xyz com os itens: Site Institucional (R$ 2.500), SEO Mensal (R$ 800)"

> "Gere um relatório financeiro do mês atual e mostre a taxa de conversão de propostas"

> "Inicie uma prospecção para 'Clínicas Odontológicas' em 'São Paulo - SP' com raio 30km"

> "Envie uma mensagem WhatsApp para o lead +5511999999999 usando o template 'boas_vindas'"
```

---

## 10. Cronograma de Implementação (20 dias úteis)

| Semana | Fase | Entregáveis | Dias |
|--------|------|-------------|------|
| **1** | Fundação | Projeto init, transports (STDIO+HTTP), config, auth middleware, API key validation | 5 |
| **2** | Tools Core - Parte 1 | Categorias 1-3 (Leads, Clients, Products) - 22 tools, ERP client, Supabase client | 5 |
| **3** | Tools Core - Parte 2 | Categorias 4-7 (Proposals, Financials, Intel, WhatsApp) - 23 tools | 5 |
| **4** | Segurança | Rate limiting, SQL guard, PII masking, Audit logging (file + Supabase) | 3 |
| **5** | Testes | Unit (Vitest), Integration (Testcontainers), Contract, Chaos, Load (k6) | 5 |
| **6** | Documentação | OpenAPI 3.1, README, Claude Code config guide, Exemplos | 2 |
| **Buffer** | Integração/Fixes | Bug fixes, integração ponta-a-ponta, validação com usuário | 5 |
| **Total** | | | **30 dias** |

---

## 11. Variáveis de Ambiente (`.env.example`)

```bash
# ERP REST API
ERP_API_URL=http://localhost:3000
ERP_API_KEY=erp_sk_xxxxxxxxxxxxx

# Supabase (Direct Access)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

# MCP Server Auth
MCP_AUTH_API_KEY=mcp_sk_xxxxxxxxxxxxx
MCP_RATE_LIMIT_RPS=10
MCP_RATE_LIMIT_BURST=100

# Transport
MCP_TRANSPORT=stdio  # ou 'http'
MCP_HTTP_PORT=3001

# Logging
MCP_LOG_LEVEL=info
MCP_AUDIT_LOG_PATH=./logs/mcp-audit.log
MCP_AUDIT_LOG_MAX_FILES=30
MCP_AUDIT_LOG_MAX_SIZE=10m

# Security
MCP_SQL_GUARD_ENABLED=true
MCP_PII_MASKING_ENABLED=true

# External APIs (para tools que chamam direto)
TAVILY_API_KEY=tvly-xxxxxxxxxxxxx
GEMINI_API_KEY=AIzaSyXXXXXXXXXXXXXXXXXXXX
WHATSAPP_EVOLUTION_API_URL=http://localhost:8080
WHATSAPP_EVOLUTION_API_KEY=evolution_key
```

---

## 12. Riscos e Mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|-------|---------------|---------|-----------|
| Breaking changes na API ERP | Média | Alto | Versionamento de tools, testes de contrato contínuos |
| Rate limits APIs externas (Tavily, Gemini) | Alta | Médio | Cache, retry com backoff, fallback gracioso |
| RLS Supabase não funciona no MCP | Baixa | Alto | Testes de integração com multi-tenancy, `SET LOCAL` |
| Performance queries complexas | Média | Médio | Stored procedures, índices, paginação obrigatória |
| Segurança API Keys vazadas | Baixa | Crítico | Rotação automática, scopes mínimos, audit trail |
| Compatibilidade Claude Code | Baixa | Médio | Testar com versões atuais/beta, seguir spec MCP |

---

## 13. Próximos Passos Imediatos (Action Items)

1. [ ] **Criar repositório `mcp-server`** (pasta separada ou subpasta)
2. [ ] **Inicializar projeto**: `npm init -y`, instalar `@modelcontextprotocol/sdk`, `zod`, `pino`, `@supabase/supabase-js`, `vitest`, `testcontainers`
3. [ ] **Implementar `src/config.ts`** com validação Zod de todas as env vars
4. [ ] **Criar transports** (STDIO + Streamable HTTP) usando SDK MCP
5. [ ] **Implementar auth middleware** (API key validation + scopes)
6. [ ] **Desenvolver `ERPClient`** tipado com todos os endpoints mapeados
7. [ ] **Implementar primeira tool** (`leads_list`) como proof-of-concept
8. [ ] **Testar com Claude Code** via STDIO transport
9. [ ] **Iterar sobre categoria completa** (Leads & CRM - 8 tools)
10. [ ] **Adicionar testes unitários** para tools implementadas

---

*Documento gerado em 2026-12-23 como parte do planejamento do servidor MCP para Agência Digital IA*
*Baseado na análise técnica completa em `erp-technical-diagnostic.md`*