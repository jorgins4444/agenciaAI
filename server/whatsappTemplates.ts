import crypto from 'node:crypto';
import type { WhatsAppTemplate, WhatsAppTemplateStage } from '../src/types/domain.ts';

export interface WhatsAppTemplateStageMeta {
  id: WhatsAppTemplateStage;
  order: number;
  label: string;
  shortLabel: string;
  description: string;
}

export const WHATSAPP_TEMPLATE_STAGES: WhatsAppTemplateStageMeta[] = [
  {
    id: 'identificacao',
    order: 1,
    label: '1. Identificação e primeiro contato',
    shortLabel: '1. Identificação',
    description: 'Apresentação do agente, empresa e motivo do contato com opção de saída.',
  },
  {
    id: 'qualificacao',
    order: 2,
    label: '2. Qualificação e descoberta',
    shortLabel: '2. Qualificação',
    description: 'Perguntas curtas para entender se o cliente precisa de site, cardápio ou presença digital.',
  },
  {
    id: 'apresentacao',
    order: 3,
    label: '3. Apresentação e demonstração',
    shortLabel: '3. Demonstração',
    description: 'Envio da prévia personalizada e destaque dos principais benefícios.',
  },
  {
    id: 'proposta',
    order: 4,
    label: '4. Proposta e valores',
    shortLabel: '4. Proposta',
    description: 'Apresentação objetiva do investimento oficial e do que está incluso.',
  },
  {
    id: 'objecoes',
    order: 5,
    label: '5. Quebra de objeções',
    shortLabel: '5. Objeções',
    description: 'Respostas padrão para preço, prazo, confiança ou “vou pensar”.',
  },
  {
    id: 'followup',
    order: 6,
    label: '6. Follow-up / retorno',
    shortLabel: '6. Follow-up',
    description: 'Retomada respeitosa de conversas que ficaram sem resposta.',
  },
  {
    id: 'fechamento',
    order: 7,
    label: '7. Fechamento do negócio',
    shortLabel: '7. Fechamento',
    description: 'Confirmação de contratação, dados finais e próximo passo de ativação.',
  },
  {
    id: 'pos_venda',
    order: 8,
    label: '8. Pós-venda e boas-vindas',
    shortLabel: '8. Pós-venda',
    description: 'Boas-vindas após confirmação de pagamento e início da entrega.',
  },
];

const STAGE_ORDER_MAP = new Map<WhatsAppTemplateStage, number>(
  WHATSAPP_TEMPLATE_STAGES.map((s) => [s.id, s.order]),
);

const STAGE_LABEL_MAP = new Map<WhatsAppTemplateStage, string>(
  WHATSAPP_TEMPLATE_STAGES.map((s) => [s.id, s.label]),
);

export const WHATSAPP_TEMPLATE_STAGE_IDS = WHATSAPP_TEMPLATE_STAGES.map((s) => s.id) as [
  WhatsAppTemplateStage,
  ...WhatsAppTemplateStage[],
];

export const WHATSAPP_TEMPLATE_VARIABLES = [
  { key: '{{nome}}', hint: 'Nome do contato' },
  { key: '{{empresa}}', hint: 'Nome da empresa' },
  { key: '{{cidade}}', hint: 'Cidade/UF' },
  { key: '{{nicho}}', hint: 'Segmento/nicho' },
  { key: '{{agente}}', hint: 'Nome do agente' },
  { key: '{{agencia}}', hint: 'Nome da agência' },
  { key: '{{link_demo}}', hint: 'Link da demonstração' },
  { key: '{{valor_inicial}}', hint: 'Valor de implantação' },
  { key: '{{valor_mensal}}', hint: 'Valor mensal (hospedagem)' },
];

export function extractTemplateVariables(bodyText: string): string[] {
  const found = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(bodyText)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

export function slugifyTemplateName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}

export function inferTemplateStage(tpl: Pick<WhatsAppTemplate, 'name' | 'label' | 'stage' | 'category'>): WhatsAppTemplateStage {
  if (tpl.stage && STAGE_ORDER_MAP.has(tpl.stage)) return tpl.stage;
  const text = `${tpl.name || ''} ${tpl.label || ''}`.toLowerCase();
  if (/(identific|primeiro_contato|boas_vindas_contato|abertura|saudacao)/.test(text)) return 'identificacao';
  if (/(qualific|descoberta|diagnostico|entender)/.test(text)) return 'qualificacao';
  if (/(fechamento|fechar|confirmar_pedido|contratacao|assinatura)/.test(text)) return 'fechamento';
  if (/(pos_venda|onboarding|pagamento_confirmado|entrega)/.test(text)) return 'pos_venda';
  if (/(objec|caro|preco_alto|pensar|prazo)/.test(text)) return 'objecoes';
  if (/(retorno|follow|lembrete|acompanhamento)/.test(text)) return 'followup';
  if (/(proposta|valor|orcamento|investimento)/.test(text)) return 'proposta';
  if (/(apresent|demo|previa|site)/.test(text)) return 'apresentacao';
  return tpl.category === 'MARKETING' ? 'apresentacao' : 'followup';
}

export function getStageOrder(tpl: WhatsAppTemplate): number {
  if (typeof tpl.stage_order === 'number' && Number.isFinite(tpl.stage_order) && tpl.stage_order > 0) {
    return tpl.stage_order;
  }
  const stage = inferTemplateStage(tpl);
  return STAGE_ORDER_MAP.get(stage) || 99;
}

export function normalizeTemplate(tpl: WhatsAppTemplate): WhatsAppTemplate {
  const stage = inferTemplateStage(tpl);
  const stage_order = getStageOrder({ ...tpl, stage });
  return {
    ...tpl,
    stage,
    stage_order,
    active_for_agent: tpl.active_for_agent !== false,
    label: tpl.label || tpl.name.replace(/_/g, ' '),
    variables: Array.isArray(tpl.variables) && tpl.variables.length > 0 ? tpl.variables : extractTemplateVariables(tpl.body_text),
  };
}

export function sortWhatsAppTemplates(list: WhatsAppTemplate[]): WhatsAppTemplate[] {
  return list
    .map(normalizeTemplate)
    .sort((a, b) => {
      const oa = getStageOrder(a);
      const ob = getStageOrder(b);
      if (oa !== ob) return oa - ob;
      return (a.created_at || '').localeCompare(b.created_at || '');
    });
}

export function buildDefaultCommercialPlaybook(companyId: string): WhatsAppTemplate[] {
  const now = new Date().toISOString();
  const defs: Array<{
    id: string;
    name: string;
    label: string;
    stage: WhatsAppTemplateStage;
    stage_order: number;
    category: WhatsAppTemplate['category'];
    body_text: string;
  }> = [
    {
      id: 'tpl-wa-identificacao',
      name: 'identificacao_primeiro_contato',
      label: 'Primeiro contato e identificação',
      stage: 'identificacao',
      stage_order: 1,
      category: 'UTILITY',
      body_text:
        'Olá, {{nome}}, tudo bem? Aqui é da equipe comercial da 3I Soluções Tecnológicas Comercial. O responsável pelo atendimento é Jorge Silva, Analista Comercial. Estou entrando em contato para apresentar uma possível solução de catálogo digital ou site para a {{empresa}}, em {{cidade}}. Você tem interesse em receber uma explicação breve? Se preferir não receber mensagens, responda SAIR.',
    },
    {
      id: 'tpl-wa-qualificacao',
      name: 'qualificacao_descoberta',
      label: 'Qualificação rápida',
      stage: 'qualificacao',
      stage_order: 2,
      category: 'UTILITY',
      body_text:
        'Perfeito, {{nome}}! Hoje a {{empresa}} já conta com um site ou cardápio/catálogo digital próprio para facilitar os pedidos e passar mais credibilidade no Google e no WhatsApp? Pergunto isso para te mostrar apenas o que realmente faz sentido para vocês.',
    },
    {
      id: 'tpl-wa-apresentacao',
      name: 'apresentacao_demonstracao_site',
      label: 'Apresentação da demonstração',
      stage: 'apresentacao',
      stage_order: 3,
      category: 'MARKETING',
      body_text:
        'Ótimo, {{nome}}! Preparamos uma prévia demonstrativa personalizada para {{empresa}} ({{nicho}} em {{cidade}}), já adaptada para celular e com botão direto para o seu WhatsApp: {{link_demo}}. Dá uma olhada sem compromisso e me diga o que achou do visual!',
    },
    {
      id: 'tpl-wa-proposta',
      name: 'proposta_comercial_valores',
      label: 'Proposta e investimento',
      stage: 'proposta',
      stage_order: 4,
      category: 'UTILITY',
      body_text:
        'Que bom que gostou, {{nome}}! Para colocar o site da {{empresa}} no ar com domínio próprio, responsivo e pronto para converter clientes, o investimento é:\n• Implantação única: {{valor_inicial}}\n• Hospedagem gerenciada: {{valor_mensal}}/mês\nInclui ajustes iniciais com a identidade da sua marca e suporte na publicação. Quer que eu te envie a proposta formalizada?',
    },
    {
      id: 'tpl-wa-objecoes',
      name: 'quebra_objecao_preco_prazo',
      label: 'Quebra de objeções (vou pensar / preço)',
      stage: 'objecoes',
      stage_order: 5,
      category: 'UTILITY',
      body_text:
        'Entendo totalmente, {{nome}}! Como se trata de um investimento pensado para gerar retorno trazendo novos clientes para {{empresa}}, podemos começar no formato mais enxuto e já te entrego tudo pronto para uso. Ficou alguma dúvida específica sobre o projeto ou forma de pagamento?',
    },
    {
      id: 'tpl-wa-negativa-insistencia',
      name: 'negativa_reabordagem_consultiva',
      label: 'Negativa: tentativa leve de reabordagem',
      stage: 'objecoes',
      stage_order: 5,
      category: 'UTILITY',
      body_text:
        'Entendo perfeitamente, {{nome}}! Respeito o momento da {{empresa}}. Só para não deixar passar: muitos clientes fecham conosco justamente por não precisarem se preocupar com parte técnica e passarem a receber mais contatos pelo WhatsApp e Google. Posso deixar o link da prévia salvo para você olhar em 1 minuto quando puder? Se preferir encerrar por aqui, é só avisar.',
    },
    {
      id: 'tpl-wa-followup',
      name: 'retorno_proposta_comercial',
      label: 'Follow-up da proposta',
      stage: 'followup',
      stage_order: 6,
      category: 'UTILITY',
      body_text:
        'Olá {{nome}}, passando rapidamente para confirmar se conseguiu avaliar a demonstração e a proposta da {{agencia}} para {{empresa}}. Se quiser ajustar algum detalhe antes de decidir, estou por aqui! (Para encerrar o contato, responda SAIR.)',
    },
    {
      id: 'tpl-wa-retorno-30d',
      name: 'retorno_30_dias_pensar_melhor',
      label: 'Negativa: combinar retorno em 30 dias',
      stage: 'followup',
      stage_order: 6,
      category: 'UTILITY',
      body_text:
        'Combinado, {{nome}}! Sei que cada fase da {{empresa}} tem suas prioridades. Vou agendar aqui para voltar a falar com você daqui a 30 dias, só para saber se já faz sentido retomarmos a conversa sobre a presença digital da empresa — tudo bem por você? (Caso prefira não receber retorno, basta responder SAIR.)',
    },
    {
      id: 'tpl-wa-agradecimento',
      name: 'agradecimento_encerramento_cordial',
      label: 'Agradecimento cordial e portas abertas',
      stage: 'followup',
      stage_order: 6,
      category: 'UTILITY',
      body_text:
        'Muito obrigado pela atenção e sinceridade, {{nome}}! Desejo muito sucesso para a {{empresa}} em {{cidade}}. Não vou insistir por aqui — caso no futuro queiram colocar um site, cardápio ou catálogo profissional no ar com a {{agencia}}, nossas portas estarão sempre abertas. Um abraço!',
    },
    {
      id: 'tpl-wa-fechamento',
      name: 'fechamento_negocio',
      label: 'Fechamento do negócio',
      stage: 'fechamento',
      stage_order: 7,
      category: 'UTILITY',
      body_text:
        'Excelente decisão, {{nome}}! Para oficializarmos o projeto da {{empresa}} e já iniciar a publicação, preciso apenas confirmar: razão social ou nome completo do responsável, CPF/CNPJ para emissão, domínio desejado e seu e-mail principal. Assim que confirmar, envio o link de pagamento oficial e damos início!',
    },
    {
      id: 'tpl-wa-pos-venda',
      name: 'pos_venda_boas_vindas',
      label: 'Boas-vindas e início da entrega',
      stage: 'pos_venda',
      stage_order: 8,
      category: 'UTILITY',
      body_text:
        'Seja muito bem-vindo(a) à {{agencia}}, {{nome}}! Recebemos a confirmação da {{empresa}} e nosso time já começou a configurar seu projeto. Por aqui vamos alinhar logo, fotos e horários de atendimento para colocar tudo no ar o quanto antes.',
    },
  ];

  return defs.map((d) => ({
    id: companyId === '00000000-0000-0000-0000-000000000001' ? d.id : `tpl-wa-${crypto.randomUUID().slice(0, 6)}`,
    company_id: companyId,
    connection_id: null,
    name: d.name,
    label: d.label,
    language: 'pt_BR',
    category: d.category,
    status: 'aprovado',
    stage: d.stage,
    stage_order: d.stage_order,
    active_for_agent: true,
    body_text: d.body_text,
    variables: extractTemplateVariables(d.body_text),
    created_at: now,
    updated_at: now,
  }));
}

export function formatTemplatesForAgentPrompt(
  templates: WhatsAppTemplate[],
  companyId: string,
): string {
  const active = sortWhatsAppTemplates(
    templates.filter((t) => t.company_id === companyId && t.active_for_agent !== false),
  );
  if (active.length === 0) return '';

  const lines = active.map((t) => {
    const stageLabel = STAGE_LABEL_MAP.get(inferTemplateStage(t)) || 'Roteiro';
    const compactBody = t.body_text.replace(/\s+/g, ' ').trim();
    return `- [${stageLabel}] (${t.name}): "${compactBody}"`;
  });

  return [
    'Padrão oficial de atendimento e fechamento (respostas rápidas cadastradas pela empresa — siga este tom e sequência do primeiro contato até fechar o negócio, adaptando variáveis como {{nome}}, {{empresa}}, {{cidade}}, {{nicho}}, {{link_demo}}, {{valor_inicial}}, {{valor_mensal}} exclusivamente com dados reais do CRM):',
    ...lines,
    '- Adapte o texto de forma natural ao contexto da conversa; nunca envie placeholders "{{...}}" sem preencher.',
  ].join('\n');
}
