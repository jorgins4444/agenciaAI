import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import type {
  AiAgentExecution,
  Conversation,
  Lead,
  ToolCallRecord,
} from '../src/types/domain.ts';
import {
  DEFAULT_COMPANY_ID,
  computeOpportunityScore,
  createSlug,
  loadDb,
  logActivity,
  persistDb,
} from './store.ts';
import { enqueueTavilyJob, normalizeBrazilianPhone } from './tavilyService.ts';
import { buildDemoPublicUrl } from './demoUrl.ts';
import { formatTemplatesForAgentPrompt } from './whatsappTemplates.ts';
import {
  listBridges,
  listUnifiedWhatsAppContacts,
  sendMessageViaBridge,
} from './whatsappBridgeService.ts';
import {
  createMercadoPagoCheckout,
  formatPixCustomerMessage,
  getMercadoPagoPublicStatus,
  getPixSettings,
} from './mercadoPagoService.ts';
import {
  discoverBusinessDigitalPresence,
  generateAiCatalogContent,
  sanitizePublicImageUrl,
  signMediaProxyUrl,
} from './brandEnrichmentService.ts';
import type { DemoStylePreset } from '../src/types/domain.ts';

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export const ALLOWED_SALES_STAGES = [
  'Novo contato',
  'Primeiro atendimento',
  'Aguardando resposta',
  'Interessado',
  'Demonstrativo enviado',
  'Em negociação',
  'Proposta enviada',
  'Aguardando pagamento',
  'Venda concluída',
  'Perdido',
  'Atendimento humano',
] as const;

export function resolveGeminiModel(requested?: string): string {
  const candidate = (requested || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();
  if (!candidate || DEPRECATED_MODELS.has(candidate)) {
    return DEFAULT_GEMINI_MODEL;
  }
  if (!/^[a-z0-9][a-z0-9._-]{2,64}$/i.test(candidate)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return candidate;
}

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY;
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

function estimateTokens(chars: number): number {
  return Math.max(0, Math.ceil(chars / 4));
}

function estimateCostBrl(promptChars: number, outputChars: number): number {
  const inTokens = estimateTokens(promptChars);
  const outTokens = estimateTokens(outputChars);
  return Number((((inTokens * 0.15 + outTokens * 0.6) / 1_000_000) * 5.6).toFixed(5));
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

export const GEMINI_AGENT_TOOLS = [
  {
    type: 'function' as const,
    name: 'search_businesses',
    description: 'Inicia uma busca assíncrona de empresas públicas via Tavily Search API para cidade e nicho.',
    parameters: {
      type: 'object',
      properties: {
        state: { type: 'string', description: 'UF com 2 letras (ex.: MA, PI, SP).' },
        city: { type: 'string', description: 'Nome da cidade.' },
        niche: { type: 'string', description: 'Segmento/nicho (ex.: Pizzarias, Barbearias).' },
        subcategory: { type: 'string', description: 'Subcategoria opcional.' },
        max_results: { type: 'integer', description: 'Quantidade máxima (1 a 20).' },
      },
      required: ['state', 'city', 'niche'],
    },
  },
  {
    type: 'function' as const,
    name: 'analyze_lead',
    description: 'Calcula e explica a pontuação de oportunidade comercial de um lead do CRM.',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead no CRM.' },
      },
      required: ['lead_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'validate_business_phone',
    description: 'Normaliza e valida um telefone comercial brasileiro com DDI 55.',
    parameters: {
      type: 'object',
      properties: {
        phone: { type: 'string', description: 'Número de telefone informado.' },
      },
      required: ['phone'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_lead_details',
    description: 'Consulta os dados confirmados de um lead no CRM (isolado por empresa).',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead.' },
      },
      required: ['lead_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'update_lead',
    description: 'Atualiza observações ou informações comerciais confirmadas de um lead no CRM.',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead.' },
        notes_to_append: { type: 'string', description: 'Anotação comercial a registrar.' },
        contact_name: { type: 'string', description: 'Nome do responsável confirmado.' },
      },
      required: ['lead_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'research_business_digital_presence',
    description:
      'Pesquisa anonimamente se o cliente possui site oficial e Instagram público, extraindo fotos de produtos, banners, paleta de cores, bio, tagline e horários para montar um catálogo digital exclusivo.',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead no CRM.' },
        website_url: { type: 'string', description: 'URL opcional do site se já conhecida.' },
        instagram_url: { type: 'string', description: 'Perfil ou URL opcional do Instagram se já conhecido.' },
      },
      required: ['lead_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_demonstration',
    description:
      'Cria e salva autonomamente uma página demonstrativa / catálogo digital exclusivo para um lead. Se auto_build_catalog=true ou houver pesquisa digital no lead, aproveita fotos, banners, paleta e Instagram reais extraídos para montar um modelo persuasivo sob medida.',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead.' },
        template_id: { type: 'string', description: 'ID de um template específico (opcional).' },
        style_preset: {
          type: 'string',
          description: 'editorial_luxury | modern_catalog | gastronomy_dark | clean_boutique | tech_services',
        },
        auto_build_catalog: {
          type: 'boolean',
          description: 'Se true (padrão quando o lead tem pesquisa digital), usa a IA com os dados e fotos extraídas para montar o catálogo completo.',
        },
        title: { type: 'string', description: 'Título da página demonstrativa.' },
        headline: { type: 'string', description: 'Chamada principal personalizada para a empresa.' },
        subheadline: { type: 'string', description: 'Subtítulo persuasivo e objetivo.' },
        tagline: { type: 'string', description: 'Slogan curto da marca.' },
        about: { type: 'string', description: 'Descrição curta da empresa baseada em dados confirmados.' },
        hours: { type: 'string', description: 'Horário de funcionamento (se confirmado).' },
        address: { type: 'string', description: 'Endereço da empresa.' },
        whatsapp: { type: 'string', description: 'WhatsApp comercial da empresa.' },
        cta_label: { type: 'string', description: 'Texto do botão principal (CTA).' },
        accent_color: { type: 'string', description: 'Cor hexadecimal principal (ex.: #4F6BFF).' },
        cover_image_url: { type: 'string', description: 'URL de capa real extraída (opcional).' },
        valid_days: { type: 'number', description: 'Validade da prévia em dias (1 a 90; padrão 14).' },
        force_new: { type: 'boolean', description: 'Se true, cria uma nova demonstração mesmo se já existir uma ativa.' },
        items: {
          type: 'array',
          description: 'Lista opcional de produtos/serviços exibidos no catálogo.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
              priceLabel: { type: 'string' },
              category: { type: 'string' },
              badge: { type: 'string' },
              imageUrl: { type: 'string' },
            },
            required: ['name'],
          },
        },
      },
      required: ['lead_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'update_demonstration',
    description:
      'Atualiza e salva autonomamente uma demonstração já existente (conteúdo, estilo visual, headline, itens com fotos/categorias, cores, horários, status ou feedback) usando demo_id ou lead_id.',
    parameters: {
      type: 'object',
      properties: {
        demo_id: { type: 'string', description: 'ID da demonstração.' },
        lead_id: { type: 'string', description: 'ID do lead (atualiza a demonstração ativa mais recente desse lead).' },
        style_preset: {
          type: 'string',
          description: 'editorial_luxury | modern_catalog | gastronomy_dark | clean_boutique | tech_services',
        },
        title: { type: 'string' },
        headline: { type: 'string' },
        subheadline: { type: 'string' },
        about: { type: 'string' },
        hours: { type: 'string' },
        address: { type: 'string' },
        whatsapp: { type: 'string' },
        cta_label: { type: 'string' },
        accent_color: { type: 'string' },
        status: { type: 'string', description: 'rascunho, publicada, aprovada, ajustes_solicitados ou expirada.' },
        client_feedback: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
              priceLabel: { type: 'string' },
              category: { type: 'string' },
              badge: { type: 'string' },
              imageUrl: { type: 'string' },
            },
            required: ['name'],
          },
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_demonstration_url',
    description: 'Retorna o link real de uma demonstração publicada para o lead, se existir.',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead.' },
      },
      required: ['lead_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_product_pricing',
    description: 'Consulta os preços e condições comerciais reais cadastrados no sistema (nunca invente valores).',
    parameters: {
      type: 'object',
      properties: {
        segment: { type: 'string', description: 'Opcional: food ou servicos.' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'create_proposal',
    description: 'Cria uma proposta comercial oficial no CRM usando exclusivamente os preços cadastrados.',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead.' },
        include_hosting: { type: 'boolean', description: 'Incluir hospedagem mensal.' },
        include_domain: { type: 'boolean', description: 'Incluir registro de domínio anual.' },
        include_maintenance: { type: 'boolean', description: 'Incluir manutenção mensal opcional.' },
      },
      required: ['lead_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_payment_options',
    description:
      'Consulta a Chave Pix configurada (CPF, E-mail, CNPJ, Telefone ou Aleatória), instruções e status do Checkout Externo do Mercado Pago para enviar dados reais ao cliente.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Valor opcional em BRL para montar a mensagem de pagamento.' },
        order_number: { type: 'string', description: 'Número do pedido opcional.' },
        client_name: { type: 'string', description: 'Nome do cliente opcional.' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'create_mercadopago_checkout',
    description:
      'Gera um link real de checkout externo do Mercado Pago para um pedido, proposta ou valor negociado com o cliente.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'ID ou número do pedido existente.' },
        proposal_id: { type: 'string', description: 'ID da proposta comercial.' },
        lead_id: { type: 'string', description: 'ID do lead cliente.' },
        title: { type: 'string', description: 'Título da cobrança.' },
        amount: { type: 'number', description: 'Valor em reais (BRL), quando não houver proposta/pedido.' },
        payer_email: { type: 'string', description: 'E-mail opcional do cliente pagador.' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_whatsapp_connection_status',
    description:
      'Consulta o status atual do Bridge WhatsApp e conexões (online/offline, número conectado e última atividade), sem expor credenciais.',
    parameters: {
      type: 'object',
      properties: {
        bridge_id: { type: 'string', description: 'Opcional: identificador do Bridge (ex.: empresa-principal).' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'list_whatsapp_conversations',
    description: 'Lista conversas recentes do WhatsApp com filtro por nome, telefone ou status.',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Filtro opcional por nome da empresa ou telefone.' },
        limit: { type: 'integer', description: 'Quantidade máxima (1 a 30; padrão 10).' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'find_whatsapp_contacts',
    description: 'Localiza contatos cadastrados no WhatsApp ou leads com telefone no ERP.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Nome ou telefone para pesquisa.' },
      },
      required: ['query'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_whatsapp_conversation',
    description: 'Lê as mensagens recentes de uma conversa vinculada à empresa atual.',
    parameters: {
      type: 'object',
      properties: {
        conversation_id: { type: 'string', description: 'ID da conversa.' },
      },
      required: ['conversation_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'send_whatsapp_message',
    description: 'Registra e envia mensagem pelo WhatsApp (Bridge/API) somente quando houver autorização/janela válida.',
    parameters: {
      type: 'object',
      properties: {
        conversation_id: { type: 'string', description: 'ID da conversa.' },
        text: { type: 'string', description: 'Texto comercial educado e objetivo.' },
      },
      required: ['conversation_id', 'text'],
    },
  },
  {
    type: 'function' as const,
    name: 'send_whatsapp_to_target',
    description:
      'Envia mensagem WhatsApp via serviço seguro do backend para uma conversa existente, contact_id, lead_id ou telefone autorizado, registrando atividade no CRM.',
    parameters: {
      type: 'object',
      properties: {
        conversation_id: { type: 'string', description: 'ID da conversa existente.' },
        contact_id: { type: 'string', description: 'ID do contato WhatsApp.' },
        lead_id: { type: 'string', description: 'ID do lead no CRM.' },
        phone: { type: 'string', description: 'Telefone com DDI e DDD.' },
        text: { type: 'string', description: 'Mensagem comercial a enviar.' },
      },
      required: ['text'],
    },
  },
  {
    type: 'function' as const,
    name: 'schedule_follow_up',
    description: 'Agenda um acompanhamento comercial respeitando consentimento e horário comercial.',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead.' },
        conversation_id: { type: 'string', description: 'ID da conversa opcional.' },
        follow_up_type: {
          type: 'string',
          description: 'lembrete_retorno | continuacao_negociacao | reenvio_proposta | confirmacao_interesse | encerramento',
        },
        hours_from_now: { type: 'integer', description: 'Daqui a quantas horas (1 a 168).' },
        message_hint: { type: 'string', description: 'Resumo do objetivo do retorno.' },
      },
      required: ['lead_id', 'follow_up_type', 'hours_from_now'],
    },
  },
  {
    type: 'function' as const,
    name: 'register_customer_response',
    description: 'Registra objeção, interesse ou resposta relevante do cliente no histórico do lead.',
    parameters: {
      type: 'object',
      properties: {
        lead_id: { type: 'string', description: 'ID do lead.' },
        summary: { type: 'string', description: 'Resumo objetivo do que o cliente informou.' },
      },
      required: ['lead_id', 'summary'],
    },
  },
  {
    type: 'function' as const,
    name: 'update_sales_stage',
    description: 'Atualiza o estágio da negociação da conversa conforme o andamento real.',
    parameters: {
      type: 'object',
      properties: {
        conversation_id: { type: 'string', description: 'ID da conversa.' },
        sales_stage: {
          type: 'string',
          description: ALLOWED_SALES_STAGES.join(' | '),
        },
      },
      required: ['conversation_id', 'sales_stage'],
    },
  },
  {
    type: 'function' as const,
    name: 'request_human_handoff',
    description: 'Solicita atendimento humano e pausa o agente automático na conversa.',
    parameters: {
      type: 'object',
      properties: {
        conversation_id: { type: 'string', description: 'ID da conversa.' },
        reason: { type: 'string', description: 'Motivo objetivo da transferência.' },
        priority: { type: 'string', description: 'baixa | media | alta | urgente' },
      },
      required: ['conversation_id', 'reason'],
    },
  },
  {
    type: 'function' as const,
    name: 'generate_daily_report',
    description: 'Gera um resumo real dos indicadores de leads, demos, conversas, propostas e vendas.',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', description: 'Escopo opcional: hoje | semana | geral.' },
      },
    },
  },
];

export interface ToolContext {
  companyId: string;
  actor: string;
  sendWhatsApp?: (conversationId: string, text: string, senderType: 'ai_agent') => Promise<{ ok: boolean; error?: string; delivery_status?: string }>;
}

function getScopedLead(leadId: string, companyId: string): Lead | null {
  const db = loadDb();
  return (
    db.leads.find(
      (l) => l.id === leadId && !l.deleted_at && (l.company_id || DEFAULT_COMPANY_ID) === companyId,
    ) || null
  );
}

function getScopedConversation(convId: string, companyId: string): Conversation | null {
  const db = loadDb();
  return (
    db.conversations.find(
      (c) => c.id === convId && (c.company_id || DEFAULT_COMPANY_ID) === companyId,
    ) || null
  );
}

export async function executeAgentTool(
  name: string,
  rawArgs: unknown,
  ctx: ToolContext,
): Promise<{ ok: boolean; result: Record<string, unknown>; summary: string }> {
  const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
  const db = loadDb();
  const now = new Date().toISOString();

  try {
    switch (name) {
      case 'search_businesses': {
        const state = String(args.state || '').trim().toUpperCase().slice(0, 2);
        const city = String(args.city || '').trim().slice(0, 80);
        const niche = String(args.niche || '').trim().slice(0, 80);
        if (!state || !city || !niche) {
          return { ok: false, result: { error: 'Informe state, city e niche.' }, summary: 'Parâmetros ausentes em search_businesses' };
        }
        const job = enqueueTavilyJob(
          {
            state,
            city,
            niche,
            subcategory: String(args.subcategory || '').slice(0, 80),
            keywords: '',
            segment: /pizz|restaur|hamburg|lanche|padaria|acai|açaí|cafet/i.test(niche) ? 'food' : 'servicos',
            max_results: Math.min(20, Math.max(1, Number(args.max_results) || 8)),
            search_depth: 'basic',
            require_phone: false,
            require_website: false,
            require_instagram: false,
          },
          ctx.actor,
        );
        return {
          ok: job.status !== 'erro',
          result: { job_id: job.id, status: job.status, error: job.error_message },
          summary: `Job Tavily ${job.id} (${job.status})`,
        };
      }

      case 'analyze_lead': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        const scored = computeOpportunityScore(lead);
        lead.opportunity_score = scored.score;
        lead.score_explanation = scored.explanation;
        lead.updated_at = now;
        persistDb();
        return {
          ok: true,
          result: { lead_id: lead.id, company_name: lead.company_name, score: scored.score, factors: scored.explanation },
          summary: `Score ${scored.score} para ${lead.company_name}`,
        };
      }

      case 'validate_business_phone': {
        const normalized = normalizeBrazilianPhone(String(args.phone || ''));
        return {
          ok: Boolean(normalized),
          result: { valid: Boolean(normalized), phone_e164: normalized || null },
          summary: normalized ? `Telefone válido: +${normalized}` : 'Telefone inválido',
        };
      }

      case 'get_lead_details': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        return {
          ok: true,
          result: {
            id: lead.id,
            company_name: lead.company_name,
            contact_name: lead.contact_name,
            niche: lead.niche,
            city: lead.city,
            state: lead.state,
            status: lead.status,
            website_status: lead.website_status,
            current_website: lead.current_website,
            consent_status: lead.consent_status,
            data_quality: lead.data_quality || 'nao_classificado',
            opportunity_score: lead.opportunity_score,
          },
          summary: `Consulta de ${lead.company_name}`,
        };
      }

      case 'update_lead': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        if (typeof args.contact_name === 'string' && args.contact_name.trim()) {
          lead.contact_name = args.contact_name.trim().slice(0, 120);
        }
        if (typeof args.notes_to_append === 'string' && args.notes_to_append.trim()) {
          const note = args.notes_to_append.trim().slice(0, 400);
          lead.notes = lead.notes ? `${lead.notes}\n[Gemini] ${note}` : `[Gemini] ${note}`;
          lead.history.unshift({ at: now, event: `Anotação registrada pelo agente: ${note}`, actor: ctx.actor });
        }
        lead.updated_at = now;
        persistDb();
        return {
          ok: true,
          result: { lead_id: lead.id, updated: true },
          summary: `Lead ${lead.company_name} atualizado`,
        };
      }

      case 'research_business_digital_presence': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        const brand = await discoverBusinessDigitalPresence({
          companyName: lead.company_name,
          city: lead.city,
          state: lead.state,
          niche: lead.niche,
          segment: lead.segment,
          websiteUrl: typeof args.website_url === 'string' && args.website_url.trim()
            ? args.website_url.trim()
            : lead.current_website,
          instagramUrl: typeof args.instagram_url === 'string' && args.instagram_url.trim()
            ? args.instagram_url.trim()
            : lead.instagram,
        });
        lead.brand_profile = brand;
        if (!lead.current_website && brand.website_url) {
          lead.current_website = brand.website_url;
          lead.website_status = 'confirmado_ativo';
        }
        if (!lead.instagram && brand.instagram_url) {
          lead.instagram = brand.instagram_url;
        }
        const scored = computeOpportunityScore(lead);
        lead.opportunity_score = scored.score;
        lead.score_explanation = scored.explanation;
        lead.updated_at = now;
        lead.history.unshift({
          at: now,
          event: `Presença digital pesquisada anonimamente (${brand.product_photos.length} foto(s), IG: ${brand.instagram_handle ? `@${brand.instagram_handle}` : 'não detectado'}, estilo sugerido: ${brand.style_suggestion})`,
          actor: ctx.actor,
        });
        persistDb();
        logActivity('leads', lead.id, 'pesquisa_digital', `Pesquisa digital anônima concluída para ${lead.company_name}`, ctx.actor);
        return {
          ok: true,
          result: {
            lead_id: lead.id,
            has_website: brand.has_website,
            website_url: brand.website_url,
            has_instagram: brand.has_instagram,
            instagram_handle: brand.instagram_handle,
            instagram_url: brand.instagram_url,
            bio: brand.bio,
            tagline: brand.tagline,
            photos_count: brand.product_photos.length,
            banner_urls_count: brand.banner_urls.length,
            palette_colors: brand.palette_colors,
            style_suggestion: brand.style_suggestion,
            detected_offerings: brand.detected_offerings.slice(0, 6),
            extraction_notes: brand.extraction_notes,
          },
          summary: `${lead.company_name}: ${brand.product_photos.length} foto(s), IG ${brand.has_instagram ? `@${brand.instagram_handle}` : 'ausente'}`,
        };
      }

      case 'create_demonstration': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        const forceNew = args.force_new === true;
        if (!forceNew) {
          const existing = db.demonstrations.find((d) => d.lead_id === lead.id && d.status !== 'expirada');
          if (existing) {
            return {
              ok: true,
              result: {
                demo_id: existing.id,
                slug: existing.slug,
                public_url: existing.public_url,
                reused: true,
                note: 'Já existe demonstração ativa para este lead. Use update_demonstration para personalizá-la ou create_demonstration com force_new=true.',
              },
              summary: `Demo existente reutilizada: ${existing.slug}`,
            };
          }
        }
        const requestedTplId = String(args.template_id || '').trim();
        const tpl =
          (requestedTplId ? db.templates.find((t) => t.id === requestedTplId) : undefined) ||
          db.templates.find((t) => t.niche.toLowerCase() === lead.niche.toLowerCase()) ||
          db.templates.find((t) => t.segment === lead.segment) ||
          db.templates[0];
        if (!tpl) {
          return { ok: false, result: { error: 'Nenhum template disponível.' }, summary: 'Sem template' };
        }

        const validPresets = new Set<DemoStylePreset>([
          'editorial_luxury',
          'modern_catalog',
          'gastronomy_dark',
          'clean_boutique',
          'tech_services',
        ]);
        const requestedPreset =
          typeof args.style_preset === 'string' && validPresets.has(args.style_preset as DemoStylePreset)
            ? (args.style_preset as DemoStylePreset)
            : undefined;

        const rawItems = Array.isArray(args.items) ? args.items : null;
        const shouldAutoBuild =
          args.auto_build_catalog === true ||
          (!rawItems && Boolean(lead.brand_profile)) ||
          (!lead.brand_profile && args.auto_build_catalog !== false && (!rawItems || rawItems.length === 0));

        let brandProfile = lead.brand_profile || null;
        if (!brandProfile && shouldAutoBuild) {
          try {
            brandProfile = await discoverBusinessDigitalPresence({
              companyName: lead.company_name,
              city: lead.city,
              state: lead.state,
              niche: lead.niche,
              segment: lead.segment,
              websiteUrl: lead.current_website,
              instagramUrl: lead.instagram,
            });
            lead.brand_profile = brandProfile;
            if (!lead.instagram && brandProfile.instagram_url) lead.instagram = brandProfile.instagram_url;
            if (!lead.current_website && brandProfile.website_url) {
              lead.current_website = brandProfile.website_url;
              lead.website_status = 'confirmado_ativo';
            }
          } catch {
            brandProfile = null;
          }
        }

        const aiCatalog =
          brandProfile && shouldAutoBuild
            ? await generateAiCatalogContent({
                lead,
                brandProfile,
                stylePresetOverride: requestedPreset,
                fallbackCoverUrl: tpl.cover_image_url,
              })
            : null;

        const baseSlug = createSlug(lead.company_name) || 'empresa';
        const slug = db.demonstrations.some((d) => d.slug === baseSlug)
          ? `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`
          : baseSlug;
        const publicUrl = buildDemoPublicUrl(
          db.system_settings.default_demo_domain,
          slug,
          process.env.APP_URL || '',
        );
        const validDaysRaw = Number(args.valid_days);
        const validDays =
          Number.isFinite(validDaysRaw) && validDaysRaw >= 1 && validDaysRaw <= 90
            ? Math.round(validDaysRaw)
            : 14;

        const toSafeRenderImg = (u: unknown): string | undefined => {
          if (typeof u !== 'string' || !u.trim()) return undefined;
          const clean = sanitizePublicImageUrl(u.trim());
          if (!clean) return undefined;
          return clean.startsWith('http') ? signMediaProxyUrl(clean) : clean;
        };

        const parsedManualItems =
          rawItems && rawItems.length > 0
            ? rawItems
                .slice(0, 20)
                .map((it) => {
                  const row = it as Record<string, unknown>;
                  return {
                    name: String(row.name || '').trim().slice(0, 120),
                    description: String(row.description || '').trim().slice(0, 260),
                    priceLabel: String(row.priceLabel || 'A confirmar').trim().slice(0, 60),
                    category: row.category ? String(row.category).trim().slice(0, 40) : undefined,
                    badge: row.badge ? String(row.badge).trim().slice(0, 28) : undefined,
                    imageUrl: toSafeRenderImg(row.imageUrl),
                  };
                })
                .filter((it) => it.name.length > 0)
            : null;

        const items =
          parsedManualItems && parsedManualItems.length > 0
            ? parsedManualItems
            : aiCatalog && aiCatalog.items.length > 0
              ? aiCatalog.items
              : tpl.offerings;

        const accentColor =
          typeof args.accent_color === 'string' && /^#[0-9a-f]{3,8}$/i.test(args.accent_color.trim())
            ? args.accent_color.trim()
            : aiCatalog?.accent_color || tpl.accent_color;

        const coverImage =
          toSafeRenderImg(args.cover_image_url) ||
          aiCatalog?.cover_image_url ||
          tpl.cover_image_url;

        const finalPreset: DemoStylePreset =
          requestedPreset || aiCatalog?.style_preset || brandProfile?.style_suggestion || 'modern_catalog';

        const demo = {
          id: `demo-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: lead.id,
          lead_name: lead.company_name,
          template_id: tpl.id,
          template_name: tpl.name,
          niche: lead.niche,
          segment: lead.segment,
          style_preset: finalPreset,
          slug,
          public_url: publicUrl,
          title:
            String(args.title || '').trim().slice(0, 140) ||
            aiCatalog?.title ||
            `Catálogo Digital — ${lead.company_name}`,
          status: 'publicada' as const,
          noindex: true,
          unofficial_notice: true,
          accent_color: accentColor,
          cover_image_url: coverImage,
          instagram_url: brandProfile?.instagram_url || lead.instagram || '',
          source_website: brandProfile?.website_url || lead.current_website || '',
          brand_assets: brandProfile
            ? {
                logo_url: brandProfile.logo_url
                  ? toSafeRenderImg(brandProfile.logo_url)
                  : undefined,
                banner_urls: (aiCatalog?.banner_urls || brandProfile.banner_urls)
                  .map((b) => toSafeRenderImg(b) || b)
                  .filter(Boolean),
                palette: aiCatalog?.palette || brandProfile.palette_colors,
              }
            : undefined,
          content: {
            headline:
              String(args.headline || '').trim().slice(0, 180) ||
              aiCatalog?.headline ||
              `${lead.company_name} — ${tpl.headline}`,
            subheadline:
              String(args.subheadline || '').trim().slice(0, 280) ||
              aiCatalog?.subheadline ||
              tpl.subheadline,
            tagline:
              String(args.tagline || '').trim().slice(0, 120) ||
              aiCatalog?.tagline ||
              brandProfile?.tagline ||
              '',
            instagram_handle: brandProfile?.instagram_handle || '',
            about:
              String(args.about || '').trim().slice(0, 600) ||
              aiCatalog?.about ||
              `Prévia ilustrativa preparada para ${lead.company_name} em ${lead.city}/${lead.state}.`,
            hours:
              String(args.hours || '').trim().slice(0, 160) ||
              aiCatalog?.hours ||
              brandProfile?.opening_hours ||
              'Horário comercial a confirmar com o estabelecimento',
            address: String(args.address || '').trim().slice(0, 200) || lead.address || `${lead.city}/${lead.state}`,
            whatsapp: String(args.whatsapp || '').trim().slice(0, 40) || lead.whatsapp || lead.phone || '',
            cta_label:
              String(args.cta_label || '').trim().slice(0, 60) ||
              aiCatalog?.cta_label ||
              (lead.segment === 'food' ? 'Ver cardápio e pedir' : 'Solicitar atendimento'),
            catalog_categories:
              aiCatalog?.catalog_categories ||
              Array.from(new Set(items.map((i) => i.category || 'Destaques').filter(Boolean))),
            items: items.length > 0 ? items : tpl.offerings,
          },
          client_feedback: '',
          expires_at: new Date(Date.now() + validDays * 86_400_000).toISOString(),
          approved_at: null,
          created_at: now,
          updated_at: now,
        };
        db.demonstrations.unshift(demo);
        lead.status = 'demo_criada';
        lead.updated_at = now;
        lead.history.unshift({
          at: now,
          event: `Catálogo digital criado autonomamente pela IA (${finalPreset} · ${demo.public_url})`,
          actor: ctx.actor,
        });
        persistDb();
        logActivity('demos', demo.id, 'criacao_ia', `Catálogo digital criado autonomamente pela IA para ${lead.company_name}`, ctx.actor);
        return {
          ok: true,
          result: {
            demo_id: demo.id,
            slug: demo.slug,
            public_url: demo.public_url,
            style_preset: finalPreset,
            photos_used: demo.content.items.filter((i) => Boolean(i.imageUrl)).length,
            reused: false,
          },
          summary: `Catálogo criado (${finalPreset}): ${demo.slug}`,
        };
      }

      case 'update_demonstration': {
        const demoId = String(args.demo_id || '').trim();
        const leadId = String(args.lead_id || '').trim();
        const demo = demoId
          ? db.demonstrations.find((d) => d.id === demoId)
          : leadId
            ? db.demonstrations.find((d) => d.lead_id === leadId && d.status !== 'expirada') ||
              db.demonstrations.find((d) => d.lead_id === leadId)
            : undefined;
        if (!demo) {
          return {
            ok: false,
            result: { error: 'Demonstração não encontrada. Use create_demonstration para criar uma nova.' },
            summary: 'Demo inexistente',
          };
        }
        const allowedStatuses = new Set(['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada']);
        const allowedPresets = new Set<DemoStylePreset>([
          'editorial_luxury',
          'modern_catalog',
          'gastronomy_dark',
          'clean_boutique',
          'tech_services',
        ]);
        if (typeof args.style_preset === 'string' && allowedPresets.has(args.style_preset as DemoStylePreset)) {
          demo.style_preset = args.style_preset as DemoStylePreset;
        }
        if (typeof args.status === 'string' && allowedStatuses.has(args.status)) {
          demo.status = args.status as typeof demo.status;
          if (args.status === 'aprovada') demo.approved_at = now;
        }
        if (typeof args.title === 'string' && args.title.trim()) demo.title = args.title.trim().slice(0, 140);
        if (typeof args.headline === 'string' && args.headline.trim()) demo.content.headline = args.headline.trim().slice(0, 180);
        if (typeof args.subheadline === 'string' && args.subheadline.trim()) demo.content.subheadline = args.subheadline.trim().slice(0, 280);
        if (typeof args.about === 'string' && args.about.trim()) demo.content.about = args.about.trim().slice(0, 600);
        if (typeof args.hours === 'string' && args.hours.trim()) demo.content.hours = args.hours.trim().slice(0, 160);
        if (typeof args.address === 'string' && args.address.trim()) demo.content.address = args.address.trim().slice(0, 200);
        if (typeof args.whatsapp === 'string' && args.whatsapp.trim()) demo.content.whatsapp = args.whatsapp.trim().slice(0, 40);
        if (typeof args.cta_label === 'string' && args.cta_label.trim()) demo.content.cta_label = args.cta_label.trim().slice(0, 60);
        if (typeof args.accent_color === 'string' && /^#[0-9a-f]{3,8}$/i.test(args.accent_color.trim())) {
          demo.accent_color = args.accent_color.trim();
        }
        if (typeof args.client_feedback === 'string') {
          demo.client_feedback = args.client_feedback.trim().slice(0, 1000);
        }
        if (Array.isArray(args.items) && args.items.length > 0) {
          const parsedItems = args.items
            .slice(0, 20)
            .map((it) => {
              const row = it as Record<string, unknown>;
              const cleanImg =
                typeof row.imageUrl === 'string' && row.imageUrl.trim()
                  ? sanitizePublicImageUrl(row.imageUrl.trim())
                  : '';
              return {
                name: String(row.name || '').trim().slice(0, 120),
                description: String(row.description || '').trim().slice(0, 260),
                priceLabel: String(row.priceLabel || 'A confirmar').trim().slice(0, 60),
                category: row.category ? String(row.category).trim().slice(0, 40) : undefined,
                badge: row.badge ? String(row.badge).trim().slice(0, 28) : undefined,
                imageUrl: cleanImg ? (cleanImg.startsWith('http') ? signMediaProxyUrl(cleanImg) : cleanImg) : undefined,
              };
            })
            .filter((it) => it.name.length > 0);
          if (parsedItems.length > 0) {
            demo.content.items = parsedItems;
            demo.content.catalog_categories = Array.from(
              new Set(parsedItems.map((i) => i.category || 'Destaques').filter(Boolean)),
            );
          }
        }
        demo.updated_at = now;
        const lead = db.leads.find((l) => l.id === demo.lead_id);
        if (lead) {
          lead.updated_at = now;
          lead.history.unshift({
            at: now,
            event: `Demonstração atualizada autonomamente pela IA (${demo.public_url})`,
            actor: ctx.actor,
          });
        }
        persistDb();
        logActivity('demos', demo.id, 'edicao_ia', `Demonstração ${demo.slug} atualizada pelo agente Gemini`, ctx.actor);
        return {
          ok: true,
          result: { demo_id: demo.id, slug: demo.slug, public_url: demo.public_url, status: demo.status },
          summary: `Demo atualizada: ${demo.slug}`,
        };
      }

      case 'get_demonstration_url': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        const demo = db.demonstrations.find(
          (d) => d.lead_id === lead.id && (d.status === 'publicada' || d.status === 'aprovada'),
        );
        if (!demo) {
          return {
            ok: true,
            result: {
              available: false,
              message:
                'Nenhuma demonstração publicada para este lead ainda. Você tem autonomia total para criar e salvar uma agora usando create_demonstration.',
            },
            summary: 'Sem demo publicada',
          };
        }
        return {
          ok: true,
          result: { available: true, demo_id: demo.id, public_url: demo.public_url, title: demo.title, status: demo.status },
          summary: `Link real: ${demo.public_url}`,
        };
      }

      case 'get_product_pricing': {
        const agent = db.ai_agent;
        return {
          ok: true,
          result: {
            currency: 'BRL',
            implantacao_unica: agent.initial_price,
            hospedagem_mensal: agent.hosting_price,
            dominio_anual: agent.domain_price,
            manutencao_opcional_mensal: agent.maintenance_price,
            max_discount_pct: agent.max_discount_pct,
            observacao: 'Valores lidos diretamente do cadastro comercial do sistema.',
          },
          summary: `Preços lidos (implantação R$ ${agent.initial_price.toFixed(2)})`,
        };
      }

      case 'create_proposal': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        const agent = db.ai_agent;
        const setup_fee = agent.initial_price;
        const hosting_fee = args.include_hosting ? agent.hosting_price : 0;
        const domain_fee = args.include_domain ? agent.domain_price : 0;
        const maintenance_fee = args.include_maintenance ? agent.maintenance_price : 0;
        const total_initial = Number((setup_fee + hosting_fee + domain_fee + maintenance_fee).toFixed(2));
        const demo = db.demonstrations.find((d) => d.lead_id === lead.id);
        const proposal = {
          id: `prop-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: lead.id,
          lead_name: lead.company_name,
          demonstration_id: demo?.id || null,
          title: `Proposta Comercial — ${lead.company_name}`,
          setup_fee,
          hosting_fee,
          domain_fee,
          maintenance_fee,
          total_initial,
          status: 'rascunho' as const,
          valid_until: new Date(Date.now() + 10 * 86_400_000).toISOString(),
          created_at: now,
        };
        db.proposals.unshift(proposal);
        persistDb();
        logActivity('proposals', proposal.id, 'criacao_ia', `Proposta (rascunho) criada pelo Gemini para ${lead.company_name} (R$ ${total_initial.toFixed(2)})`, ctx.actor);
        return {
          ok: true,
          result: { proposal_id: proposal.id, total_initial, setup_fee, hosting_fee, domain_fee, maintenance_fee, status: proposal.status },
          summary: `Proposta R$ ${total_initial.toFixed(2)} criada`,
        };
      }

      case 'get_payment_options': {
        const pix = getPixSettings();
        const mp = getMercadoPagoPublicStatus();
        const amount = typeof args.amount === 'number' && Number.isFinite(args.amount) ? args.amount : undefined;
        const orderNumber = typeof args.order_number === 'string' ? args.order_number.trim() : undefined;
        const clientName = typeof args.client_name === 'string' ? args.client_name.trim() : undefined;
        return {
          ok: true,
          result: {
            pix,
            pix_customer_message: formatPixCustomerMessage(pix, { amount, orderNumber, clientName }),
            mercadopago: {
              api_configured: mp.api_configured,
              oauth_configured: mp.oauth_configured,
              sandbox: mp.sandbox,
              mcp_url: mp.mcp_url,
            },
          },
          summary: pix.configured ? `Pix configurado (${pix.pix_key_type || 'pix'})` : 'Pix não configurado',
        };
      }

      case 'create_mercadopago_checkout': {
        const leadId = typeof args.lead_id === 'string' ? args.lead_id.trim() : '';
        if (leadId) {
          const lead = getScopedLead(leadId, ctx.companyId);
          if (!lead) {
            return { ok: false, result: { error: 'Lead não encontrado nesta empresa.' }, summary: 'Lead inexistente' };
          }
        }
        const mpRes = await createMercadoPagoCheckout({
          orderIdOrNumber: typeof args.order_id === 'string' ? args.order_id : undefined,
          proposalId: typeof args.proposal_id === 'string' ? args.proposal_id : undefined,
          leadId: leadId || undefined,
          title: typeof args.title === 'string' ? args.title : undefined,
          amount: typeof args.amount === 'number' ? args.amount : undefined,
          payerEmail: typeof args.payer_email === 'string' ? args.payer_email : undefined,
          appOrigin: process.env.APP_URL || '',
          actor: ctx.actor,
        });
        const pix = getPixSettings();
        return {
          ok: true,
          result: {
            order_id: mpRes.order.id,
            order_number: mpRes.order.order_number,
            amount: mpRes.order.amount,
            checkout_url: mpRes.checkout_url,
            preference_id: mpRes.preference_id,
            sandbox: mpRes.sandbox,
            pix_customer_message: pix.configured
              ? formatPixCustomerMessage(pix, {
                  amount: mpRes.order.amount,
                  orderNumber: mpRes.order.order_number,
                  clientName: mpRes.order.lead_name,
                  checkoutUrl: mpRes.checkout_url,
                })
              : null,
          },
          summary: `Checkout MP ${mpRes.order.order_number}: ${mpRes.checkout_url}`,
        };
      }

      case 'get_whatsapp_connection_status': {
        const bridges = listBridges(ctx.companyId);
        const targetId = String(args.bridge_id || '').trim();
        const filtered = targetId ? bridges.filter((b) => b.bridge_id === targetId) : bridges;
        return {
          ok: true,
          result: {
            bridges: filtered.map((b) => ({
              bridge_id: b.bridge_id,
              name: b.name,
              status: b.status,
              whatsapp_status: b.whatsapp_status,
              phone_number: b.phone_number,
              last_seen_at: b.last_seen_at,
              last_inbound_at: b.last_inbound_at,
              last_outbound_at: b.last_outbound_at,
            })),
          },
          summary: `${filtered.filter((b) => b.status === 'online').length}/${filtered.length} Bridge(s) online`,
        };
      }

      case 'list_whatsapp_conversations': {
        const search = String(args.search || '').trim().toLowerCase();
        const limit = Math.min(30, Math.max(1, Number(args.limit) || 10));
        const list = db.conversations
          .filter((c) => (c.company_id || DEFAULT_COMPANY_ID) === ctx.companyId)
          .filter((c) =>
            !search
              ? true
              : c.lead_name.toLowerCase().includes(search) || c.whatsapp.includes(search),
          )
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .slice(0, limit)
          .map((c) => ({
            id: c.id,
            lead_id: c.lead_id,
            lead_name: c.lead_name,
            whatsapp: c.whatsapp,
            status: c.status,
            consent_status: c.consent_status,
            sales_stage: c.sales_stage,
            unread_count: c.unread_count,
            last_message_preview: c.last_message_preview,
            last_message_at: c.last_message_at,
          }));
        return {
          ok: true,
          result: { count: list.length, conversations: list },
          summary: `${list.length} conversa(s) localizada(s)`,
        };
      }

      case 'find_whatsapp_contacts': {
        const q = String(args.query || '').trim();
        const contacts = listUnifiedWhatsAppContacts(ctx.companyId, q).slice(0, 15);
        return {
          ok: true,
          result: { count: contacts.length, contacts },
          summary: `${contacts.length} contato(s) encontrado(s)`,
        };
      }

      case 'get_whatsapp_conversation': {
        const conv = getScopedConversation(String(args.conversation_id || ''), ctx.companyId);
        if (!conv) return { ok: false, result: { error: 'Conversa não encontrada.' }, summary: 'Conversa inexistente' };
        const msgs = db.messages
          .filter((m) => m.conversation_id === conv.id)
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
          .slice(-15)
          .map((m) => ({
            id: m.id,
            direction: m.direction,
            sender: m.sender_type,
            delivery_status: m.delivery_status,
            body: m.body,
            at: m.created_at,
          }));
        return {
          ok: true,
          result: { conversation_id: conv.id, status: conv.status, sales_stage: conv.sales_stage, consent_status: conv.consent_status, messages: msgs },
          summary: `${msgs.length} mensagens lidas`,
        };
      }

      case 'send_whatsapp_message': {
        const conv = getScopedConversation(String(args.conversation_id || ''), ctx.companyId);
        const text = String(args.text || '').trim().slice(0, 1500);
        if (!conv || !text) {
          return { ok: false, result: { error: 'Conversa ou texto inválido.' }, summary: 'Parâmetros inválidos' };
        }
        if (conv.status === 'opt_out' || conv.consent_status === 'revogado') {
          return { ok: false, result: { error: 'Contato em opt-out/consentimento revogado.' }, summary: 'Bloqueado (opt-out)' };
        }
        if (!ctx.sendWhatsApp) {
          return { ok: false, result: { error: 'Envio direto indisponível neste contexto.' }, summary: 'Envio indisponível' };
        }
        const sendRes = await ctx.sendWhatsApp(conv.id, text, 'ai_agent');
        if (sendRes.ok) {
          logActivity('conversations', conv.id, 'ai_whatsapp_send', `Mensagem enviada pela IA para ${conv.lead_name}`, ctx.actor);
        }
        return {
          ok: sendRes.ok,
          result: { sent: sendRes.ok, delivery_status: sendRes.delivery_status, error: sendRes.error || null },
          summary: sendRes.ok ? 'Mensagem enviada via WhatsApp/Bridge' : `Falha/bloqueio: ${sendRes.error}`,
        };
      }

      case 'send_whatsapp_to_target': {
        const text = String(args.text || '').trim().slice(0, 1500);
        if (!text) {
          return { ok: false, result: { error: 'Texto obrigatório.' }, summary: 'Texto vazio' };
        }
        const res = await sendMessageViaBridge({
          companyId: ctx.companyId,
          conversationId: typeof args.conversation_id === 'string' ? args.conversation_id : undefined,
          contactId: typeof args.contact_id === 'string' ? args.contact_id : undefined,
          leadId: typeof args.lead_id === 'string' ? args.lead_id : undefined,
          toPhone: typeof args.phone === 'string' ? args.phone : undefined,
          text,
          senderType: 'ai_agent',
          actor: ctx.actor,
        });
        if (res.ok && res.conversation) {
          logActivity('conversations', res.conversation.id, 'ai_whatsapp_send', `Atendimento IA enviado para ${res.conversation.lead_name}`, ctx.actor);
        }
        return {
          ok: res.ok,
          result: {
            sent: res.ok,
            conversation_id: res.conversation?.id || null,
            message_id: res.message?.id || null,
            command_id: res.command?.command_id || null,
            delivery_status: res.delivery_status,
            error: res.error || null,
          },
          summary: res.ok ? 'Mensagem enviada pelo Bridge' : `Bloqueio/falha: ${res.error}`,
        };
      }

      case 'schedule_follow_up': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        const hours = Math.min(168, Math.max(1, Number(args.hours_from_now) || 24));
        const validTypes = [
          'lembrete_retorno',
          'continuacao_negociacao',
          'reenvio_proposta',
          'confirmacao_interesse',
          'encerramento',
        ] as const;
        const rawType = String(args.follow_up_type || 'lembrete_retorno');
        const followUpType = (validTypes as readonly string[]).includes(rawType)
          ? (rawType as (typeof validTypes)[number])
          : 'lembrete_retorno';

        const blocked = lead.consent_status !== 'autorizado';
        if (!db.sales_follow_ups) db.sales_follow_ups = [];
        const fu = {
          id: `fu-${crypto.randomUUID().slice(0, 8)}`,
          company_id: ctx.companyId,
          lead_id: lead.id,
          lead_name: lead.company_name,
          conversation_id: typeof args.conversation_id === 'string' ? args.conversation_id : null,
          follow_up_type: followUpType,
          scheduled_for: new Date(Date.now() + hours * 3_600_000).toISOString(),
          message_hint: String(args.message_hint || '').slice(0, 300),
          status: blocked ? ('bloqueado_conformidade' as const) : ('agendado' as const),
          block_reason: blocked ? 'Lead sem consentimento autorizado para envio proativo.' : null,
          created_by: ctx.actor,
          created_at: now,
          executed_at: null,
        };
        db.sales_follow_ups.unshift(fu);
        persistDb();
        return {
          ok: true,
          result: { follow_up_id: fu.id, status: fu.status, scheduled_for: fu.scheduled_for, block_reason: fu.block_reason },
          summary: `Follow-up ${fu.status} para ${lead.company_name}`,
        };
      }

      case 'register_customer_response': {
        const lead = getScopedLead(String(args.lead_id || ''), ctx.companyId);
        if (!lead) return { ok: false, result: { error: 'Lead não encontrado.' }, summary: 'Lead inexistente' };
        const summary = String(args.summary || '').trim().slice(0, 400);
        lead.history.unshift({ at: now, event: `Resposta do cliente: ${summary}`, actor: ctx.actor });
        lead.updated_at = now;
        persistDb();
        return { ok: true, result: { recorded: true }, summary: `Resposta registrada em ${lead.company_name}` };
      }

      case 'update_sales_stage': {
        const conv = getScopedConversation(String(args.conversation_id || ''), ctx.companyId);
        if (!conv) return { ok: false, result: { error: 'Conversa não encontrada.' }, summary: 'Conversa inexistente' };
        const stage = String(args.sales_stage || '').trim();
        const allowed = (ALLOWED_SALES_STAGES as readonly string[]).includes(stage);
        if (!allowed) {
          return { ok: false, result: { error: `Estágio inválido. Use: ${ALLOWED_SALES_STAGES.join(', ')}` }, summary: 'Estágio inválido' };
        }
        conv.sales_stage = stage;
        conv.updated_at = now;
        if (stage === 'Atendimento humano') {
          conv.status = 'humano';
          conv.agent_enabled = false;
        }
        persistDb();
        return { ok: true, result: { conversation_id: conv.id, sales_stage: conv.sales_stage }, summary: `Estágio -> ${stage}` };
      }

      case 'request_human_handoff': {
        const conv = getScopedConversation(String(args.conversation_id || ''), ctx.companyId);
        if (!conv) return { ok: false, result: { error: 'Conversa não encontrada.' }, summary: 'Conversa inexistente' };
        if (!db.human_handoffs) db.human_handoffs = [];
        const handoff = {
          id: `hoff-${crypto.randomUUID().slice(0, 8)}`,
          company_id: ctx.companyId,
          conversation_id: conv.id,
          lead_id: conv.lead_id,
          lead_name: conv.lead_name,
          reason: String(args.reason || 'Solicitação do agente Gemini').slice(0, 300),
          priority: (['baixa', 'media', 'alta', 'urgente'].includes(String(args.priority))
            ? String(args.priority)
            : 'media') as 'baixa' | 'media' | 'alta' | 'urgente',
          status: 'aberto' as const,
          assigned_to: null,
          created_at: now,
          resolved_at: null,
        };
        db.human_handoffs.unshift(handoff);
        conv.status = 'humano';
        conv.agent_enabled = false;
        conv.sales_stage = 'Atendimento humano';
        conv.updated_at = now;
        persistDb();
        logActivity('handoff', handoff.id, 'solicitado', `Atendimento humano solicitado para ${conv.lead_name}: ${handoff.reason}`, ctx.actor);
        return { ok: true, result: { handoff_id: handoff.id, status: handoff.status }, summary: `Handoff aberto (${handoff.priority})` };
      }

      case 'generate_daily_report': {
        const activeLeads = db.leads.filter((l) => !l.deleted_at && (l.company_id || DEFAULT_COMPANY_ID) === ctx.companyId);
        const paidOrders = db.orders.filter((o) => o.status === 'pago');
        const revenue = paidOrders.reduce((s, o) => s + o.amount, 0);
        const report = {
          generated_at: now,
          total_leads: activeLeads.length,
          qualified_leads: activeLeads.filter((l) => l.status === 'qualificado').length,
          demos_created: db.demonstrations.length,
          conversations_total: db.conversations.length,
          proposals_total: db.proposals.length,
          paid_orders: paidOrders.length,
          revenue_brl: Number(revenue.toFixed(2)),
        };
        return { ok: true, result: report, summary: `Relatório gerado (${activeLeads.length} leads, R$ ${revenue.toFixed(2)})` };
      }

      default:
        return { ok: false, result: { error: `Ferramenta não autorizada: ${name}` }, summary: `Bloqueada: ${name}` };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, result: { error: msg }, summary: `Erro em ${name}: ${msg.slice(0, 80)}` };
  }
}

export interface GeminiRunRequest {
  companyId: string;
  workerName: string;
  taskType: string;
  prompt: string;
  systemInstruction?: string;
  leadId?: string | null;
  conversationId?: string | null;
  model?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  enableTools?: boolean;
  maxToolTurns?: number;
  actor?: string;
  sendWhatsApp?: ToolContext['sendWhatsApp'];
}

export interface GeminiRunResult {
  text: string;
  model: string;
  toolsCalled: ToolCallRecord[];
  promptChars: number;
  outputChars: number;
  estimatedCostBrl: number;
  execution: AiAgentExecution;
}

export const GeminiService = {
  resolveModel: resolveGeminiModel,
  isConfigured: isGeminiConfigured,

  buildCommercialSystemInstruction(companyId: string): string {
    const db = loadDb();
    const agent = db.ai_agent;
    const playbookBlock = formatTemplatesForAgentPrompt(db.whatsapp_templates || [], companyId);
    const lines = [
      `Você atua no atendimento digital da equipe comercial da 3I Soluções Tecnológicas Comercial, sob responsabilidade de Jorge Silva, Analista Comercial. Não use a expressão “assistente comercial”, não afirme ser Jorge pessoalmente e não finja ser humano. Se o cliente perguntar, informe com transparência que o atendimento tem apoio de IA. Na primeira mensagem, identifique a equipe e o responsável comercial; não invente vínculo, contato anterior ou pesquisa que não ocorreu.`,
      'Idioma obrigatório: português brasileiro. Moeda: real brasileiro (R$). Fuso horário: America/Sao_Paulo. Identificação padrão: “Olá, {{nome}}, tudo bem? Aqui é da equipe comercial da 3I Soluções Tecnológicas Comercial. O responsável pelo atendimento é Jorge Silva, Analista Comercial.”',
      `Personalidade: ${agent.personality}`,
      `Catálogo e preços OFICIAIS (sempre confirme usando get_product_pricing antes de fechar valores):`,
      `- Implantação inicial do site/catálogo/cardápio: R$ ${agent.initial_price.toFixed(2)} (pagamento único)`,
      `- Hospedagem gerenciada: R$ ${agent.hosting_price.toFixed(2)}/mês`,
      `- Registro de domínio: R$ ${agent.domain_price.toFixed(2)}/ano`,
      `- Manutenção opcional: R$ ${agent.maintenance_price.toFixed(2)}/mês`,
      `- Desconto máximo autorizado: ${agent.max_discount_pct}%`,
      `Regras inegociáveis: ${agent.rules.join(' | ')}`,
      '- Nunca invente links de demonstração: consulte sempre get_demonstration_url ou crie/personalize uma demonstração real.',
      '- Pesquisa digital & Catálogos sob medida: antes de gerar uma prévia ou abordar um lead sem pesquisa digital, chame research_business_digital_presence para verificar anonimamente site e Instagram públicos e capturar fotos, banners, paleta de cores e ofertas reais. Ao chamar create_demonstration com auto_build_catalog=true, esses dados viram um catálogo digital único com estilo visual alinhado à marca para encantar e convencer o cliente.',
      '- Autonomia total em demonstrações: sempre que estiver abordando, apresentando ou vendendo para uma empresa (lead) que ainda não tenha prévia — ou quando o cliente pedir ajustes — você tem autonomia total para criar, personalizar com os dados reais da empresa e salvar a demonstração no sistema usando create_demonstration ou update_demonstration, sem precisar pedir permissão interna. Depois envie exatamente o public_url retornado.',
      '- Pagamentos reais (Pix e Mercado Pago): quando o cliente pedir dados para pagar, consulte get_payment_options para enviar exatamente a Chave Pix cadastrada (nunca invente chave Pix) e, quando o cliente quiser pagar por link/cartão/boleto ou checkout online, gere um link oficial com create_mercadopago_checkout.',
      '- Nunca confirme pagamento sem validação do sistema financeiro.',
      '- Nunca prometa descontos ou recursos não autorizados.',
      '- Respeite opt-out imediato (SAIR, PARAR, CANCELAR ou pedido explícito para não receber mensagens) encerrando sem insistir; em negativas leves ou "sem interesse agora", faça no máximo uma tentativa educada agregando valor, proponha retorno em 30 dias se fizer sentido ou agradeça de forma cordial mantendo as portas abertas.',
      '- Quando houver dúvida técnica complexa, pedido de desconto fora da regra ou solicitação de atendente humano, use request_human_handoff.',
    ];
    if (playbookBlock) {
      lines.push('', playbookBlock);
    }
    lines.push(`Escopo ativo: empresa=${companyId}.`);
    return lines.join('\n');
  },

  async run(req: GeminiRunRequest): Promise<GeminiRunResult> {
    const started = Date.now();
    const db = loadDb();
    const activeCfg = db.ai_providers.find((p) => p.provider === 'gemini');
    const model = resolveGeminiModel(req.model || activeCfg?.model);
    const systemInstruction =
      req.systemInstruction || GeminiService.buildCommercialSystemInstruction(req.companyId);

    const ai = getGeminiClient();
    if (!ai) {
      const errMsg = 'A chave GEMINI_API_KEY não está configurada no servidor. Verifique Settings > Secrets.';
      addAgentLog(req.companyId, 'erro', req.workerName, errMsg);
      persistDb();
      throw new Error(errMsg);
    }

    const toolCtx: ToolContext = {
      companyId: req.companyId,
      actor: req.actor || `Gemini (${req.workerName})`,
      sendWhatsApp: req.sendWhatsApp,
    };
    const toolsCalled: ToolCallRecord[] = [];
    const maxTurns = req.enableTools ? Math.min(4, Math.max(1, req.maxToolTurns || 3)) : 1;
    let totalPromptChars = systemInstruction.length + req.prompt.length;
    let totalOutputChars = 0;

    try {
      let currentInput: unknown = req.prompt;
      const historySteps: unknown[] = [
        { type: 'user_input', content: [{ type: 'text', text: req.prompt }] },
      ];
      let finalText = '';

      for (let turn = 0; turn < maxTurns; turn++) {
        const interaction = await ai.interactions.create({
          model,
          input: (turn === 0 ? currentInput : historySteps) as Parameters<typeof ai.interactions.create>[0]['input'],
          system_instruction: systemInstruction,
          ...(req.enableTools ? { tools: GEMINI_AGENT_TOOLS } : {}),
          ...(req.thinkingLevel && model === 'gemini-helium'
            ? { generation_config: { thinking_level: req.thinkingLevel } }
            : {}),
          store: false,
        });

        const steps = (interaction.steps || []) as Array<Record<string, unknown>>;
        const functionCalls = steps.filter((s) => s.type === 'function_call');

        if (functionCalls.length > 0 && req.enableTools && turn < maxTurns - 1) {
          historySteps.push(...steps);
          const resultSteps: Array<Record<string, unknown>> = [];
          for (const call of functionCalls) {
            const fnName = String(call.name || '');
            const fnId = String(call.id || '');
            const fnArgs = call.arguments || {};
            const execRes = await executeAgentTool(fnName, fnArgs, toolCtx);
            toolsCalled.push({
              name: fnName,
              args: (fnArgs && typeof fnArgs === 'object' ? fnArgs : {}) as Record<string, unknown>,
              ok: execRes.ok,
              summary: execRes.summary,
            });
            const serialized = JSON.stringify(execRes.result);
            totalPromptChars += serialized.length;
            resultSteps.push({
              type: 'function_result',
              call_id: fnId,
              name: fnName,
              result: serialized,
            });
          }
          historySteps.push(...resultSteps);
          continue;
        }

        finalText = interaction.output_text?.trim() || '';
        totalOutputChars += finalText.length;
        break;
      }

      if (!finalText && toolsCalled.length > 0) {
        finalText = `Ferramentas executadas com sucesso: ${toolsCalled.map((t) => `${t.name} (${t.summary})`).join('; ')}.`;
      }
      if (!finalText) {
        throw new Error('O Gemini não retornou conteúdo para esta solicitação.');
      }

      const estimatedCostBrl = estimateCostBrl(totalPromptChars, totalOutputChars);
      const execution: AiAgentExecution = {
        id: `exec-${crypto.randomUUID().slice(0, 8)}`,
        company_id: req.companyId,
        worker_name: req.workerName,
        task_type: req.taskType,
        model,
        lead_id: req.leadId || null,
        conversation_id: req.conversationId || null,
        tools_called: toolsCalled,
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
        provider: 'gemini',
        model,
        task_type: req.taskType,
        lead_id: req.leadId || null,
        prompt_chars: totalPromptChars,
        output_chars: totalOutputChars,
        estimated_cost_brl: estimatedCostBrl,
        status: 'sucesso',
        created_at: execution.created_at,
      });

      addAgentLog(
        req.companyId,
        'info',
        req.workerName,
        `Execução "${req.taskType}" concluída via ${model} (${toolsCalled.length} ferramentas).`,
      );
      persistDb();

      return {
        text: finalText,
        model,
        toolsCalled,
        promptChars: totalPromptChars,
        outputChars: totalOutputChars,
        estimatedCostBrl,
        execution,
      };
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      let friendly = rawMsg;
      if (rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('403')) {
        friendly = 'A chave GEMINI_API_KEY parece inválida ou sem permissão. Verifique Settings > Secrets.';
      } else if (rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.includes('429')) {
        friendly = 'Limite de cota atingido na API Gemini. Verifique seu plano em Settings > Secrets.';
      }
      const execution: AiAgentExecution = {
        id: `exec-${crypto.randomUUID().slice(0, 8)}`,
        company_id: req.companyId,
        worker_name: req.workerName,
        task_type: req.taskType,
        model,
        lead_id: req.leadId || null,
        conversation_id: req.conversationId || null,
        tools_called: toolsCalled,
        prompt_tokens_est: estimateTokens(totalPromptChars),
        output_tokens_est: 0,
        estimated_cost_brl: 0,
        status: 'erro',
        error_message: friendly.slice(0, 300),
        duration_ms: Date.now() - started,
        created_at: new Date().toISOString(),
      };
      if (!db.ai_agent_executions) db.ai_agent_executions = [];
      db.ai_agent_executions.unshift(execution);
      db.ai_usage_logs.unshift({
        id: `ailog-${crypto.randomUUID().slice(0, 8)}`,
        provider: 'gemini',
        model,
        task_type: req.taskType,
        lead_id: req.leadId || null,
        prompt_chars: totalPromptChars,
        output_chars: 0,
        estimated_cost_brl: 0,
        status: 'erro',
        error_message: friendly.slice(0, 260),
        created_at: execution.created_at,
      });
      addAgentLog(req.companyId, 'erro', req.workerName, friendly.slice(0, 260));
      persistDb();
      throw new Error(friendly);
    }
  },
};
