# Configuração do Supabase — Agência Digital IA

Este projeto opera com **Supabase PostgreSQL**, **Supabase Auth** e **Supabase Storage**, com isolamento por empresa (`company_id`) e Row Level Security (RLS), tendo **Google Gemini** como único provedor de IA.

## 1. Aplicar as migrations

1. Crie um projeto no [Supabase](https://supabase.com/dashboard).
2. Abra o **SQL Editor** e execute na ordem:
   - `supabase/migrations/001_initial_schema.sql` (estrutura base — 26 tabelas + RLS).
   - `supabase/migrations/002_gemini_whatsapp_cloud_agents.sql` (15 tabelas para WhatsApp Cloud API multi-conta, sessões Gemini, filas, agendamentos, handoffs e follow-ups).
   - `supabase/migrations/003_tavily_key_manager.sql` (4 tabelas para gerenciamento de múltiplas API Keys Tavily, logs de uso, rotação automática e erros).
   - `supabase/migrations/004_evolution_api_whatsapp.sql` (adapta `whatsapp_connections` para Evolution API por QR Code com keepalive e reconexão automática persistente).
   - `supabase/migrations/005_baileys_whatsapp.sql` (adiciona suporte ao modo de conexão `baileys` direto no Node.js com sessão persistente em disco).
   - `supabase/migrations/006_vercel_runtime_config.sql` (tabela `app_runtime_config` com RLS fechado para armazenar variáveis de ambiente criptografadas no banco, ideal para deploy na Vercel).
3. As credenciais externas (`GEMINI_API_KEY`, `TAVILY_API_KEY`, `EVOLUTION_API_KEY`) **nunca** são armazenadas em claro em tabelas acessíveis ao frontend; apenas em variáveis de servidor ou criptografadas com AES-256-GCM usando `TAVILY_KEY_ENCRYPTION_SECRET`.

## 2. Variáveis de ambiente (somente backend)

Configure em **Settings > Secrets** no AI Studio ou no **Google Secret Manager** do Cloud Run:

| Variável | Onde usar | Descrição |
| --- | --- | --- |
| `SUPABASE_URL` | Backend | URL do projeto (`https://<ref>.supabase.co`) |
| `SUPABASE_ANON_KEY` | Frontend/Backend | Chave pública anônima (respeita RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Somente Backend** | Chave administrativa para webhooks, filas e workers 24h |
| `GEMINI_API_KEY` | **Somente Backend** | Chave oficial Google Gemini (único provedor de IA) |
| `GEMINI_MODEL` | **Somente Backend** | Modelo configurável (padrão: `gemini-helium`) |
| `TAVILY_API_KEY` | **Somente Backend** | Chave fallback opcional via ambiente para Tavily Search API |
| `TAVILY_KEY_ENCRYPTION_SECRET` | **Somente Backend** | Segredo para criptografia AES-256-GCM das múltiplas chaves Tavily cadastradas no painel |
| `EVOLUTION_API_URL` | **Somente Backend** | URL pública do servidor Evolution API v2 |
| `EVOLUTION_API_KEY` | **Somente Backend** | Chave de autenticação da Evolution API (nunca exposta no frontend) |
| `EVOLUTION_INSTANCE_NAME` | **Somente Backend** | Nome padrão opcional da instância WhatsApp |
| `EVOLUTION_WEBHOOK_SECRET` | **Somente Backend** | Segredo para validar webhooks enviados pela Evolution API |
| `EVOLUTION_KEEPALIVE_INTERVAL_SEC` | **Somente Backend** | Intervalo de verificação/reconexão persistente (padrão: `45`) |
| `WORKER_AUTH_SECRET` | **Somente Backend** | Segredo compartilhado entre Cloud Scheduler/Tasks e Cloud Run |
| `PAYMENT_WEBHOOK_SECRET` | **Somente Backend** | Validação HMAC-SHA256 dos webhooks de pagamento |

## 3. Publicação na nuvem

Consulte `cloud-run/README_CLOUD_RUN.md` para publicar os serviços Cloud Run e `docker-compose.evolution.yml` para subir a Evolution API v2 com sessão persistente (PostgreSQL + Redis + volume local).
