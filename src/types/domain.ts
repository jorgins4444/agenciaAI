export type NavSectionId =
  | 'overview'
  | 'prospecting'
  | 'leads'
  | 'demos'
  | 'templates'
  | 'ai_center'
  | 'whatsapp'
  | 'conversations'
  | 'negotiations'
  | 'clients'
  | 'sales'
  | 'payments'
  | 'hosting'
  | 'reports'
  | 'settings';

export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'manager'
  | 'sales'
  | 'operator'
  | 'viewer';

export interface UserProfile {
  id: string;
  company_id: string;
  full_name: string;
  email: string;
  role: UserRole;
  phone?: string;
  is_active: boolean;
  created_at: string;
}

export type LeadStatus =
  | 'novo'
  | 'em_analise'
  | 'qualificado'
  | 'demo_pendente'
  | 'demo_criada'
  | 'aguardando_autorizacao'
  | 'autorizado_contato'
  | 'em_atendimento'
  | 'proposta_enviada'
  | 'em_negociacao'
  | 'venda_concluida'
  | 'perdido'
  | 'nao_contatar';

export type WebsiteStatus =
  | 'confirmado_ativo'
  | 'confirmado_inexistente'
  | 'nao_verificado'
  | 'em_analise';

export interface ScoreFactor {
  criterion: string;
  points: number;
  note: string;
}

export type DemoStylePreset =
  | 'editorial_luxury'
  | 'modern_catalog'
  | 'gastronomy_dark'
  | 'clean_boutique'
  | 'tech_services';

export interface BrandProductPhoto {
  url: string;
  caption?: string;
  category?: string;
  source: 'website' | 'instagram';
}

export interface BrandCatalogOffering {
  name: string;
  description: string;
  priceLabel: string;
  category?: string;
  imageUrl?: string;
  badge?: string;
}

export interface BrandEnrichmentProfile {
  has_website: boolean;
  has_instagram: boolean;
  website_url: string;
  instagram_handle: string;
  instagram_url: string;
  instagram_bio: string;
  tagline: string;
  bio: string;
  logo_url: string;
  banner_urls: string[];
  product_photos: BrandProductPhoto[];
  palette_colors: string[];
  dominant_color: string;
  opening_hours: string;
  detected_offerings: BrandCatalogOffering[];
  style_suggestion: DemoStylePreset;
  sources_checked: string[];
  extraction_notes: string[];
  enriched_at: string;
}

export interface Lead {
  id: string;
  company_id: string;
  company_name: string;
  contact_name: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  neighborhood: string;
  city: string;
  state: string;
  niche: string;
  category: string;
  segment: 'food' | 'servicos';
  current_website: string;
  website_status: WebsiteStatus;
  has_digital_menu: boolean | null;
  instagram: string;
  source_name: string;
  source_external_id: string;
  status: LeadStatus;
  opportunity_score: number;
  score_explanation: ScoreFactor[];
  estimated_value: number;
  notes: string;
  consent_status: 'pendente' | 'autorizado' | 'revogado';
  consent_origin: string;
  consent_date: string | null;
  history: Array<{ at: string; event: string; actor: string }>;
  subcategory?: string;
  facebook?: string;
  cep?: string;
  data_quality?: LeadDataQuality;
  validation_status?: 'pendente' | 'validado' | 'revisar' | 'duplicado';
  source_url?: string;
  collected_at?: string;
  field_sources?: Record<string, string>;
  brand_profile?: BrandEnrichmentProfile | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export type LeadDataQuality = 'excelente' | 'bom' | 'regular' | 'incompleto';

export interface TavilyCandidate {
  temp_id: string;
  source_external_id: string;
  company_name: string;
  phone: string;
  whatsapp: string;
  whatsapp_evidence: string;
  email?: string;
  cnpj?: string;
  address: string;
  neighborhood: string;
  city: string;
  state: string;
  cep: string;
  current_website: string;
  website_status: WebsiteStatus;
  instagram: string;
  facebook: string;
  niche: string;
  subcategory: string;
  segment: 'food' | 'servicos';
  activity_description: string;
  source_url: string;
  collected_at: string;
  field_sources: Record<string, string>;
  data_quality: LeadDataQuality;
  quality_reason: string;
  opportunity_score: number;
  score_explanation: ScoreFactor[];
  duplicate_in_crm: boolean;
  duplicate_in_batch: boolean;
  duplicate_reason: string;
  has_phone: boolean;
  has_website: boolean;
  has_instagram?: boolean;
  brand_profile?: BrandEnrichmentProfile | null;
}

export interface TavilySearchParams {
  state: string;
  city: string;
  niche: string;
  subcategory: string;
  keywords: string;
  segment: 'food' | 'servicos';
  max_results: number;
  search_depth: 'basic' | 'advanced';
  require_phone: boolean;
  require_website: boolean;
  require_instagram: boolean;
  enrich_digital_presence?: boolean;
  engine?: 'keenable' | 'parallel' | 'openstreetmap' | 'hybrid' | 'zai';
}

export interface TavilySearchJob {
  id: string;
  status: 'enfileirado' | 'pesquisando' | 'extraindo' | 'concluido' | 'erro' | 'limite_atingido';
  params: TavilySearchParams;
  queries_used: string[];
  progress_message: string;
  results_found: number;
  candidates: TavilyCandidate[];
  imported_count: number;
  credits_reported: number | null;
  from_cache: boolean;
  ai_extraction_used: boolean;
  error_message: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface TavilySettings {
  max_searches_per_day: number;
  max_searches_per_month: number;
  cache_ttl_minutes: number;
  max_concurrent_jobs: number;
  stop_on_limit_error: boolean;
}

export type TavilyKeyStatus =
  | 'disponivel'
  | 'em_uso'
  | 'limite_esgotado'
  | 'rate_limit'
  | 'indisponivel_temporario'
  | 'chave_invalida'
  | 'acesso_proibido'
  | 'desativada';

export type TavilyErrorType =
  | 'chave_invalida'
  | 'acesso_proibido'
  | 'rate_limit'
  | 'limite_esgotado'
  | 'erro_servidor'
  | 'timeout'
  | 'validacao'
  | 'rede'
  | 'sem_chaves_disponiveis';

export interface TavilyApiKeyRecord {
  id: string;
  company_id: string;
  name: string;
  encrypted_api_key: string;
  masked_key: string;
  account_reference: string;
  priority: number;
  is_active: boolean;
  status: TavilyKeyStatus;
  monthly_limit: number | null;
  confirmed_credits_consumed: number;
  estimated_consumed: number;
  known_credits_available: number | null;
  notes: string;
  last_used_at: string | null;
  last_error: string | null;
  unavailable_until: string | null;
  created_at: string;
  updated_at: string;
  source?: 'database' | 'env';
}

export type PublicTavilyApiKey = Omit<TavilyApiKeyRecord, 'encrypted_api_key'>;

export interface TavilyUsageLog {
  id: string;
  company_id: string;
  api_key_id: string | null;
  api_key_name: string;
  request_id: string;
  operation: string;
  credits_used: number | null;
  consumption_type: 'confirmado_api' | 'estimado_sistema' | 'nao_informado';
  status: 'sucesso' | 'erro' | 'bloqueado' | 'cache';
  created_at: string;
}

export interface TavilyRotationLog {
  id: string;
  company_id: string;
  previous_key_id: string | null;
  previous_key_name: string;
  next_key_id: string | null;
  next_key_name: string;
  reason: string;
  created_at: string;
}

export interface TavilyApiErrorLog {
  id: string;
  company_id: string;
  api_key_id: string | null;
  api_key_name: string;
  http_status: number | null;
  error_message: string;
  error_type: TavilyErrorType;
  created_at: string;
}

export interface LeadConsent {
  id: string;
  lead_id: string;
  channel: 'whatsapp' | 'email' | 'telefone';
  status: 'pendente' | 'autorizado' | 'revogado';
  origin: string;
  evidence_note: string;
  recorded_at: string;
  recorded_by: string;
}

export interface SuppressionEntry {
  id: string;
  identifier: string;
  channel: 'whatsapp' | 'email' | 'telefone' | 'todos';
  reason: string;
  created_at: string;
}

export type NicheInteractiveKind =
  | 'food_builder'
  | 'reservation'
  | 'scheduler'
  | 'quote_estimator'
  | 'membership_plans'
  | 'fashion_fitting';

export interface TemplateNicheBlueprint {
  interactive_kind: NicheInteractiveKind;
  catalog_nav_label: string;
  interactive_nav_label: string;
  interactive_title: string;
  interactive_subtitle: string;
  highlights: Array<{ title: string; detail: string }>;
  process_steps: Array<{ step: string; title: string; desc: string }>;
  faqs: Array<{ q: string; a: string }>;
  builder_config: {
    primary_step_label: string;
    primary_options: Array<{ id: string; label: string; meta?: string }>;
    secondary_step_label: string;
    secondary_options: string[];
    slots_or_modes?: string[];
    extra_field_label?: string;
    extra_field_placeholder?: string;
    cta_submit_label: string;
  };
}

export interface SiteTemplate {
  id: string;
  name: string;
  slug: string;
  niche: string;
  segment: 'food' | 'servicos';
  style_preset?: DemoStylePreset;
  is_default: boolean;
  is_active: boolean;
  accent_color: string;
  cover_image_url: string | null;
  headline: string;
  subheadline: string;
  sections: string[];
  offerings: BrandCatalogOffering[];
  niche_blueprint?: TemplateNicheBlueprint;
  seo_title_pattern: string;
  created_at: string;
  updated_at: string;
}

export interface Demonstration {
  id: string;
  lead_id: string;
  lead_name: string;
  template_id: string;
  template_name: string;
  niche: string;
  segment: 'food' | 'servicos';
  style_preset?: DemoStylePreset;
  slug: string;
  public_url: string;
  title: string;
  status: 'rascunho' | 'publicada' | 'aprovada' | 'ajustes_solicitados' | 'expirada';
  noindex: boolean;
  unofficial_notice: boolean;
  accent_color: string;
  cover_image_url: string | null;
  instagram_url?: string;
  source_website?: string;
  brand_assets?: {
    logo_url?: string;
    banner_urls?: string[];
    palette?: string[];
  };
  niche_blueprint?: TemplateNicheBlueprint;
  content: {
    headline: string;
    subheadline: string;
    tagline?: string;
    instagram_handle?: string;
    about: string;
    hours: string;
    address: string;
    whatsapp: string;
    cta_label: string;
    catalog_categories?: string[];
    items: BrandCatalogOffering[];
  };
  client_feedback: string;
  expires_at: string;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  company_id?: string;
  external_message_id: string | null;
  command_id?: string | null;
  direction: 'inbound' | 'outbound';
  sender_type: 'lead' | 'ai_agent' | 'human' | 'system';
  sender?: string | null;
  recipient?: string | null;
  message_type?: 'text' | 'image' | 'document' | 'link' | 'template';
  media_url?: string | null;
  body: string;
  template_name?: string;
  delivery_status: 'pendente' | 'enviada' | 'entregue' | 'lida' | 'bloqueada' | 'falha';
  error_reason?: string | null;
  sent_at?: string | null;
  received_at?: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  company_id?: string;
  connection_id?: string | null;
  contact_id?: string | null;
  bridge_id?: string | null;
  lead_id: string;
  lead_name: string;
  niche: string;
  city: string;
  whatsapp: string;
  status: 'aguardando_autorizacao' | 'ia_ativa' | 'humano' | 'pausada' | 'encerrada' | 'opt_out';
  consent_status: 'pendente' | 'autorizado' | 'revogado';
  agent_enabled?: boolean;
  auto_messages_paused?: boolean;
  ai_provider?: 'auto' | 'gemini' | 'nvidia' | 'zai';
  ai_model?: string | null;
  sales_stage: string;
  window_expires_at: string | null;
  last_message_preview: string;
  last_message_at: string | null;
  unread_count: number;
  updated_at: string;
}

export interface WhatsAppConnection {
  id: string;
  company_id: string;
  business_name: string;
  phone_number: string;
  instance_name: string;
  evolution_api_url: string;
  connection_mode: 'evolution_api' | 'baileys' | 'bridge_ably';
  status: 'conectado' | 'aguardando_qr' | 'reconectando' | 'desconectado' | 'erro';
  session_state: 'open' | 'connecting' | 'close' | 'desconhecido';
  webhook_status: 'ativo' | 'pendente' | 'erro';
  qr_code_base64: string | null;
  pairing_code: string | null;
  auto_reconnect: boolean;
  always_online: boolean;
  keepalive_interval_sec: number;
  reconnect_attempts: number;
  last_qr_at: string | null;
  last_ping_at: string | null;
  last_error: string | null;
  connected_at: string | null;
  last_webhook_at: string | null;
  created_at: string;
}

export interface WhatsAppBridge {
  id: string;
  company_id: string;
  bridge_id: string;
  name: string;
  status: 'online' | 'offline' | 'erro';
  whatsapp_status: 'conectado' | 'aguardando_qr' | 'reconectando' | 'desconectado' | 'erro';
  phone_number: string;
  command_channel: string;
  event_channel: string;
  heartbeat_ttl_sec: number;
  last_seen_at: string | null;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  last_error: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppContact {
  id: string;
  company_id: string;
  connection_id?: string | null;
  lead_id?: string | null;
  wa_id: string;
  phone_e164: string;
  display_name: string;
  profile_name: string;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppCommand {
  id: string;
  company_id: string;
  command_id: string;
  bridge_id: string;
  conversation_id?: string | null;
  message_id?: string | null;
  action: 'send_message' | 'ping' | 'get_status' | 'reconnect' | 'request_qr';
  payload: Record<string, unknown>;
  status: 'pendente' | 'publicado' | 'enviado' | 'confirmado' | 'falha' | 'duplicado';
  attempts: number;
  idempotency_key: string;
  error_message: string | null;
  created_at: string;
  published_at: string | null;
  processed_at: string | null;
}

export type WhatsAppTemplateStage =
  | 'identificacao'
  | 'qualificacao'
  | 'apresentacao'
  | 'proposta'
  | 'objecoes'
  | 'followup'
  | 'fechamento'
  | 'pos_venda';

export interface WhatsAppTemplate {
  id: string;
  company_id: string;
  connection_id: string | null;
  name: string;
  label?: string;
  language: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  status: 'aprovado' | 'pendente' | 'rejeitado';
  stage?: WhatsAppTemplateStage;
  stage_order?: number;
  active_for_agent?: boolean;
  body_text: string;
  variables: string[];
  created_at: string;
  updated_at?: string;
}

export interface HumanHandoff {
  id: string;
  agent_id?: string | null;
  company_id: string;
  conversation_id: string;
  lead_id: string | null;
  lead_name: string;
  reason: string;
  priority: 'baixa' | 'media' | 'alta' | 'urgente';
  status: 'aberto' | 'assumido' | 'resolvido';
  assigned_to: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface SalesFollowUp {
  id: string;
  company_id: string;
  lead_id: string;
  lead_name: string;
  conversation_id: string | null;
  follow_up_type:
    | 'lembrete_retorno'
    | 'continuacao_negociacao'
    | 'reenvio_proposta'
    | 'confirmacao_interesse'
    | 'encerramento';
  scheduled_for: string;
  message_hint: string;
  template_name?: string;
  status: 'agendado' | 'enviado' | 'bloqueado_conformidade' | 'cancelado' | 'falha';
  block_reason: string | null;
  created_by: string;
  created_at: string;
  executed_at: string | null;
}

export type AiProviderId = 'gemini' | 'nvidia' | 'zai';

export interface AiProviderConfig {
  id: string;
  provider: AiProviderId;
  label: string;
  model: string;
  is_active: boolean;
  daily_token_limit: number;
  monthly_budget_brl: number;
  max_tokens: number;
  thinking_level: 'minimal' | 'low' | 'medium' | 'high';
  configured_on_server?: boolean;
  model_presets?: string[];
}

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
}

export interface AiAgentExecution {
  id: string;
  agent_id?: string | null;
  company_id: string;
  worker_name: string;
  task_type: string;
  provider?: AiProviderId;
  model: string;
  lead_id: string | null;
  conversation_id: string | null;
  tools_called: ToolCallRecord[];
  prompt_tokens_est: number;
  output_tokens_est: number;
  estimated_cost_brl: number;
  status: 'sucesso' | 'erro' | 'bloqueado';
  error_message?: string | null;
  duration_ms: number;
  created_at: string;
}

export interface AiAgentSchedule {
  id: string;
  company_id: string;
  worker_service: 'prospecting' | 'qualification' | 'demos' | 'sales_whatsapp' | 'follow_ups' | 'reports';
  label: string;
  cron_expression: string;
  timezone: string;
  days_of_week: string[];
  run_hour: string;
  cities: string[];
  niches: string[];
  lead_limit: number;
  max_daily_runs: number;
  allowed_contact_start: string;
  allowed_contact_end: string;
  auto_pause_on_error: boolean;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
}

export interface AiAgentLog {
  id: string;
  agent_id?: string | null;
  company_id: string;
  level: 'info' | 'aviso' | 'erro';
  source: string;
  message: string;
  created_at: string;
}

export interface AiAgentConfig {
  id: string;
  name: string;
  role: string;
  personality: string;
  initial_price: number;
  hosting_price: number;
  domain_price: number;
  maintenance_price: number;
  max_discount_pct: number;
  rules: string[];
  handoff_triggers: string[];
  is_active: boolean;
}

export type AiTeamAgentSlug = 'jorge-prospeccao' | 'jorge-silva-comercial' | 'jorge-cardoso-programador';
export type AiTeamAutonomyMode = 'assistido' | 'aprovacao_obrigatoria' | 'manual';

export interface AiTeamAgent {
  id: string;
  company_id: string;
  slug: AiTeamAgentSlug;
  display_name: string;
  role: string;
  description: string;
  system_instructions: string;
  enabled: boolean;
  autonomy_mode: AiTeamAutonomyMode;
  allowed_tools: string[];
  denied_actions: string[];
  created_at: string;
  updated_at: string;
}

export interface AiTeamOperationConfig {
  id: string;
  company_id: string;
  states: string[];
  priority_cities: Array<{ city: string; state: string; priority: number }>;
  products: string[];
  daily_lead_goal: number;
  timezone: string;
  business_hours: { start: string; end: string; weekdays: string[] };
  require_human_approval_before_proposal: boolean;
  require_human_approval_before_contact: boolean;
  require_human_approval_before_production: boolean;
  updated_at: string;
}

export interface AiUsageLog {
  id: string;
  provider: string;
  model: string;
  task_type: string;
  lead_id: string | null;
  prompt_chars: number;
  output_chars: number;
  estimated_cost_brl: number;
  status: 'sucesso' | 'erro';
  error_message?: string;
  created_at: string;
}

export interface Proposal {
  id: string;
  lead_id: string;
  lead_name: string;
  demonstration_id: string | null;
  title: string;
  setup_fee: number;
  hosting_fee: number;
  domain_fee: number;
  maintenance_fee: number;
  total_initial: number;
  status: 'rascunho' | 'enviada' | 'aceita' | 'recusada' | 'expirada';
  valid_until: string;
  created_at: string;
}

export interface Order {
  id: string;
  order_number: string;
  proposal_id: string | null;
  lead_id: string | null;
  lead_name: string;
  client_id: string | null;
  amount: number;
  status: 'aguardando_pagamento' | 'pago' | 'cancelado' | 'estornado';
  checkout_url: string;
  provider?: 'mercadopago' | 'pix_direto' | 'webhook_gateway' | string;
  external_preference_id?: string | null;
  contract_accepted_at: string | null;
  created_at: string;
  updated_at: string;
}

export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria' | '';

export interface PaymentPixSettings {
  pix_key_type: PixKeyType;
  pix_key: string;
  pix_receiver_name: string;
  pix_instructions: string;
  configured: boolean;
}

export interface MercadoPagoPublicStatus {
  api_configured: boolean;
  oauth_configured: boolean;
  has_access_token: boolean;
  masked_access_token: string;
  has_client_id: boolean;
  masked_client_id: string;
  has_client_secret: boolean;
  has_refresh_token: boolean;
  has_webhook_secret: boolean;
  sandbox: boolean;
  base_url: string;
  oauth_token_url: string;
  mcp_url: string;
  mcp_server_config: {
    mcp: {
      servers: {
        'mercadopago-mcp-server': {
          type: 'http';
          url: string;
        };
      };
    };
  };
}

export interface Payment {
  id: string;
  order_id: string;
  order_number: string;
  provider: string;
  external_payment_id: string;
  idempotency_key: string;
  method: 'pix' | 'cartao' | 'boleto';
  amount: number;
  status: 'pendente' | 'confirmado' | 'falha' | 'estornado';
  receipt_code: string;
  confirmed_at: string | null;
  created_at: string;
}

export interface Client {
  id: string;
  lead_id: string | null;
  name: string;
  contact_name: string;
  email: string;
  whatsapp: string;
  niche: string;
  city: string;
  state: string;
  monthly_fee: number;
  status: 'implantacao' | 'ativo' | 'suspenso' | 'cancelado';
  created_at: string;
}

export interface HostingSite {
  id: string;
  client_id: string | null;
  client_name: string;
  site_name: string;
  hostname: string;
  domain_type: 'principal' | 'subdominio' | 'demonstracao';
  provider: string;
  deploy_mode: 'sftp' | 'ftp' | 'manual';
  status: 'preparando' | 'publicado' | 'manutencao' | 'expirado' | 'erro';
  dns_verified: boolean;
  ssl_status: 'pendente' | 'ativo' | 'expirando' | 'erro';
  remote_path: string;
  last_deploy_at: string | null;
  last_backup_at: string | null;
  created_at: string;
}

export interface SupportTicket {
  id: string;
  client_name: string;
  subject: string;
  priority: 'baixa' | 'media' | 'alta' | 'urgente';
  status: 'aberto' | 'em_atendimento' | 'resolvido';
  created_at: string;
}

export interface ProspectSearchLog {
  id: string;
  state: string;
  city: string;
  neighborhood: string;
  niche: string;
  subcategory?: string;
  radius_km: number;
  search_depth?: 'basic' | 'advanced';
  results_count: number;
  imported_count?: number;
  credits_reported?: number | null;
  error_message?: string | null;
  status?: 'concluido' | 'erro' | 'limite_atingido';
  provider_used: string;
  queries_used?: string[];
  created_at: string;
}

export interface AutomationTask {
  id: string;
  task_type: string;
  label: string;
  status: 'pendente' | 'processando' | 'concluida' | 'falha' | 'pausada';
  attempts: number;
  max_attempts: number;
  next_run_at: string;
  last_error: string | null;
  created_at: string;
}

export interface SchedulerSettings {
  enabled: boolean;
  days: string[];
  start_hour: string;
  end_hour: string;
  cities: string[];
  niches: string[];
  daily_limit: number;
  max_concurrent_tasks: number;
  service_hours_note: string;
}

export interface ActivityLog {
  id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  description: string;
  actor: string;
  created_at: string;
}

export interface IntegrationStatus {
  database_mode: 'supabase' | 'local_persistente';
  supabase_configured: boolean;
  gemini_configured: boolean;
  gemini_model: string;
  zai_configured?: boolean;
  zai_model?: string;
  zai_search_engine?: string;
  tavily_configured: boolean;
  whatsapp_configured: boolean;
  whatsapp_webhook_configured: boolean;
  payment_webhook_configured: boolean;
  hostinger_sftp_configured: boolean;
  worker_auth_configured: boolean;
}

export interface DashboardPayload {
  metrics: {
    total_leads: number;
    qualified_leads: number;
    demos_created: number;
    authorized_conversations: number;
    active_negotiations: number;
    completed_sales: number;
    revenue_brl: number;
    conversion_rate_pct: number;
  };
  sales_series: Array<{ label: string; faturamento: number; vendas: number }>;
  funnel: Array<{ stage: string; count: number }>;
  recent_activities: ActivityLog[];
  latest_leads: Lead[];
  integrations: IntegrationStatus;
}
