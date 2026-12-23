# Diagnóstico Técnico do ERP — Agência Digital IA

**Data:** 2026-12-23  
**Projeto:** https://github.com/jorgins4444/agenciaAI  
**Objetivo:** Base para construção de servidor MCP (Model Context Protocol) conectando ERP a agentes IA

---

## 1. Arquitetura Geral do Sistema

### Stack Tecnológico
| Camada | Tecnologia |
|--------|------------|
| **Frontend** | React 19 + TypeScript + Vite + Tailwind CSS |
| **Backend** | Express.js (tsx runner) — arquivo único `server.ts` (2547 linhas) |
| **Database Local** | JSON file (`.data/agency_db.json`) |
| **Database Remoto** | Supabase (PostgreSQL) — opcional, sincronização bidirecional |
| **Auth** | Sessões Bearer token + scrypt (hash senhas) + API Keys com rotação |
| **IA** | Google Gemini (gemini-helium, gemini-lithium) — 23 function tools |
| **WhatsApp** | **Dual**: Baileys (WebSocket direto) + Evolution API (REST) |
| **Prospecção** | Tavily Search API com multi-key rotation (AES-256-GCM) |
| **Workers** | 6 serviços agendados (prospecting, qualification, demos, sales_whatsapp, follow_ups, reports) |

### Padrão Arquitetural
- **Monolito modular**: `server.ts` centraliza todas as rotas HTTP
- **Store layer**: `server/store.ts` abstrai persistência (local + Supabase sync)
- **Service layer**: Módulos especializados (`geminiService.ts`, `tavilyService.ts`, `whatsappService.ts`, `baileysService.ts`, `tavilyKeyManager.ts`, `agentWorkers.ts`, `supabaseSync.ts`)
- **Multi-tenancy**: Isolamento estrito por `company_id` (RLS no Supabase, filtros no store local)

---

## 2. Modelo de Dados (Domain Types) — `src/types/domain.ts` (713 linhas)

### Entidades Principais (26 tipos)

| Domínio | Entidades |
|---------|-----------|
| **CRM/Leads** | `Lead`, `LeadConsent`, `SuppressionEntry`, `SalesFollowUp`, `HumanHandoff` |
| **Clientes/Comércio** | `Client`, `Proposal`, `Order`, `Payment` |
| **Produtos/Serviços** | `SiteTemplate` (16 nichos), `Demonstration`, `HostingSite`, `SupportTicket` |
| **WhatsApp** | `WhatsAppConnection` (modos: `evolution_api`, `baileys`), `WhatsAppTemplate` |
| **IA/Agentes** | `AiProviderConfig`, `AiAgentConfig`, `AiAgentSchedule`, `AiAgentExecution`, `AiAgentTask` |
| **Prospecção** | `TavilyApiKeyRecord`, `TavilySearchJob`, `ProspectSearchLog`, `ProspectCandidate` |
| **Sistema** | `UserProfile`, `ActivityLog`, `AutomationTask`, `SchedulerSettings`, `SystemSettings` |

### Relacionamentos-Chave
- `company_id` → FK para `companies` (isolamento multi-tenant)
- `connection_id` → FK para `whatsapp_connections`
- `lead_id` → FK para `leads` (ponta de lança do funil)
- `conversation_id` → FK para `whatsapp_conversations`

---

## 3. API REST Existente — `server.ts` (2547 linhas)

### Endpoints por Domínio (70+ rotas)

| Domínio | Endpoints Principais |
|---------|---------------------|
| **Health/Auth** | `GET /api/health`, `GET /api/auth/status`, `POST /api/auth/bootstrap`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, `POST /api/auth/recover` |
| **Leads CRM** | `GET/POST /api/leads`, `GET/PATCH/DELETE /api/leads/:id`, `POST /api/leads/:id/consent`, `GET/POST/DELETE /api/suppression` |
| **Prospecção** | `GET /api/prospecting/history`, `GET/POST /api/prospecting/jobs`, `POST /api/prospecting/import`, Tavily keys CRUD |
| **Templates** | `GET/POST /api/templates`, `GET/PATCH/DELETE /api/templates/:id` |
| **Demonstrações** | `GET/POST /api/demos`, `POST /api/demos/generate`, `GET /api/public/demos/:slug` |
| **IA Center** | `GET/PATCH /api/ai/config`, `GET /api/ai/dashboard`, `POST /api/ai/execute`, `POST /api/workers/:worker/run` |
| **WhatsApp** | `GET/POST /api/whatsapp/connections`, `GET/POST /api/whatsapp/connections/:id/qr`, `POST /api/whatsapp/connections/:id/pair`, `GET/POST /api/whatsapp/templates`, `GET /api/whatsapp/conversations`, `POST /api/whatsapp/conversations/:id/messages`, `POST /api/whatsapp/webhook` |
| **Comércio** | `GET/POST /api/commerce`, `GET/POST /api/proposals`, `POST /api/orders/from-proposal`, `POST /api/webhooks/payments` (HMAC) |
| **Hospedagem/Suporte** | `GET/POST /api/hosting`, `GET/POST /api/tickets` |
| **Automação** | `GET/POST /api/automation`, `GET/PATCH /api/scheduler`, `GET/POST /api/tasks` |
| **Relatórios** | `GET /api/reports` |
| **Settings** | `GET/PATCH /api/settings` |

### Padrões de Resposta
```typescript
// Sucesso
{ data: T }
// Erro
{ error: { code: string, message: string, details?: any } }
```

---

## 4. Camada de Dados — `server/store.ts` (590 linhas)

### Interface `AgencyDatabase`
```typescript
interface AgencyDatabase {
  // Leads
  getLeads(companyId: string): Promise<Lead[]>
  createLead(companyId: string, data: Partial<Lead>): Promise<Lead>
  updateLead(companyId: string, id: string, data: Partial<Lead>): Promise<Lead>
  deleteLead(companyId: string, id: string): Promise<void>
  // ... (métodos para todas as 26 entidades)
}
```

### Persistência Híbrida
1. **Primária**: Arquivo JSON local (`.data/agency_db.json`)
2. **Secundária**: Supabase PostgreSQL (quando `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` configurados)
3. **Sync**: `server/supabaseSync.ts` — upsert ordenado por FK (16 grupos de tabelas), debounce 800ms

### Seed Data (`server/seedData.ts`)
- 5 leads de exemplo (nichos variados)
- 16 templates de site (Food + Serviços)
- Dados de comércio, automação, IA providers

---

## 5. Serviços de IA — `server/geminiService.ts` (986 linhas)

### 23 Function Tools Disponíveis (Mapeamento Direto para MCP Tools)

| Categoria | Tools |
|-----------|-------|
| **Prospecção** | `search_businesses`, `analyze_lead`, `validate_business_phone` |
| **CRM** | `get_lead_details`, `update_lead` |
| **Demos** | `create_demonstration`, `get_demonstration_url` |
| **Comércio** | `get_product_pricing`, `create_proposal` |
| **WhatsApp** | `get_whatsapp_conversation`, `send_whatsapp_message`, `schedule_follow_up` |
| **Vendas** | `register_customer_response`, `update_sales_stage`, `request_human_handoff` |
| **Relatórios** | `generate_daily_report` |

### Execução
- `GeminiService.run(prompt, tools[])` → multi-turn tool calling automático
- Tools recebem `companyId` injetado automaticamente (multi-tenancy)
- Streaming de resposta suportado

---

## 6. Prospecção com Tavily — `server/tavilyService.ts` (719 linhas) + `server/tavilyKeyManager.ts` (841 linhas)

### Fluxo de Busca
1. **Query Building**: Constrói queries otimizadas por nicho/cidade
2. **Search**: `TavilyKeyManager.executeSearch()` com rotação automática de chaves
3. **Extração**: Gemini-assisted + fallback determinístico
4. **Deduplicação**: CRM check + batch dedup (nome normalizado + telefone + website)
5. **Classificação**: Score de oportunidade (0-100) + classificação de qualidade
6. **Job Queue**: Controle de concorrência (max 3 jobs simultâneos)

### Gerenciamento de Chaves (Multi-Key Rotation)
- **Criptografia**: AES-256-GCM no backend (chaves nunca expostas ao frontend)
- **Prioridade**: Seleção por prioridade + cooldown/recovery logic
- **Auditoria**: Logs de uso, rotação, erros (tabelas `tavily_usage_logs`, `tavily_rotation_logs`, `tavily_api_errors`)
- **RLS**: Admin-only no Supabase

---

## 7. WhatsApp Dual Architecture — `server/whatsappService.ts` (1030 linhas) + `server/baileysService.ts` (549 linhas)

### Dois Modos de Conexão
| Modo | Arquitetura | Uso |
|------|-------------|-----|
| **Evolution API** | REST API externo (Docker) | Produção, multi-instância gerenciada |
| **Baileys** | WebSocket direto WhatsApp Web | Desenvolvimento, controle total |

### `WhatsAppConnection` Fields (Migração 004 + 005)
```typescript
connection_mode: 'evolution_api' | 'baileys'
instance_name: string
evolution_api_url: string
session_state: 'desconhecido' | 'conectado' | 'desconectado' | ...
auto_reconnect: boolean
always_online: boolean
keepalive_interval_sec: number (default 45)
reconnect_attempts: number
last_ping_at: timestamp
last_error: string
```

### Webhook Processing (Evolution API)
- `qr_code_updated` → Atualiza QR no banco
- `connection_update` → Estado da conexão
- `messages.upsert` → Mensagens inbound (com detecção opt-out LGPD)
- `send_message_status` → Status de entrega

### Envio com Compliance
```typescript
sendWhatsAppMessage(connectionId, to, message, options) {
  // 1. Verifica consentimento (LGPD)
  // 2. Verifica opt-out
  // 3. Verifica limite diário
  // 4. Envia via Evolution API ou Baileys
  // 5. Registra no banco com delivery_status
}
```

### Auto-Reply via Gemini
- Lock por conversa (evita race conditions)
- Contexto: lead, demo, proposta, histórico
- Handoff humano quando necessário

---

## 8. Workers Agendados — `server/agentWorkers.ts` (256 linhas)

### 6 Workers Implementados
| Worker | Função | Agendamento |
|--------|--------|-------------|
| `prospecting` | Busca leads via Tavily | Cron configurável |
| `qualification` | Qualifica leads via Gemini | Pós-prospecção |
| `demos` | Gera demonstrações automáticas | Diário |
| `sales_whatsapp` | Envia mensagens WhatsApp vendas | Janela comercial |
| `follow_ups` | Gerencia follow-ups agendados | Conforme `sales_follow_ups` |
| `reports` | Gera relatórios diários via Gemini | 07:00 America/Sao_Paulo |

### Características
- Proteção de concorrência (uma execução por worker por empresa)
- Integração com `AiAgentScheduler` (Cloud Scheduler compatível)
- Geração de relatórios via Gemini com tools de dados

---

## 9. Banco de Dados Supabase — 5 Migrations

| Migration | Tabelas/Objetos | Destaque |
|-----------|-----------------|----------|
| `001_initial_schema.sql` | 26 tabelas base | RLS por company_id, triggers updated_at, indexes |
| `002_gemini_whatsapp_cloud_agents.sql` | 15 tabelas WhatsApp/IA | Multi-conta, sessions, executions, tasks, schedules, handoffs |
| `003_tavily_key_manager.sql` | 4 tabelas Tavily | Criptografia, rotação, auditoria, RLS admin-only |
| `004_evolution_api_whatsapp.sql` | Campos Evolution API | instance_name, keepalive, auto_reconnect, session_state |
| `005_baileys_whatsapp.sql` | Constraint connection_mode | Suporte modo 'baileys' |

### RLS Policy Pattern (Todas as tabelas)
```sql
CREATE POLICY company_isolation_policy ON public.tabela
FOR ALL USING (company_id IN (SELECT company_id FROM public.profiles WHERE id = auth.uid()));
```

---

## 10. Frontend — 13 Componentes Principais (`src/components/`)

| Componente | Funcionalidade |
|------------|----------------|
| `AppShell.tsx` | Layout principal (sidebar 17 itens, mobile drawer, header notificações) |
| `OverviewView.tsx` | Dashboard KPIs (8 cards), gráficos Recharts (área + funil), leads recentes |
| `LeadsCrmView.tsx` | CRM completo (tabela/kanban/supression), LGPD consent, soft delete |
| `ProspectingView.tsx` | UI prospecção (config Tavily, job polling, review/import, analytics) |
| `CommerceView.tsx` | Vendas (propostas, pedidos, pagamentos, clientes, webhook docs) |
| `ConversationsView.tsx` | WhatsApp central (inbox filtros, conexões QR/pairing, templates, IA replies) |
| `AiCenterView.tsx` | IA Dashboard (métricas tempo real, console Gemini 16 tools, scheduler) |
| `DemosView.tsx` | Gerador demos (lead/template, validade, URLs públicas não indexadas) |
| `HostingView.tsx` | Hospedagem (SFTP/FTP, SSL/DNS, backup, Hostinger) |
| `ReportsAndSettingsView.tsx` | Relatórios + Settings (agenda, tarefas, equipe, logs admin) |
| `TemplatesView.tsx` | Biblioteca 16 nichos (preview, cover, SEO, duplicar/default) |
| `TavilyKeyManagerPanel.tsx` | Gestão chaves (dashboard, tabela, test/edit/toggle, auditoria tabs) |
| `AuthScreen.tsx` | Login/bootstrap/recuperação |

---

## 11. Segurança Atual

| Camada | Implementação |
|--------|---------------|
| **Auth** | Bearer token sessions (30 dias), scrypt hash (N=16384, r=8, p=1) |
| **API Keys** | Rotação Tavily (AES-256-GCM), prefix `tav_` |
| **Multi-tenancy** | RLS Supabase + filtros `company_id` no store local |
| **LGPD/Compliance** | Consent tracking, opt-out detection, suppression list, daily limits |
| **Webhook Security** | HMAC verification (payments), idempotency keys (WhatsApp events) |
| **Input Validation** | Zod schemas (implícito via TypeScript), parameterized queries via Supabase |

---

## 12. Gaps para Servidor MCP (Conforme Spec 13 Seções)

### O que EXISTE ✅
- [x] Tipos de domínio completos (26 entidades)
- [x] API REST funcional (70+ endpoints)
- [x] 23 Gemini function tools mapeáveis para MCP tools
- [x] Multi-tenancy (company_id isolation)
- [x] Autenticação Bearer + API Keys
- [x] Rate limiting básico (concorrência workers)
- [x] Audit logging (ActivityLog, Tavily logs, WhatsApp webhook events)
- [x] Supabase/PostgreSQL com RLS
- [x] Documentação implícita no código (TypeScript types)

### O que FALTA para MCP Server ❌
| Spec Section | Gap |
|--------------|-----|
| **1. Arquitetura MCP** | Servidor MCP separado (Streamable HTTP + STDIO) |
| **2. 7 Tool Categories** | Mapear 23 Gemini tools → 7 categorias MCP + adicionar faltantes |
| **3. ERP REST Integration** | Cliente MCP → ERP REST (já existe, mas precisa wrapper MCP) |
| **4. Supabase Direct** | MCP tools com queries diretas Supabase (bypass REST) |
| **5. Auth MCP** | OAuth 2.1 / API Keys MCP-specific com scopes granulares |
| **6. Security** | Token bucket rate limiting MCP, SQL injection guard, PII encryption MCP-level |
| **7. Testing** | Zero testes (unit, integration, contract, chaos, load) |
| **8. Docs** | OpenAPI spec, README MCP, Claude Code config (mcp.json) |

---

## 13. Mapeamento Proposto: 23 Gemini Tools → 7 Categorias MCP

| Categoria MCP | Tools Existentes | Tools Novas Necessárias |
|---------------|------------------|-------------------------|
| **1. Leads & CRM** | `get_lead_details`, `update_lead`, `analyze_lead`, `validate_business_phone` | `create_lead`, `list_leads`, `delete_lead`, `manage_consent`, `manage_suppression` |
| **2. Clients & Commerce** | `get_product_pricing`, `create_proposal` | `create_client`, `list_clients`, `get_client`, `create_order`, `list_orders`, `record_payment`, `manage_proposals` |
| **3. Products & Services** | `create_demonstration`, `get_demonstration_url` | `list_templates`, `get_template`, `manage_hosting`, `manage_tickets` |
| **4. Proposals & Sales** | `register_customer_response`, `update_sales_stage`, `request_human_handoff` | `create_proposal_full`, `send_proposal`, `track_proposal`, `manage_follow_ups` |
| **5. Financials** | — | `list_payments`, `get_financial_summary`, `generate_invoice`, `reconcile_payments` |
| **6. Commercial Intelligence** | `search_businesses`, `generate_daily_report` | `run_prospecting_job`, `get_prospecting_analytics`, `analyze_market`, `competitor_intel` |
| **7. Communications (WhatsApp)** | `get_whatsapp_conversation`, `send_whatsapp_message`, `schedule_follow_up` | `manage_connections`, `get_qr_code`, `pair_phone`, `manage_templates`, `get_conversations`, `get_messages` |

---

## 14. Plano de Implementação MCP Server

### Fase 1: Fundação (Semana 1)
1. **Projeto Node.js/TypeScript** com `@modelcontextprotocol/sdk`
2. **Transportes**: Streamable HTTP (porta 3001) + STDIO
3. **Config**: `mcp.json` para Claude Code, variáveis ambiente
4. **Auth MCP**: API Keys com scopes (leads:read, leads:write, whatsapp:send, etc.)

### Fase 2: Tools Core (Semana 2)
1. **Wrapper ERP REST Client** → chama `server.ts` endpoints
2. **Supabase Direct Client** → queries RLS-aware (service role key)
3. **Implementar 7 categorias** (aprox. 45 tools)
4. **Validação Zod** em todos os inputs

### Fase 3: Segurança & Observabilidade (Semana 3)
1. **Rate Limiting**: Token bucket por API key + IP
2. **Audit Log**: Estruturado (Pino) → arquivo + Supabase `mcp_audit_logs`
3. **SQL Injection Guard**: Prepared statements only, query allowlist
4. **PII Encryption**: Campos sensíveis (telefone, email, CPF) criptografados em logs

### Fase 4: Testes & Docs (Semana 4)
1. **Unit**: Vitest (tools isoladas, mock ERP/Supabase)
2. **Integration**: Testcontainers (Supabase local + ERP mock)
3. **Contract**: Schema validation (Zod ↔ MCP tool schema)
4. **Chaos**: Network failure, rate limit, auth expiry
5. **Load**: k6 (100 req/s sustained)
6. **OpenAPI 3.1** + **README** + **Claude Code config example**

---

## 15. Configuração Claude Code (Target Final)

```json
// ~/.claude/mcp.json ou .mcp.json no projeto
{
  "mcpServers": {
    "agencia-digital-erp": {
      "command": "node",
      "args": ["dist/mcp-server.js"],
      "env": {
        "ERP_API_URL": "http://localhost:3000",
        "ERP_API_KEY": "mcp_sk_...",
        "SUPABASE_URL": "https://xxx.supabase.co",
        "SUPABASE_SERVICE_ROLE_KEY": "eyJ...",
        "MCP_AUTH_API_KEY": "mcp_sk_...",
        "MCP_RATE_LIMIT_RPS": "10",
        "MCP_AUDIT_LOG_PATH": "./logs/mcp-audit.log"
      }
    }
  }
}
```

---

## 16. Estimativa de Esforço

| Fase | Dias | Complexidade |
|------|------|--------------|
| Fundação + Transportes | 3 | Média |
| 45 Tools (7 categorias) | 7 | Alta |
| Segurança + Observabilidade | 3 | Média |
| Testes (5 tipos) | 5 | Alta |
| Documentação | 2 | Baixa |
| **Total** | **20 dias** | **Alta** |

---

## 17. Próximos Passos Imediatos

1. **Criar especificação detalhada** de cada tool (input/output schemas)
2. **Inicializar projeto MCP** com `npm init` + `@modelcontextprotocol/sdk`
3. **Desenvolver cliente ERP REST** tipado (TypeScript)
4. **Implementar primeira categoria** (Leads & CRM) como proof-of-concept
5. **Validar com Claude Code** via STDIO transport

---

*Documento gerado a partir de análise completa do código-fonte em C:\claudepro\cad*
*Última atualização: 2026-12-23*