import { GeminiService, isGeminiConfigured, resolveGeminiModel } from './geminiService.ts';
import { TavilyKeyManager } from './tavilyKeyManager.ts';
import { getWhatsAppEnvStatus } from './whatsappService.ts';
import { getZaiPublicStatus } from './zaiService.ts';

export interface AiExecutionRequest {
  provider?: 'gemini';
  model?: string;
  systemInstruction: string;
  prompt: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  companyId?: string;
  taskType?: string;
  leadId?: string | null;
  enableTools?: boolean;
}

export interface AiExecutionResult {
  text: string;
  provider: 'gemini';
  model: string;
  promptChars: number;
  outputChars: number;
  estimatedCostBrl: number;
}

/**
 * Camada compatível que delega exclusivamente para o GeminiService.
 * A integração com Anthropic/Claude foi totalmente removida.
 */
export async function executeAiRequest(req: AiExecutionRequest): Promise<AiExecutionResult> {
  const res = await GeminiService.run({
    companyId: req.companyId || '00000000-0000-0000-0000-000000000001',
    workerName: 'api_principal',
    taskType: req.taskType || 'execucao_direta',
    prompt: req.prompt,
    systemInstruction: req.systemInstruction,
    model: req.model,
    thinkingLevel: req.thinkingLevel,
    leadId: req.leadId || null,
    enableTools: Boolean(req.enableTools),
  });
  return {
    text: res.text,
    provider: 'gemini',
    model: res.model,
    promptChars: res.promptChars,
    outputChars: res.outputChars,
    estimatedCostBrl: res.estimatedCostBrl,
  };
}

export function getProviderEnvStatus() {
  const zai = getZaiPublicStatus();
  return {
    gemini_configured: isGeminiConfigured(),
    gemini_model: resolveGeminiModel(),
    zai_configured: zai.configured,
    zai_model: zai.model,
    zai_search_engine: zai.search_engine,
    tavily_configured: TavilyKeyManager.hasAnyConfiguredKey(),
    whatsapp_configured: getWhatsAppEnvStatus().whatsapp_configured,
    whatsapp_webhook_configured: Boolean(
      process.env.EVOLUTION_WEBHOOK_SECRET || process.env.EVOLUTION_API_KEY,
    ),
    payment_webhook_configured: Boolean(process.env.PAYMENT_WEBHOOK_SECRET),
    hostinger_sftp_configured: Boolean(
      process.env.HOSTINGER_SFTP_HOST && process.env.HOSTINGER_SFTP_USER,
    ),
    supabase_configured: Boolean(
      process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY,
    ),
    worker_auth_configured: Boolean(process.env.WORKER_AUTH_SECRET),
  };
}
