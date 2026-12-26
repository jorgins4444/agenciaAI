import crypto from 'node:crypto';
import type { AiAgentExecution, AiProviderId, ToolCallRecord } from '../src/types/domain.ts';
import { DEFAULT_COMPANY_ID, loadDb, persistDb } from './store.ts';
import { GeminiService, isGeminiConfigured, resolveGeminiModel } from './geminiService.ts';
import { isNvidiaConfigured, resolveNvidiaConfig } from './prospectingEngines.ts';
import { TavilyKeyManager } from './tavilyKeyManager.ts';
import { getWhatsAppEnvStatus } from './whatsappService.ts';
import { getZaiPublicStatus, isZaiConfigured, resolveZaiConfig } from './zaiService.ts';

export type AiProviderSelection = AiProviderId | 'auto';

export const AI_PROVIDER_PRESET_MODELS: Record<AiProviderId, string[]> = {
  gemini: ['gemini-helium', 'gemini-2.5-flash', 'gemini-2.5-pro'],
  nvidia: [
    'meta/llama-3.3-70b-instruct',
    'deepseek-ai/deepseek-r1',
    'qwen/qwen2.5-72b-instruct',
    'mistralai/mixtral-8x22b-instruct-v0.1',
    'nvidia/llama-3.1-nemotron-70b-instruct',
  ],
  zai: ['glm-4.5-air', 'glm-4.5', 'glm-4-plus', 'glm-4-flash'],
};

export interface AiExecutionRequest {
  provider?: AiProviderSelection;
  model?: string;
  systemInstruction?: string;
  prompt: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  companyId?: string;
  workerName?: string;
  taskType?: string;
  leadId?: string | null;
  conversationId?: string | null;
  enableTools?: boolean;
  enableFallback?: boolean;
  actor?: string;
  maxTokens?: number;
}

export interface AiExecutionResult {
  text: string;
  provider: AiProviderId;
  model: string;
  toolsCalled: ToolCallRecord[];
  promptChars: number;
  outputChars: number;
  estimatedCostBrl: number;
  execution: AiAgentExecution;
  fallbackUsed?: boolean;
}

function estimateTokens(chars: number): number {
  return Math.max(0, Math.ceil(chars / 4));
}

function estimateOpenAiCompatCostBrl(
  provider: 'nvidia' | 'zai',
  promptChars: number,
  outputChars: number,
): number {
  const inTok = estimateTokens(promptChars);
  const outTok = estimateTokens(outputChars);
  const inRate = provider === 'nvidia' ? 0.25 : 0.12;
  const outRate = provider === 'nvidia' ? 0.75 : 0.48;
  return Number((((inTok * inRate + outTok * outRate) / 1_000_000) * 5.6).toFixed(5));
}

function addAgentLog(
  companyId: string,
  level: 'info' | 'aviso' | 'erro',
  source: string,
  message: string,
): void {
  const db = loadDb();
  if (!db.ai_agent_logs) db.ai_agent_logs = [];
  db.ai_agent_logs.unshift({
    id: `aglog-${crypto.randomUUID().slice(0, 8)}`,
    company_id: companyId,
    level,
    source,
    message,
    created_at: new Date().toISOString(),
  });
  if (db.ai_agent_logs.length > 250) {
    db.ai_agent_logs = db.ai_agent_logs.slice(0, 250);
  }
}

export function isProviderConfigured(provider: AiProviderId): boolean {
  if (provider === 'gemini') return isGeminiConfigured();
  if (provider === 'nvidia') return isNvidiaConfigured();
  return isZaiConfigured();
}

export function getResolvedProviderModel(provider: AiProviderId, requested?: string): string {
  const db = loadDb();
  const cfg = db.ai_providers.find((p) => p.provider === provider);
  const raw = (requested || cfg?.model || '').trim();
  if (provider === 'gemini') return resolveGeminiModel(raw || undefined);
  if (provider === 'nvidia') return raw || resolveNvidiaConfig().model;
  return raw || resolveZaiConfig().model;
}

export function hasAnyConfiguredAiProvider(): boolean {
  return isGeminiConfigured() || isNvidiaConfigured() || isZaiConfigured();
}

function getProviderCandidateOrder(
  selection: AiProviderSelection,
  enableTools: boolean,
  enableFallback: boolean,
): AiProviderId[] {
  const db = loadDb();
  const isActive = (p: AiProviderId) => {
    const cfg = db.ai_providers.find((x) => x.provider === p);
    return cfg ? cfg.is_active !== false : true;
  };

  if (selection !== 'auto') {
    if (!enableFallback) return [selection];
    const allProviders: AiProviderId[] = ['gemini', 'nvidia', 'zai'];
    const fallbacks: AiProviderId[] = allProviders.filter(
      (p) => p !== selection && isActive(p) && isProviderConfigured(p),
    );
    return [selection, ...fallbacks];
  }

  const baseOrder: AiProviderId[] = enableTools
    ? ['gemini', 'nvidia', 'zai']
    : ['gemini', 'nvidia', 'zai'];

  const configuredAndActive = baseOrder.filter((p) => isActive(p) && isProviderConfigured(p));
  if (configuredAndActive.length > 0) return configuredAndActive;
  const configuredAny = baseOrder.filter((p) => isProviderConfigured(p));
  return configuredAny.length > 0 ? configuredAny : ['gemini'];
}

async function runOpenAiCompatibleProvider(
  provider: 'nvidia' | 'zai',
  req: AiExecutionRequest,
): Promise<AiExecutionResult> {
  const started = Date.now();
  const db = loadDb();
  const companyId = req.companyId || DEFAULT_COMPANY_ID;
  const workerName = req.workerName || 'api_principal';
  const taskType = req.taskType || 'execucao_direta';
  const cfg = db.ai_providers.find((p) => p.provider === provider);
  const envCfg = provider === 'nvidia' ? resolveNvidiaConfig() : resolveZaiConfig();
  const providerLabel = provider === 'nvidia' ? 'NVIDIA NIM' : 'GLM Z.AI';
  const envKeyName = provider === 'nvidia' ? 'NVIDIA_API_KEY' : 'ZAI_API_KEY';
  const model = (req.model || cfg?.model || envCfg.model).trim() || envCfg.model;
  const maxTokens = Math.min(8192, Math.max(128, req.maxTokens || cfg?.max_tokens || 2048));
  const systemInstruction =
    req.systemInstruction || GeminiService.buildCommercialSystemInstruction(companyId);

  if (!envCfg.apiKey || envCfg.apiKey.length < 10) {
    const errMsg = `A chave ${envKeyName} não está configurada no servidor. Configure em Configurações > Variáveis.`;
    addAgentLog(companyId, 'erro', workerName, `[${providerLabel}] ${errMsg}`);
    persistDb();
    throw new Error(errMsg);
  }

  const totalPromptChars = systemInstruction.length + req.prompt.length;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);

  try {
    const resp = await fetch(`${envCfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${envCfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        temperature: 0.4,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: req.prompt },
        ],
      }),
      signal: controller.signal,
    });

    const rawText = await resp.text();
    if (!resp.ok) {
      let detail = '';
      try {
        const parsed = JSON.parse(rawText) as { error?: { message?: string } | string; message?: string };
        detail =
          typeof parsed.error === 'string'
            ? parsed.error
            : parsed.error?.message || parsed.message || '';
      } catch {
        detail = rawText.slice(0, 180);
      }
      if (resp.status === 401 || resp.status === 403) {
        throw new Error(`A chave ${envKeyName} parece inválida ou sem permissão (HTTP ${resp.status}).`);
      }
      if (resp.status === 429) {
        throw new Error(`Limite de cota atingido em ${providerLabel} (HTTP 429).${detail ? ` ${detail}` : ''}`);
      }
      throw new Error(`Erro em ${providerLabel} (HTTP ${resp.status}).${detail ? ` ${detail}` : ''}`);
    }

    const json = JSON.parse(rawText) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
    };
    const msgObj = json.choices?.[0]?.message;
    const text = String(msgObj?.content || msgObj?.reasoning_content || '').trim();
    if (!text) {
      throw new Error(`${providerLabel} não retornou conteúdo para esta solicitação.`);
    }

    const totalOutputChars = text.length;
    const estimatedCostBrl = estimateOpenAiCompatCostBrl(provider, totalPromptChars, totalOutputChars);
    const execution: AiAgentExecution = {
      id: `exec-${crypto.randomUUID().slice(0, 8)}`,
      company_id: companyId,
      worker_name: workerName,
      task_type: taskType,
      provider,
      model,
      lead_id: req.leadId || null,
      conversation_id: req.conversationId || null,
      tools_called: [],
      prompt_tokens_est: estimateTokens(totalPromptChars),
      output_tokens_est: estimateTokens(totalOutputChars),
      estimated_cost_brl: estimatedCostBrl,
      status: 'sucesso',
      duration_ms: Date.now() - started,
      created_at: new Date().toISOString(),
    };

    if (!db.ai_agent_executions) db.ai_agent_executions = [];
    db.ai_agent_executions.unshift(execution);
    if (db.ai_agent_executions.length > 200) db.ai_agent_executions = db.ai_agent_executions.slice(0, 200);

    db.ai_usage_logs.unshift({
      id: `ailog-${crypto.randomUUID().slice(0, 8)}`,
      provider,
      model,
      task_type: taskType,
      lead_id: req.leadId || null,
      prompt_chars: totalPromptChars,
      output_chars: totalOutputChars,
      estimated_cost_brl: estimatedCostBrl,
      status: 'sucesso',
      created_at: execution.created_at,
    });

    addAgentLog(
      companyId,
      'info',
      workerName,
      `Execução "${taskType}" concluída via ${providerLabel} (${model}).`,
    );
    persistDb();

    return {
      text,
      provider,
      model,
      toolsCalled: [],
      promptChars: totalPromptChars,
      outputChars: totalOutputChars,
      estimatedCostBrl,
      execution,
    };
  } catch (err: unknown) {
    const rawMsg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Tempo limite excedido ao chamar ${providerLabel}.`
          : err.message
        : String(err);
    const execution: AiAgentExecution = {
      id: `exec-${crypto.randomUUID().slice(0, 8)}`,
      company_id: companyId,
      worker_name: workerName,
      task_type: taskType,
      provider,
      model,
      lead_id: req.leadId || null,
      conversation_id: req.conversationId || null,
      tools_called: [],
      prompt_tokens_est: estimateTokens(totalPromptChars),
      output_tokens_est: 0,
      estimated_cost_brl: 0,
      status: 'erro',
      error_message: rawMsg.slice(0, 300),
      duration_ms: Date.now() - started,
      created_at: new Date().toISOString(),
    };
    if (!db.ai_agent_executions) db.ai_agent_executions = [];
    db.ai_agent_executions.unshift(execution);
    db.ai_usage_logs.unshift({
      id: `ailog-${crypto.randomUUID().slice(0, 8)}`,
      provider,
      model,
      task_type: taskType,
      lead_id: req.leadId || null,
      prompt_chars: totalPromptChars,
      output_chars: 0,
      estimated_cost_brl: 0,
      status: 'erro',
      error_message: rawMsg.slice(0, 260),
      created_at: execution.created_at,
    });
    addAgentLog(companyId, 'erro', workerName, `[${providerLabel}] ${rawMsg.slice(0, 240)}`);
    persistDb();
    throw new Error(rawMsg);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Roteador unificado de IA da plataforma.
 * Suporta Google Gemini (com Function Calling), NVIDIA NIM (Llama/DeepSeek/Qwen) e GLM Z.AI,
 * além de modo automático com fallback entre os provedores configurados.
 */
export async function executeAiRequest(req: AiExecutionRequest): Promise<AiExecutionResult> {
  const selection: AiProviderSelection = req.provider || 'auto';
  const enableTools = Boolean(req.enableTools);
  const enableFallback = req.enableFallback ?? selection === 'auto';
  const candidates = getProviderCandidateOrder(selection, enableTools, enableFallback);
  const errors: string[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const provider = candidates[i];
    const overrideModel = i === 0 && selection !== 'auto' ? req.model : undefined;
    try {
      if (provider === 'gemini') {
        const res = await GeminiService.run({
          companyId: req.companyId || DEFAULT_COMPANY_ID,
          workerName: req.workerName || 'api_principal',
          taskType: req.taskType || 'execucao_direta',
          prompt: req.prompt,
          systemInstruction: req.systemInstruction,
          model: overrideModel,
          thinkingLevel: req.thinkingLevel,
          leadId: req.leadId || null,
          conversationId: req.conversationId || null,
          enableTools,
          actor: req.actor,
        });
        res.execution.provider = 'gemini';
        return {
          text: res.text,
          provider: 'gemini',
          model: res.model,
          toolsCalled: res.toolsCalled,
          promptChars: res.promptChars,
          outputChars: res.outputChars,
          estimatedCostBrl: res.estimatedCostBrl,
          execution: res.execution,
          fallbackUsed: i > 0,
        };
      }
      const res = await runOpenAiCompatibleProvider(provider, {
        ...req,
        model: overrideModel,
      });
      return {
        ...res,
        fallbackUsed: i > 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${provider}: ${msg}`);
      if (i === candidates.length - 1) {
        throw new Error(
          candidates.length > 1
            ? `Todos os provedores falharam (${errors.join(' | ')})`
            : msg,
        );
      }
    }
  }

  throw new Error('Nenhum provedor de IA está configurado no servidor.');
}

export function getProviderEnvStatus() {
  const zai = getZaiPublicStatus();
  const nvidia = resolveNvidiaConfig();
  return {
    gemini_configured: isGeminiConfigured(),
    gemini_model: resolveGeminiModel(),
    nvidia_configured: isNvidiaConfigured(),
    nvidia_model: nvidia.model,
    zai_configured: zai.configured,
    zai_model: zai.model,
    zai_search_engine: zai.search_engine,
    tavily_configured: TavilyKeyManager.hasAnyConfiguredKey(),
    whatsapp_configured: getWhatsAppEnvStatus().whatsapp_configured,
    whatsapp_webhook_configured: Boolean(
      process.env.EVOLUTION_WEBHOOK_SECRET || process.env.EVOLUTION_API_KEY,
    ),
    payment_webhook_configured: Boolean(process.env.PAYMENT_WEBHOOK_SECRET),
    mercadopago_configured: Boolean((process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim().length >= 10),
    mercadopago_oauth_configured: Boolean(
      (process.env.MERCADOPAGO_CLIENT_ID || '').trim().length >= 4 &&
        (process.env.MERCADOPAGO_CLIENT_SECRET || '').trim().length >= 8,
    ),
    hostinger_sftp_configured: Boolean(
      process.env.HOSTINGER_SFTP_HOST && process.env.HOSTINGER_SFTP_USER,
    ),
    supabase_configured: Boolean(
      process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY,
    ),
    worker_auth_configured: Boolean(process.env.WORKER_AUTH_SECRET),
  };
}
