# Execução 24 horas na nuvem — Google Cloud Run, Scheduler e Tasks

Este diretório prepara a execução contínua da **Agência Digital IA** na nuvem, sem depender de navegador aberto ou computador ligado.

## Serviços separados (6)
1. `agencia-api` — API principal, painel e webhook oficial da Meta.
2. `agencia-worker-prospecting` — prospecção assíncrona via Tavily.
3. `agencia-worker-demos` — geração e expiração de sites demonstrativos.
4. `agencia-worker-whatsapp` — atendimento comercial autônomo com Gemini.
5. `agencia-worker-followups` — acompanhamento de negociações com validação LGPD.
6. `agencia-worker-reports` — monitoramento e relatórios executivos em R$.

## Pré-requisitos
- Projeto GCP com faturamento ativo (`southamerica-east1`).
- Segredos gravados no **Google Secret Manager**: `GEMINI_API_KEY`, `TAVILY_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WORKER_AUTH_SECRET`, `PAYMENT_WEBHOOK_SECRET`.
- Fila Cloud Tasks criada:
  ```bash
  gcloud tasks queues create agency-ai-tasks --location=southamerica-east1 --max-concurrent-dispatches=3 --max-attempts=3
  ```

## Publicação
```bash
gcloud builds submit --config cloud-run/cloudbuild.yaml .
```

Os endpoints `/api/workers/:worker/run` exigem autenticação de serviço via cabeçalho `X-Worker-Token` (comparado em tempo constante com `WORKER_AUTH_SECRET`) ou sessão administrativa válida.
