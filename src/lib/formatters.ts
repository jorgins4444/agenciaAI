import type { DemoStylePreset, LeadStatus, WebsiteStatus } from '../types/domain';

export const DEMO_STYLE_PRESET_LABELS: Record<DemoStylePreset, string> = {
  editorial_luxury: 'Editorial Luxo',
  modern_catalog: 'Catálogo Moderno',
  gastronomy_dark: 'Gastronomia Noturna',
  clean_boutique: 'Boutique Clean',
  tech_services: 'Serviços Premium',
};

export const FOOD_NICHES = [
  'Pizzaria',
  'Restaurante',
  'Churrascaria',
  'Hamburgueria',
  'Lanchonete',
  'Cafeteria',
  'Açaíteria',
  'Sorveteria',
] as const;

export const SERVICE_NICHES = [
  'Salão de beleza',
  'Barbearia',
  'Pet shop',
  'Clínica de estética',
  'Oficina mecânica',
  'Academia',
  'Lavanderia',
  'Assistência técnica',
  'Roupas e acessórios',
] as const;

export const ALL_NICHES = [...FOOD_NICHES, ...SERVICE_NICHES];

export const BRAZIL_STATES = [
  'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG',
  'PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO',
];

export const LEAD_STATUS_ORDER: LeadStatus[] = [
  'novo',
  'em_analise',
  'qualificado',
  'demo_pendente',
  'demo_criada',
  'aguardando_autorizacao',
  'autorizado_contato',
  'em_atendimento',
  'proposta_enviada',
  'em_negociacao',
  'venda_concluida',
  'perdido',
  'nao_contatar',
];

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  novo: 'Novo',
  em_analise: 'Em análise',
  qualificado: 'Qualificado',
  demo_pendente: 'Demonstração pendente',
  demo_criada: 'Demonstração criada',
  aguardando_autorizacao: 'Aguardando autorização',
  autorizado_contato: 'Autorizado para contato',
  em_atendimento: 'Em atendimento',
  proposta_enviada: 'Proposta enviada',
  em_negociacao: 'Em negociação',
  venda_concluida: 'Venda concluída',
  perdido: 'Perdido',
  nao_contatar: 'Não contatar',
};

export const LEAD_STATUS_TONE: Record<LeadStatus, string> = {
  novo: 'text-slate-300',
  em_analise: 'text-sky-300',
  qualificado: 'text-[#8197FF]',
  demo_pendente: 'text-amber-300',
  demo_criada: 'text-[#A78BFA]',
  aguardando_autorizacao: 'text-amber-300',
  autorizado_contato: 'text-emerald-300',
  em_atendimento: 'text-sky-300',
  proposta_enviada: 'text-[#A78BFA]',
  em_negociacao: 'text-[#8197FF]',
  venda_concluida: 'text-emerald-400',
  perdido: 'text-rose-300',
  nao_contatar: 'text-rose-400',
};

export const WEBSITE_STATUS_LABELS: Record<WebsiteStatus, string> = {
  confirmado_ativo: 'Site ativo confirmado',
  confirmado_inexistente: 'Sem site confirmado',
  nao_verificado: 'Não verificado',
  em_analise: 'Em análise',
};

export function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatDateBR(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(date);
}

export function safeWhatsAppHref(raw: string, text?: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '#';
  const normalized = digits.startsWith('55') ? digits : `55${digits}`;
  const base = `https://wa.me/${normalized}`;
  if (text && text.trim()) {
    return `${base}?text=${encodeURIComponent(text.trim())}`;
  }
  return base;
}

export function safeExternalUrl(raw: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
