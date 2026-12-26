import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  CalendarPlus,
  Check,
  Clock,
  Database,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  MessageSquare,
  PauseCircle,
  Pencil,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Search,
  Send,
  Server,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { ApiError, apiRequest, getAuthToken } from '../lib/api';
import { LEAD_STATUS_LABELS, formatBRL, formatDateBR } from '../lib/formatters';
import type {
  Conversation,
  Demonstration,
  Lead,
  Message,
  NavSectionId,
  Proposal,
  SalesFollowUp,
  WhatsAppBridge,
  WhatsAppCommand,
  WhatsAppConnection,
  WhatsAppTemplate,
  WhatsAppTemplateStage,
} from '../types/domain';

interface TemplateStageMeta {
  id: WhatsAppTemplateStage;
  order: number;
  label: string;
  shortLabel: string;
  description: string;
}

const DEFAULT_STAGE_OPTIONS: TemplateStageMeta[] = [
  { id: 'identificacao', order: 1, label: '1. Identificação e primeiro contato', shortLabel: '1. Identificação', description: 'Apresentação do agente, empresa e motivo do contato.' },
  { id: 'qualificacao', order: 2, label: '2. Qualificação e descoberta', shortLabel: '2. Qualificação', description: 'Entendimento da necessidade do cliente.' },
  { id: 'apresentacao', order: 3, label: '3. Apresentação e demonstração', shortLabel: '3. Demonstração', description: 'Envio da prévia personalizada e diferenciais.' },
  { id: 'proposta', order: 4, label: '4. Proposta e valores', shortLabel: '4. Proposta', description: 'Apresentação do investimento oficial.' },
  { id: 'objecoes', order: 5, label: '5. Quebra de objeções', shortLabel: '5. Objeções', description: 'Respostas para preço, prazo ou dúvidas.' },
  { id: 'followup', order: 6, label: '6. Follow-up / retorno', shortLabel: '6. Follow-up', description: 'Retomada respeitosa de conversa.' },
  { id: 'fechamento', order: 7, label: '7. Fechamento do negócio', shortLabel: '7. Fechamento', description: 'Confirmação e próximos passos para fechar.' },
  { id: 'pos_venda', order: 8, label: '8. Pós-venda e boas-vindas', shortLabel: '8. Pós-venda', description: 'Boas-vindas e início da entrega.' },
];

const TEMPLATE_VARIABLES = [
  '{{nome}}',
  '{{empresa}}',
  '{{cidade}}',
  '{{nicho}}',
  '{{agente}}',
  '{{agencia}}',
  '{{link_demo}}',
  '{{valor_inicial}}',
  '{{valor_mensal}}',
];

type WorkspaceTab = 'inbox' | 'queue' | 'connection' | 'contacts' | 'templates';

interface ConversationsViewProps {
  mode: 'whatsapp' | 'conversations';
  onNavigate?: (section: NavSectionId) => void;
  initialConversation?: Conversation | null;
  onInitialConversationConsumed?: () => void;
}

const WHATSAPP_TABS: WorkspaceTab[] = ['connection', 'contacts', 'templates'];
const CONVERSATIONS_TABS: WorkspaceTab[] = ['inbox', 'queue'];

export const ConversationsView: React.FC<ConversationsViewProps> = ({
  mode,
  onNavigate,
  initialConversation,
  onInitialConversationConsumed,
}) => {
  const allowedTabs = mode === 'whatsapp' ? WHATSAPP_TABS : CONVERSATIONS_TABS;
  const defaultTab: WorkspaceTab = mode === 'whatsapp' ? 'connection' : 'inbox';

  const [tab, setTab] = useState<WorkspaceTab>(() => {
    try {
      const saved = window.sessionStorage.getItem(`agencia_wa_tab_${mode}`) as WorkspaceTab | null;
      if (saved && allowedTabs.includes(saved)) return saved;
    } catch {
      // ignora sessionStorage indisponível
    }
    return defaultTab;
  });
  useEffect(() => {
    try {
      window.sessionStorage.setItem(`agencia_wa_tab_${mode}`, tab);
    } catch {
      // ignora
    }
  }, [mode, tab]);
  const [filter, setFilter] = useState<'todas' | 'nao_lidas' | 'em_atendimento' | 'aguardando_resposta' | 'finalizadas'>('todas');
  const [ownerFilter, setOwnerFilter] = useState<'todos' | 'ia_ativa' | 'humano'>('todos');
  const [allFollowUps, setAllFollowUps] = useState<SalesFollowUp[]>([]);
  const [contactSearch, setContactSearch] = useState('');
  const [contactFilter, setContactFilter] = useState<'todos' | 'autorizado' | 'com_conversa' | 'opt_out'>('todos');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [salesStages, setSalesStages] = useState<string[]>([]);
  const [aiProviders, setAiProviders] = useState<
    Array<{
      provider: 'gemini' | 'nvidia' | 'zai';
      label: string;
      model: string;
      is_active: boolean;
      configured: boolean;
      model_presets: string[];
    }>
  >([
    {
      provider: 'gemini',
      label: 'Google Gemini',
      model: 'gemini-helium',
      is_active: true,
      configured: false,
      model_presets: ['gemini-helium', 'gemini-2.5-flash', 'gemini-2.5-pro'],
    },
    {
      provider: 'nvidia',
      label: 'NVIDIA NIM',
      model: 'meta/llama-3.3-70b-instruct',
      is_active: true,
      configured: false,
      model_presets: [
        'meta/llama-3.3-70b-instruct',
        'deepseek-ai/deepseek-r1',
        'qwen/qwen2.5-72b-instruct',
        'mistralai/mixtral-8x22b-instruct-v0.1',
        'nvidia/llama-3.1-nemotron-70b-instruct',
      ],
    },
    {
      provider: 'zai',
      label: 'GLM Z.AI',
      model: 'glm-4.5-air',
      is_active: true,
      configured: false,
      model_presets: ['glm-4.5-air', 'glm-4.5', 'glm-4-plus', 'glm-4-flash'],
    },
  ]);
  const [waConfigured, setWaConfigured] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(`agencia_wa_active_conv_${mode}`) || null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (activeId) {
        window.sessionStorage.setItem(`agencia_wa_active_conv_${mode}`, activeId);
      } else {
        window.sessionStorage.removeItem(`agencia_wa_active_conv_${mode}`);
      }
    } catch {
      // ignora sessionStorage indisponível
    }
  }, [mode, activeId]);
  const [loadedConversation, setLoadedConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [activeLead, setActiveLead] = useState<Lead | null>(null);
  const [activeDemo, setActiveDemo] = useState<Demonstration | null>(null);
  const [activeProposal, setActiveProposal] = useState<Proposal | null>(null);
  const [followUps, setFollowUps] = useState<SalesFollowUp[]>([]);
  const conversationsRef = useRef<Conversation[]>([]);
  const recentLocalConversationsRef = useRef<Record<string, { conversation: Conversation; savedAt: number }>>({});
  const recentLocalMessagesRef = useRef<Record<string, { message: Message; savedAt: number }[]>>({});
  const skipNextThreadLoadIdRef = useRef<string | null>(null);
  const listReqSeqRef = useRef(0);
  const threadReqSeqRef = useRef(0);
  const sendingRef = useRef(false);
  const sendingDirectRef = useRef(false);

  const rememberLocalConversation = (conv: Conversation) => {
    recentLocalConversationsRef.current[conv.id] = {
      conversation: conv,
      savedAt: Date.now(),
    };
  };

  const mergeWithRecentLocalConversations = (incoming: Conversation[]): Conversation[] => {
    const now = Date.now();
    const map = new Map<string, Conversation>();
    for (const c of incoming) map.set(c.id, c);
    for (const [id, entry] of Object.entries(recentLocalConversationsRef.current)) {
      if (now - entry.savedAt >= 30_000) {
        delete recentLocalConversationsRef.current[id];
        continue;
      }
      if (!map.has(id)) {
        map.set(id, entry.conversation);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  };

  const DELIVERY_RANK: Record<string, number> = {
    pendente: 1,
    enviada: 2,
    entregue: 3,
    lida: 4,
    bloqueada: 5,
    falha: 5,
  };

  const isSameLogicalMessage = (a: Message, b: Message): boolean => {
    if (a.id === b.id) return true;
    if (a.command_id && b.command_id && a.command_id === b.command_id) return true;
    if (a.external_message_id && b.external_message_id && a.external_message_id === b.external_message_id) {
      return true;
    }
    // Deduplica cópia local (id "msg-...") vs linha persistida no Supabase (id UUID) quando command_id não está presente
    if (
      a.direction === 'outbound' &&
      b.direction === 'outbound' &&
      a.sender_type === b.sender_type &&
      a.body.trim() === b.body.trim() &&
      (a.media_url || null) === (b.media_url || null)
    ) {
      const ta = Date.parse(a.created_at);
      const tb = Date.parse(b.created_at);
      if (Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(ta - tb) <= 20_000) {
        return true;
      }
    }
    return false;
  };

  const mergeMessagePair = (existing: Message, incoming: Message): Message => {
    const existingRank = DELIVERY_RANK[existing.delivery_status] || 0;
    const incomingRank = DELIVERY_RANK[incoming.delivery_status] || 0;
    const preferred = incomingRank >= existingRank ? incoming : existing;
    const secondary = preferred === incoming ? existing : incoming;
    return {
      ...secondary,
      ...preferred,
      command_id: preferred.command_id || secondary.command_id || null,
      external_message_id: preferred.external_message_id || secondary.external_message_id || null,
      sent_at: preferred.sent_at || secondary.sent_at || null,
      received_at: preferred.received_at || secondary.received_at || null,
      error_reason:
        preferred.delivery_status === 'falha' || preferred.delivery_status === 'bloqueada'
          ? preferred.error_reason || secondary.error_reason || null
          : preferred.error_reason ?? null,
    };
  };

  const upsertMessageInList = (prev: Message[], msg: Message): Message[] => {
    const idx = prev.findIndex((m) => isSameLogicalMessage(m, msg));
    const next =
      idx === -1
        ? [...prev, msg]
        : prev.map((m, i) => (i === idx ? mergeMessagePair(m, msg) : m));
    return next.sort((a, b) => a.created_at.localeCompare(b.created_at));
  };

  const rememberLocalMessage = (convId: string, msg: Message) => {
    const current = recentLocalMessagesRef.current[convId] || [];
    const filtered = current.filter(
      (entry) => !isSameLogicalMessage(entry.message, msg) && Date.now() - entry.savedAt < 30_000,
    );
    recentLocalMessagesRef.current[convId] = [...filtered, { message: msg, savedAt: Date.now() }];
  };

  const mergeWithRecentLocalMessages = (convId: string, incoming: Message[]): Message[] => {
    const now = Date.now();
    // Primeiro deduplica a própria lista vinda do servidor
    let merged: Message[] = [];
    for (const item of incoming) {
      merged = upsertMessageInList(merged, item);
    }
    const stillPending: { message: Message; savedAt: number }[] = [];
    for (const entry of recentLocalMessagesRef.current[convId] || []) {
      if (now - entry.savedAt >= 30_000) continue;
      if (merged.some((m) => isSameLogicalMessage(m, entry.message))) {
        // Já existe na resposta do servidor: mescla metadados sem reter cópia local duplicada
        merged = upsertMessageInList(merged, entry.message);
        continue;
      }
      stillPending.push(entry);
      merged = upsertMessageInList(merged, entry.message);
    }
    recentLocalMessagesRef.current[convId] = stillPending;
    return merged.sort((a, b) => a.created_at.localeCompare(b.created_at));
  };

  const [draft, setDraft] = useState('');
  const [messageType, setMessageType] = useState<'text' | 'link' | 'image' | 'document' | 'template'>('text');
  const [mediaUrl, setMediaUrl] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [sending, setSending] = useState(false);
  const [aiDrafting, setAiDrafting] = useState(false);

  const [connections, setConnections] = useState<WhatsAppConnection[]>([]);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [busyConnId, setBusyConnId] = useState<string | null>(null);
  const [creatingConn, setCreatingConn] = useState(false);
  const [pairingPhones, setPairingPhones] = useState<Record<string, string>>({});
  const [connForm, setConnForm] = useState({
    business_name: '',
    instance_name: 'agencia-principal',
    phone_number: '',
    connection_mode: 'baileys' as 'baileys' | 'evolution_api',
    evolution_api_url: '',
    auto_reconnect: true,
    always_online: true,
  });
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [templateStages, setTemplateStages] = useState<TemplateStageMeta[]>(DEFAULT_STAGE_OPTIONS);
  const [stageFilter, setStageFilter] = useState<'todas' | WhatsAppTemplateStage>('todas');
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [confirmDeleteTplId, setConfirmDeleteTplId] = useState<string | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);
  const [seedingPlaybook, setSeedingPlaybook] = useState(false);
  const [tplForm, setTplForm] = useState<{
    label: string;
    name: string;
    stage: WhatsAppTemplateStage;
    stage_order: number;
    category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
    active_for_agent: boolean;
    body_text: string;
  }>({
    label: '',
    name: '',
    stage: 'identificacao',
    stage_order: 1,
    category: 'UTILITY',
    active_for_agent: true,
    body_text: '',
  });
  const [fuForm, setFuForm] = useState({ follow_up_type: 'lembrete_retorno' as const, hours: 24, hint: '' });

  // Estados do Bridge Local (Baileys Windows + Ably), busca e envio direto para número/contato
  const [searchTerm, setSearchTerm] = useState('');
  const [bridges, setBridges] = useState<WhatsAppBridge[]>([]);
  const [bridgeCommands, setBridgeCommands] = useState<WhatsAppCommand[]>([]);
  const [bridgeConfigStatus, setBridgeConfigStatus] = useState({
    ably_configured: false,
    webhook_secret_configured: false,
    default_bridge_id: 'empresa-principal',
    default_command_channel: '',
    default_event_channel: '',
    events_webhook_url: '/api/integrations/whatsapp/events',
  });
  const [busyBridgeId, setBusyBridgeId] = useState<string | null>(null);
  const [showBridgeForm, setShowBridgeForm] = useState(false);
  const [savingBridge, setSavingBridge] = useState(false);
  const [bridgeForm, setBridgeForm] = useState({
    bridge_id: '',
    name: '',
    command_channel: '',
    event_channel: '',
    heartbeat_ttl_sec: 1800,
    persistent_external: true,
  });
  const [showBridgeConfig, setShowBridgeConfig] = useState(false);
  const [bridgeEnvConfig, setBridgeEnvConfig] = useState<{
    items: Array<{
      key: string;
      label: string;
      description: string;
      is_secret: boolean;
      placeholder: string;
      has_value: boolean;
      source: 'database' | 'env' | 'empty';
      masked_value: string;
      updated_at: string | null;
      updated_by: string | null;
    }>;
    is_vercel: boolean;
    supabase_bootstrap_configured: boolean;
    persistent_encryption_ready: boolean;
    storage_mode: 'supabase' | 'local';
  } | null>(null);
  const [bridgeEnvDrafts, setBridgeEnvDrafts] = useState<Record<string, string>>({});
  const [bridgeEnvForbidden, setBridgeEnvForbidden] = useState(false);
  const [savingBridgeEnv, setSavingBridgeEnv] = useState(false);
  const [testingAbly, setTestingAbly] = useState(false);
  const [busyEnvKey, setBusyEnvKey] = useState<string | null>(null);
  const [diagnosingBridgeId, setDiagnosingBridgeId] = useState<string | null>(null);
  const [bridgeDiagnostics, setBridgeDiagnostics] = useState<
    Record<
      string,
      {
        ok: boolean;
        ably_valid: boolean;
        app_id?: string;
        command_channel: string;
        event_channel: string;
        event_messages_count: number;
        command_messages_count: number;
        presence_event_count: number;
        presence_command_count: number;
        last_event_type: string | null;
        last_event_bridge_id: string | null;
        last_event_at: string | null;
        diagnosis: string;
      }
    >
  >({});

  const [showNewDirectMsg, setShowNewDirectMsg] = useState(false);
  const [contacts, setContacts] = useState<
    Array<{
      contact_id: string | null;
      lead_id: string | null;
      name: string;
      company_name: string;
      phone: string;
      consent_status: 'pendente' | 'autorizado' | 'revogado';
      conversation_id: string | null;
      suppressed: boolean;
    }>
  >([]);
  const [directForm, setDirectForm] = useState({
    targetMode: 'phone' as 'phone' | 'contact',
    to_phone: '',
    selectedPhoneKey: '',
    bridge_id: '',
    text: '',
    authorize_contact: true,
  });
  const [sendingDirect, setSendingDirect] = useState(false);

  const activeConv =
    conversations.find((c) => c.id === activeId) ||
    (loadedConversation &&
    (loadedConversation.id === activeId ||
      conversations.some((c) => c.id === loadedConversation.id))
      ? loadedConversation
      : null) ||
    (activeId && loadedConversation ? loadedConversation : null);

  const selectConversation = (conv: Conversation) => {
    setError((prev) => (prev && /conversa n[ãa]o encontrada/i.test(prev) ? null : prev));
    setLoadedConversation(conv);
    setActiveId(conv.id);
  };

  const loadList = (nextFilter = filter, nextSearch = searchTerm, silent = false) => {
    const seq = ++listReqSeqRef.current;
    const params = new URLSearchParams();
    if (nextFilter !== 'todas') params.set('filter', nextFilter);
    if (nextSearch.trim()) params.set('search', nextSearch.trim());
    const qs = params.toString() ? `?${params.toString()}` : '';
    apiRequest<{
      conversations: Conversation[];
      whatsapp_configured: boolean;
      sales_stages?: string[];
      ai_providers?: typeof aiProviders;
    }>(`/api/conversations${qs}`)
      .then((res) => {
        if (seq !== listReqSeqRef.current) return;
        const rawIncoming = Array.isArray(res.conversations) ? res.conversations : [];
        const incoming =
          !nextSearch.trim() && nextFilter === 'todas'
            ? mergeWithRecentLocalConversations(rawIncoming)
            : rawIncoming;
        conversationsRef.current = incoming;
        setConversations(incoming);
        setWaConfigured(res.whatsapp_configured);
        if (res.sales_stages) setSalesStages(res.sales_stages);
        if (Array.isArray(res.ai_providers) && res.ai_providers.length > 0) {
          setAiProviders(res.ai_providers);
        }
        setLoadedConversation((prev) => {
          if (!prev) return prev;
          const fresh = incoming.find((c) => c.id === prev.id);
          return fresh || prev;
        });
        if (!activeId && incoming.length > 0) {
          setActiveId(incoming[0].id);
        }
      })
      .catch((err: unknown) => {
        if (seq !== listReqSeqRef.current) return;
        if (!silent) setError(err instanceof Error ? err.message : 'Erro ao listar conversas.');
      });
  };

  const loadThread = (id: string, silent = false) => {
    const seq = ++threadReqSeqRef.current;
    apiRequest<{
      conversation: Conversation;
      lead: Lead | null;
      demo: Demonstration | null;
      proposal: Proposal | null;
      messages: Message[];
      follow_ups: SalesFollowUp[];
    }>(`/api/conversations/${encodeURIComponent(id)}/messages`)
      .then((res) => {
        if (seq !== threadReqSeqRef.current) return;
        if (res.conversation) {
          setLoadedConversation(res.conversation);
          setConversations((prev) => {
            const exists = prev.some((c) => c.id === res.conversation.id);
            if (!exists && !searchTerm.trim() && filter === 'todas') {
              const updated = [res.conversation, ...prev];
              conversationsRef.current = updated;
              return updated;
            }
            return prev.map((c) => (c.id === res.conversation.id ? res.conversation : c));
          });
          if (
            res.conversation.id !== id &&
            conversationsRef.current.some((c) => c.id === res.conversation.id)
          ) {
            setActiveId(res.conversation.id);
          }
        }
        setError((prev) => (prev && /conversa n[ãa]o encontrada/i.test(prev) ? null : prev));
        const resolvedConvId = res.conversation?.id || id;
        setMessages(mergeWithRecentLocalMessages(resolvedConvId, Array.isArray(res.messages) ? res.messages : []));
        setActiveLead(res.lead);
        setActiveDemo(res.demo);
        setActiveProposal(res.proposal);
        setFollowUps(res.follow_ups || []);
      })
      .catch((err: unknown) => {
        if (seq !== threadReqSeqRef.current) return;
        const msg = err instanceof Error ? err.message : 'Erro ao carregar conversa.';
        if (!silent && /conversa n[ãa]o encontrada/i.test(msg)) {
          // Mantém conversa recém-criada em tela enquanto a persistência sincroniza
          if (recentLocalConversationsRef.current[id]) {
            return;
          }
          setError(msg);
          return;
        }
        if (!silent) setError(msg);
      });
  };

  const loadConnections = () => {
    apiRequest<{
      connections: WhatsAppConnection[];
      webhook_url: string;
      env_status?: { whatsapp_configured?: boolean };
    }>('/api/whatsapp/connections')
      .then((res) => {
        setConnections(res.connections);
        setWebhookUrl(res.webhook_url);
        if (typeof res.env_status?.whatsapp_configured === 'boolean') {
          setWaConfigured(res.env_status.whatsapp_configured);
        }
      })
      .catch(() => {});
  };

  const loadBridges = (forceSync = false) => {
    apiRequest<{
      ably_configured: boolean;
      webhook_secret_configured: boolean;
      default_bridge_id: string;
      default_command_channel: string;
      default_event_channel: string;
      events_webhook_url: string;
      bridges: WhatsAppBridge[];
      recent_commands: WhatsAppCommand[];
      online_count?: number;
    }>(`/api/integrations/whatsapp/bridges${forceSync ? '?sync=1' : ''}`)
      .then((res) => {
        setBridges(res.bridges || []);
        setBridgeCommands(res.recent_commands || []);
        if ((res.online_count || 0) > 0 || (res.ably_configured && res.webhook_secret_configured)) {
          setWaConfigured(true);
        }
        setBridgeConfigStatus({
          ably_configured: res.ably_configured,
          webhook_secret_configured: res.webhook_secret_configured,
          default_bridge_id: res.default_bridge_id,
          default_command_channel: res.default_command_channel,
          default_event_channel: res.default_event_channel,
          events_webhook_url: res.events_webhook_url || '/api/integrations/whatsapp/events',
        });
      })
      .catch(() => {});
  };

  const loadBridgeConfig = () => {
    apiRequest<NonNullable<typeof bridgeEnvConfig>>('/api/integrations/whatsapp/bridge-config')
      .then((res) => {
        setBridgeEnvConfig(res);
        setBridgeEnvForbidden(false);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : '';
        if (/administrador/i.test(msg)) setBridgeEnvForbidden(true);
      });
  };

  const loadContacts = (q = '') => {
    const qs = q.trim() ? `?search=${encodeURIComponent(q.trim())}` : '';
    apiRequest<{ contacts: typeof contacts }>(`/api/integrations/whatsapp/contacts${qs}`)
      .then((res) => setContacts(res.contacts || []))
      .catch(() => {});
  };

  const loadTemplates = () => {
    apiRequest<{ templates: WhatsAppTemplate[]; stages?: TemplateStageMeta[] }>('/api/whatsapp/templates')
      .then((res) => {
        setTemplates(res.templates || []);
        if (res.stages && res.stages.length > 0) setTemplateStages(res.stages);
      })
      .catch(() => {});
  };

  const loadAllFollowUps = () => {
    apiRequest<{ follow_ups: SalesFollowUp[] }>('/api/follow-ups')
      .then((res) => setAllFollowUps(res.follow_ups || []))
      .catch(() => {});
  };

  useEffect(() => {
    loadList();
    loadConnections();
    loadBridges(true);
    loadBridgeConfig();
    loadContacts();
    loadTemplates();
    if (mode === 'conversations') {
      loadAllFollowUps();
    }
  }, [mode]);

  useEffect(() => {
    if (!initialConversation || mode !== 'conversations') return;
    rememberLocalConversation(initialConversation);
    setTab('inbox');
    setFilter('todas');
    setOwnerFilter('todos');
    setSearchTerm('');
    setError(null);
    setConversations((prev) => {
      const next = [initialConversation, ...prev.filter((c) => c.id !== initialConversation.id)];
      conversationsRef.current = next;
      return next;
    });
    setLoadedConversation(initialConversation);
    setActiveId(initialConversation.id);
    loadThread(initialConversation.id);
    onInitialConversationConsumed?.();
  }, [initialConversation, mode]);

  useEffect(() => {
    if (!activeId) return;
    if (skipNextThreadLoadIdRef.current === activeId) {
      skipNextThreadLoadIdRef.current = null;
      return;
    }
    loadThread(activeId);
  }, [activeId]);

  // Atualização em tempo real sem recarregar a página inteira (Inbox e Bridge)
  useEffect(() => {
    if (tab !== 'inbox') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      loadList(filter, searchTerm, true);
      if (activeId) loadThread(activeId, true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [tab, filter, searchTerm, activeId]);

  // Atualiza estado automaticamente na aba Conexão & Bridge
  useEffect(() => {
    if (tab !== 'connection') return;
    const waitingQr = connections.some((c) => c.status === 'aguardando_qr' || c.status === 'reconectando');
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (waitingQr) loadConnections();
      loadBridges();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [tab, connections]);

  const handleFilterChange = (f: typeof filter) => {
    setFilter(f);
    loadList(f, searchTerm);
  };

  const handleSearchChange = (val: string) => {
    setSearchTerm(val);
    loadList(filter, val, true);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !draft.trim() || sendingRef.current) return;
    sendingRef.current = true;
    setError(null);
    setFeedback(null);
    setSending(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'AgenciaDigitalIA',
      };
      const tok = getAuthToken();
      if (tok) headers.Authorization = `Bearer ${tok}`;

      const response = await fetch(`/api/conversations/${encodeURIComponent(activeId)}/messages`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({
          body: draft.trim(),
          sender_type: 'human',
          message_type: messageType,
          ...(mediaUrl.trim() && (messageType === 'image' || messageType === 'document') ? { media_url: mediaUrl.trim() } : {}),
          ...(templateName.trim() && messageType === 'template' ? { template_name: templateName.trim() } : {}),
        }),
      });
      const res = (await response.json().catch(() => ({}))) as {
        message?: Message;
        conversation?: Conversation;
        external_api_sent?: boolean;
        warning?: string | null;
        error?: string | null;
      };

      if (!response.ok && response.status !== 502) {
        throw new ApiError(res.error || `Envio bloqueado (HTTP ${response.status}).`, response.status);
      }

      setDraft('');
      setMediaUrl('');
      if (res.warning) {
        setFeedback(res.warning);
      } else if (response.status === 502) {
        setFeedback('Mensagem registrada no histórico, mas houve falha no envio externo. Verifique a conexão do Bridge.');
      }
      if (res.message) {
        rememberLocalMessage(activeId, res.message);
        setMessages((prev) => upsertMessageInList(prev, res.message!));
      }
      if (res.conversation) {
        rememberLocalConversation(res.conversation);
        setLoadedConversation(res.conversation);
        setConversations((prev) => {
          const updated = [res.conversation!, ...prev.filter((c) => c.id !== res.conversation!.id)];
          conversationsRef.current = updated;
          return updated;
        });
      }
      window.setTimeout(() => {
        loadThread(activeId, true);
        loadList(filter, searchTerm, true);
      }, 450);
      loadBridges();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Envio bloqueado pelas regras de conformidade.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const applyCreatedConversation = (conv: Conversation, msg?: Message) => {
    const targetConvId = conv.id;
    rememberLocalConversation(conv);
    setLoadedConversation(conv);
    setConversations((prev) => {
      const updated = [conv, ...prev.filter((c) => c.id !== targetConvId)];
      conversationsRef.current = updated;
      return updated;
    });
    if (msg) {
      rememberLocalMessage(targetConvId, msg);
      setMessages((prev) =>
        activeId === targetConvId ? upsertMessageInList(prev, msg) : [msg],
      );
    }
    if (activeId !== targetConvId) {
      skipNextThreadLoadIdRef.current = targetConvId;
      setActiveId(targetConvId);
    }
    if (mode === 'conversations') {
      setTab('inbox');
      loadThread(targetConvId, true);
    }
  };

  const handleStartConversationOnly = async () => {
    const chosenContact =
      directForm.targetMode === 'contact'
        ? contacts.find((c) => c.phone === directForm.selectedPhoneKey)
        : undefined;
    if (directForm.targetMode === 'phone' && !directForm.to_phone.trim()) {
      setError('Informe o número com DDI + DDD (ex.: 5599999999999).');
      return;
    }
    if (directForm.targetMode === 'contact' && !chosenContact) {
      setError('Selecione um contato cadastrado no ERP.');
      return;
    }
    setError(null);
    setFeedback(null);
    setSendingDirect(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        created?: boolean;
        conversation: Conversation;
      }>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({
          ...(directForm.bridge_id ? { bridge_id: directForm.bridge_id } : {}),
          ...(chosenContact?.contact_id
            ? { contact_id: chosenContact.contact_id }
            : chosenContact?.lead_id
            ? { lead_id: chosenContact.lead_id }
            : { to_phone: directForm.to_phone.trim() }),
          authorize_contact: directForm.authorize_contact,
        }),
      });
      setDirectForm({ ...directForm, to_phone: '', text: '' });
      setShowNewDirectMsg(false);
      applyCreatedConversation(res.conversation);
      loadList(filter, searchTerm, true);
      loadContacts(contactSearch);
      setFeedback(
        res.created
          ? res.conversation.consent_status === 'autorizado'
            ? `Conversa iniciada e salva com ${res.conversation.lead_name}.`
            : `Conversa salva como "Aguardando autorização" para ${res.conversation.lead_name}. Registre consentimento antes de enviar.`
          : `Conversa já existente aberta para ${res.conversation.lead_name}.`,
      );
      if (mode === 'whatsapp' && res.conversation.id) {
        openConversationInModule(res.conversation.id);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível iniciar a conversa.');
    } finally {
      setSendingDirect(false);
    }
  };

  const handleDirectSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directForm.text.trim()) {
      await handleStartConversationOnly();
      return;
    }
    const chosenContact =
      directForm.targetMode === 'contact'
        ? contacts.find((c) => c.phone === directForm.selectedPhoneKey)
        : undefined;
    if (directForm.targetMode === 'phone' && !directForm.to_phone.trim()) {
      setError('Informe o número com DDI + DDD (ex.: 5599999999999).');
      return;
    }
    if (directForm.targetMode === 'contact' && !chosenContact) {
      setError('Selecione um contato cadastrado no ERP.');
      return;
    }
    if (sendingDirectRef.current) return;
    sendingDirectRef.current = true;
    setError(null);
    setFeedback(null);
    setSendingDirect(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'AgenciaDigitalIA',
      };
      const tok = getAuthToken();
      if (tok) headers.Authorization = `Bearer ${tok}`;

      const sendPayload = (includeConversationId: boolean) => ({
        ...(directForm.bridge_id ? { bridge_id: directForm.bridge_id } : {}),
        ...(includeConversationId && chosenContact?.conversation_id
          ? { conversation_id: chosenContact.conversation_id }
          : chosenContact?.contact_id
          ? { contact_id: chosenContact.contact_id }
          : chosenContact?.lead_id
          ? { lead_id: chosenContact.lead_id }
          : { to_phone: chosenContact?.phone || directForm.to_phone.trim() }),
        text: directForm.text.trim(),
        sender_type: 'human',
        authorize_contact: directForm.authorize_contact,
      });

      let response = await fetch('/api/integrations/whatsapp/send', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify(sendPayload(true)),
      });
      let res = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: Message;
        conversation?: Conversation;
        error?: string | null;
      };

      // Caso o conversation_id em cache do contato esteja desatualizado, tenta novamente via lead/contato/telefone
      if (
        response.status === 404 &&
        chosenContact?.conversation_id &&
        /conversa n[ãa]o encontrada/i.test(String(res.error || ''))
      ) {
        response = await fetch('/api/integrations/whatsapp/send', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(sendPayload(false)),
        });
        res = (await response.json().catch(() => ({}))) as typeof res;
      }

      if (!response.ok && response.status !== 502) {
        throw new ApiError(res.error || `Envio bloqueado (HTTP ${response.status}).`, response.status);
      }

      setDirectForm({ ...directForm, text: '', to_phone: '' });
      setShowNewDirectMsg(false);
      loadBridges();

      if (res.conversation?.id) {
        applyCreatedConversation(res.conversation, res.message);
      }
      loadList(filter, searchTerm, true);
      if (mode === 'whatsapp' && res.conversation?.id) {
        loadContacts(contactSearch);
      }

      if (response.ok && res.ok) {
        setFeedback('Conversa salva e comando de envio publicado no Bridge com sucesso.');
      } else {
        setFeedback(
          `Conversa e mensagem salvas no histórico, mas o envio no Bridge falhou: ${res.error || 'verifique se o Bridge está online.'}`,
        );
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao iniciar conversa ou enviar mensagem.');
    } finally {
      sendingDirectRef.current = false;
      setSendingDirect(false);
    }
  };

  const handleBridgeCommand = async (
    bridgeId: string,
    action: 'ping' | 'get_status' | 'reconnect' | 'request_qr',
  ) => {
    setBusyBridgeId(bridgeId);
    setError(null);
    setFeedback(null);
    try {
      const targetBridge = bridges.find((b) => b.bridge_id === bridgeId);
      if (action === 'reconnect' && targetBridge && targetBridge.metadata?.persistent_external === undefined) {
        await apiRequest(`/api/integrations/whatsapp/bridges/${encodeURIComponent(bridgeId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ persistent_external: true, heartbeat_ttl_sec: 1800 }),
        }).catch(() => {});
      }
      const res = await apiRequest<{ ok: boolean; error?: string; command?: WhatsAppCommand }>(
        `/api/integrations/whatsapp/bridges/${encodeURIComponent(bridgeId)}/command`,
        { method: 'POST', body: JSON.stringify({ action }) },
      );
      setFeedback(
        res.ok
          ? `Comando "${action}" enviado para o Bridge ${bridgeId} via Ably. Sincronizando resposta...`
          : res.error || `Falha ao enviar comando "${action}".`,
      );
      loadBridges(true);
      window.setTimeout(() => loadBridges(true), 1500);
      window.setTimeout(() => loadBridges(true), 4000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar comando ao Bridge.');
    } finally {
      setBusyBridgeId(null);
    }
  };

  const handleDiagnoseBridge = async (bridgeId: string) => {
    setDiagnosingBridgeId(bridgeId);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        diagnostic: (typeof bridgeDiagnostics)[string];
        bridge?: WhatsAppBridge;
      }>(`/api/integrations/whatsapp/bridges/${encodeURIComponent(bridgeId)}/diagnose`, {
        method: 'POST',
      });
      setBridgeDiagnostics((prev) => ({ ...prev, [bridgeId]: res.diagnostic }));
      if (res.diagnostic.ok) {
        setFeedback(res.diagnostic.diagnosis);
      } else {
        setError(res.diagnostic.diagnosis);
      }
      loadBridges(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao diagnosticar conexão do Bridge com o Ably.');
    } finally {
      setDiagnosingBridgeId(null);
    }
  };

  const handleToggleBridgePersistent = async (bridge: WhatsAppBridge) => {
    const currentlyPersistent = bridge.metadata?.persistent_external === true;
    const nextPersistent = !currentlyPersistent;
    setBusyBridgeId(bridge.bridge_id);
    setError(null);
    try {
      await apiRequest(`/api/integrations/whatsapp/bridges/${encodeURIComponent(bridge.bridge_id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          persistent_external: nextPersistent,
          heartbeat_ttl_sec: nextPersistent ? 1800 : 120,
        }),
      });
      setFeedback(
        nextPersistent
          ? `Conexão persistente ativada para ${bridge.bridge_id}: o estado conectado não cairá ao mudar de tela.`
          : `Modo heartbeat temporário (120s) ativado para ${bridge.bridge_id}.`,
      );
      loadBridges(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar modo persistente do Bridge.');
    } finally {
      setBusyBridgeId(null);
    }
  };

  const handleSaveBridge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bridgeForm.bridge_id.trim()) return;
    setSavingBridge(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/integrations/whatsapp/bridges', {
        method: 'POST',
        body: JSON.stringify(bridgeForm),
      });
      setFeedback(`Bridge "${bridgeForm.bridge_id.trim()}" salvo no ERP.`);
      setBridgeForm({
        bridge_id: '',
        name: '',
        command_channel: '',
        event_channel: '',
        heartbeat_ttl_sec: 1800,
        persistent_external: true,
      });
      setShowBridgeForm(false);
      loadBridges(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar Bridge.');
    } finally {
      setSavingBridge(false);
    }
  };

  const handleRetryCommand = async (commandId: string) => {
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; error?: string }>(
        `/api/integrations/whatsapp/commands/${encodeURIComponent(commandId)}/retry`,
        { method: 'POST' },
      );
      setFeedback(res.ok ? 'Comando republicado no canal Ably.' : res.error || 'Falha no reenvio.');
      loadBridges();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao reenviar comando.');
    }
  };

  const handleSaveBridgeEnvConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const entries = Object.entries(bridgeEnvDrafts).filter(([, v]) => v.trim() !== '');
    if (entries.length === 0) {
      setError('Preencha ao menos a chave Ably ou um campo do Bridge antes de salvar no banco.');
      return;
    }
    setSavingBridgeEnv(true);
    setError(null);
    setFeedback(null);
    try {
      const values: Record<string, string> = {};
      for (const [k, v] of entries) values[k] = v.trim();
      const res = await apiRequest<{
        updated_keys: string[];
        supabase_saved: boolean;
        warning: string | null;
        config: NonNullable<typeof bridgeEnvConfig>;
        ably_test?: { ok: boolean; message: string } | null;
      }>('/api/integrations/whatsapp/bridge-config', {
        method: 'PUT',
        body: JSON.stringify({ values, test_after_save: Boolean(values.ABLY_API_KEY) }),
      });
      setBridgeEnvConfig(res.config);
      setBridgeEnvDrafts({});
      loadBridges();
      const parts = [
        `${res.updated_keys.length} configuração(ões) Ably/Bridge salva(s) ${res.supabase_saved ? 'no Supabase PostgreSQL' : 'no banco local'}.`,
      ];
      if (res.ably_test) parts.push(res.ably_test.message);
      if (res.warning) parts.push(res.warning);
      setFeedback(parts.join(' '));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configuração Ably no banco.');
    } finally {
      setSavingBridgeEnv(false);
    }
  };

  const handleRemoveBridgeEnvKey = async (key: string) => {
    setBusyEnvKey(key);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ warning: string | null; config: NonNullable<typeof bridgeEnvConfig> }>(
        `/api/integrations/whatsapp/bridge-config/${encodeURIComponent(key)}`,
        { method: 'DELETE' },
      );
      setBridgeEnvConfig(res.config);
      loadBridges();
      setFeedback(res.warning || `Credencial ${key} removida do banco de dados.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao remover credencial do banco.');
    } finally {
      setBusyEnvKey(null);
    }
  };

  const handleTestAbly = async () => {
    setTestingAbly(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/integrations/whatsapp/ably-test', {
        method: 'POST',
      });
      setFeedback(res.message);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao testar a chave Ably.');
    } finally {
      setTestingAbly(false);
    }
  };

  const handleAiSuggest = async () => {
    if (!activeConv) return;
    setError(null);
    setAiDrafting(true);
    try {
      const selectedProvider = activeConv.ai_provider || 'auto';
      const res = await apiRequest<{ text: string; provider?: string; model?: string }>('/api/ai/execute', {
        method: 'POST',
        body: JSON.stringify({
          task_type: 'resposta_agente',
          lead_id: activeConv.lead_id || undefined,
          enable_tools: true,
          provider: selectedProvider,
          model: selectedProvider !== 'auto' ? activeConv.ai_model || undefined : undefined,
          prompt: `Sugira a próxima resposta curta, natural e educada para o cliente na etapa "${activeConv.sales_stage}". Última mensagem: "${activeConv.last_message_preview}". Consulte preços ou demo real se necessário.`,
        }),
      });
      setDraft(res.text);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao gerar resposta com IA.');
    } finally {
      setAiDrafting(false);
    }
  };

  const updateConv = async (patch: Record<string, unknown>) => {
    if (!activeId) return;
    setError(null);
    try {
      await apiRequest(`/api/conversations/${activeId}/status`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      loadList();
      loadThread(activeId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar conversa.');
    }
  };

  const handleCreateConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setCreatingConn(true);
    try {
      const res = await apiRequest<{
        connection: WhatsAppConnection;
        init?: { ok: boolean; message: string };
      }>('/api/whatsapp/connections', { method: 'POST', body: JSON.stringify(connForm) });
      const prevMode = connForm.connection_mode;
      setConnForm({
        business_name: '',
        instance_name: '',
        phone_number: '',
        connection_mode: prevMode,
        evolution_api_url: '',
        auto_reconnect: true,
        always_online: true,
      });
      setFeedback(
        res.init?.message ||
          `Instância ${prevMode === 'baileys' ? 'Baileys' : 'Evolution API'} criada.`,
      );
      loadConnections();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar instância WhatsApp.');
    } finally {
      setCreatingConn(false);
    }
  };

  const handleRequestPairingCode = async (connId: string) => {
    const phone = (pairingPhones[connId] || '').trim();
    if (!phone) {
      setError('Informe o número do WhatsApp com DDI e DDD (ex.: 5599981234567).');
      return;
    }
    setBusyConnId(connId);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ message?: string; pairingCode?: string }>(
        `/api/whatsapp/connections/${connId}/pairing-code`,
        { method: 'POST', body: JSON.stringify({ phone_number: phone }) },
      );
      if (res.message) setFeedback(res.message);
      loadConnections();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao gerar código de pareamento.');
    } finally {
      setBusyConnId(null);
    }
  };

  const handleConnAction = async (
    connId: string,
    action: 'qrcode' | 'status' | 'reconnect' | 'logout',
  ) => {
    setBusyConnId(connId);
    setError(null);
    setFeedback(null);
    try {
      const endpoint = `/api/whatsapp/connections/${connId}/${action}`;
      const method = action === 'qrcode' || action === 'status' ? 'GET' : 'POST';
      const res = await apiRequest<{ message?: string }>(endpoint, { method });
      if (res.message) setFeedback(res.message);
      loadConnections();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha na operação com a instância WhatsApp.');
      loadConnections();
    } finally {
      setBusyConnId(null);
    }
  };

  const handleTogglePersistence = async (
    conn: WhatsAppConnection,
    field: 'auto_reconnect' | 'always_online',
  ) => {
    setBusyConnId(conn.id);
    setError(null);
    try {
      await apiRequest(`/api/whatsapp/connections/${conn.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: !conn[field] }),
      });
      loadConnections();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar persistência da sessão.');
    } finally {
      setBusyConnId(null);
    }
  };

  const handleCreateFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv?.lead_id) return;
    setError(null);
    try {
      const scheduled_for = new Date(Date.now() + fuForm.hours * 3_600_000).toISOString();
      await apiRequest('/api/follow-ups', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: activeConv.lead_id,
          conversation_id: activeConv.id,
          follow_up_type: fuForm.follow_up_type,
          scheduled_for,
          message_hint: fuForm.hint,
        }),
      });
      setFuForm({ ...fuForm, hint: '' });
      setFeedback('Follow-up registrado respeitando consentimento e janela de atendimento.');
      loadThread(activeConv.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao agendar acompanhamento.');
    }
  };

  const resetTplForm = () => {
    setEditingTplId(null);
    setTplForm({
      label: '',
      name: '',
      stage: 'identificacao',
      stage_order: 1,
      category: 'UTILITY',
      active_for_agent: true,
      body_text: '',
    });
  };

  const handleStartEditTemplate = (tpl: WhatsAppTemplate) => {
    const stageMeta = templateStages.find((s) => s.id === tpl.stage);
    setEditingTplId(tpl.id);
    setConfirmDeleteTplId(null);
    setError(null);
    setTplForm({
      label: tpl.label || tpl.name.replace(/_/g, ' '),
      name: tpl.name,
      stage: tpl.stage || 'apresentacao',
      stage_order: tpl.stage_order || stageMeta?.order || 3,
      category: tpl.category,
      active_for_agent: tpl.active_for_agent !== false,
      body_text: tpl.body_text,
    });
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSavingTpl(true);
    try {
      const payload = {
        label: tplForm.label.trim() || undefined,
        name: tplForm.name.trim() || undefined,
        stage: tplForm.stage,
        stage_order: Number(tplForm.stage_order) || 1,
        category: tplForm.category,
        active_for_agent: tplForm.active_for_agent,
        body_text: tplForm.body_text.trim(),
      };
      if (editingTplId) {
        await apiRequest(`/api/whatsapp/templates/${editingTplId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setFeedback('Resposta rápida atualizada. O agente comercial já seguirá este novo padrão.');
      } else {
        await apiRequest('/api/whatsapp/templates', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback('Resposta rápida criada e adicionada ao padrão do agente comercial.');
      }
      resetTplForm();
      loadTemplates();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar resposta rápida.');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleToggleTemplateAgent = async (tpl: WhatsAppTemplate) => {
    setError(null);
    try {
      await apiRequest(`/api/whatsapp/templates/${tpl.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active_for_agent: tpl.active_for_agent === false }),
      });
      loadTemplates();
      setFeedback(
        tpl.active_for_agent === false
          ? `"${tpl.label || tpl.name}" ativada para o agente comercial.`
          : `"${tpl.label || tpl.name}" mantida apenas para uso manual.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao alterar status no agente.');
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    setError(null);
    try {
      await apiRequest(`/api/whatsapp/templates/${id}`, { method: 'DELETE' });
      setConfirmDeleteTplId(null);
      if (editingTplId === id) resetTplForm();
      setFeedback('Resposta rápida excluída.');
      loadTemplates();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir resposta rápida.');
    }
  };

  const handleSeedPlaybook = async () => {
    setError(null);
    setFeedback(null);
    setSeedingPlaybook(true);
    try {
      const res = await apiRequest<{ added_count: number; templates: WhatsAppTemplate[] }>(
        '/api/whatsapp/templates/seed-playbook',
        { method: 'POST' },
      );
      setTemplates(res.templates || []);
      setFeedback(
        res.added_count > 0
          ? `${res.added_count} etapa(s) padrão adicionada(s) sem sobrescrever suas respostas existentes.`
          : 'Todas as etapas padrão do roteiro comercial já estão preenchidas.',
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar roteiro comercial padrão.');
    } finally {
      setSeedingPlaybook(false);
    }
  };

  const applyTemplateToComposer = (tplId: string) => {
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl) return;
    const company = activeLead?.company_name || activeConv?.lead_name || '';
    const city = activeLead ? `${activeLead.city}/${activeLead.state}` : '';
    const niche = activeLead?.niche || activeConv?.niche || '';
    const demoUrl = activeDemo
      ? /^https?:\/\//i.test(activeDemo.public_url)
        ? activeDemo.public_url
        : `${window.location.origin}${activeDemo.public_url}`
      : '';
    const proposalVal = activeProposal ? formatBRL(activeProposal.total_initial || activeProposal.setup_fee) : '';
    const hostingVal = activeProposal ? formatBRL(activeProposal.hosting_fee) : '';
    let filled = tpl.body_text;
    if (company) filled = filled.replaceAll('{{empresa}}', company).replaceAll('{{2}}', company);
    if (city) filled = filled.replaceAll('{{cidade}}', city);
    if (niche) filled = filled.replaceAll('{{nicho}}', niche);
    if (demoUrl) filled = filled.replaceAll('{{link_demo}}', demoUrl);
    if (proposalVal) filled = filled.replaceAll('{{valor_inicial}}', proposalVal);
    if (hostingVal) filled = filled.replaceAll('{{valor_mensal}}', hostingVal);
    setDraft(filled);
  };

  const openConversationInModule = (conversationId: string) => {
    try {
      window.sessionStorage.setItem('agencia_wa_active_conv_conversations', conversationId);
      window.sessionStorage.setItem('agencia_wa_tab_conversations', 'inbox');
    } catch {
      // ignora
    }
    if (mode === 'conversations') {
      setActiveId(conversationId);
      setTab('inbox');
      return;
    }
    onNavigate?.('conversations');
  };

  const onlineBridgesCount = bridges.filter((b) => b.status === 'online').length;
  const activeConnectionsCount = connections.filter((c) => c.status === 'conectado').length;
  const failedCommandsCount = bridgeCommands.filter((c) => c.status === 'falha').length;
  const activeTemplatesCount = templates.filter((t) => t.active_for_agent !== false).length;

  const unreadCount = conversations.filter((c) => (c.unread_count || 0) > 0).length;
  const aiActiveCount = conversations.filter((c) => c.status === 'ia_ativa').length;
  const humanActiveCount = conversations.filter((c) => c.status === 'humano').length;
  const awaitingCount = conversations.filter((c) => c.status === 'aguardando_autorizacao' || c.status === 'pausada').length;
  const pendingFollowUpsCount = allFollowUps.filter((f) => f.status === 'agendado').length;

  const filteredConversations = conversations.filter((conv) => {
    if (ownerFilter === 'ia_ativa') return conv.status === 'ia_ativa';
    if (ownerFilter === 'humano') return conv.status === 'humano';
    return true;
  });

  const filteredContacts = contacts.filter((c) => {
    if (contactFilter === 'autorizado' && c.consent_status !== 'autorizado') return false;
    if (contactFilter === 'com_conversa' && !c.conversation_id) return false;
    if (contactFilter === 'opt_out' && !c.suppressed) return false;
    const q = contactSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (c.company_name || '').toLowerCase().includes(q) ||
      (c.name || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q)
    );
  });

  const headerTabs =
    mode === 'whatsapp'
      ? [
          { id: 'connection' as const, label: 'Conexão & Bridge' },
          { id: 'contacts' as const, label: 'Contatos & Disparo' },
          { id: 'templates' as const, label: 'Respostas rápidas' },
        ]
      : [
          { id: 'inbox' as const, label: 'Caixa de entrada' },
          { id: 'queue' as const, label: 'Fila & Follow-ups' },
        ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            {mode === 'whatsapp' ? 'Central de WhatsApp' : 'Central de conversas'}
          </h1>
          <p className="text-sm text-slate-400">
            {mode === 'whatsapp'
              ? 'Infraestrutura do canal: Bridge Local Windows (Baileys + Ably), instâncias Evolution API, contatos sincronizados e respostas rápidas.'
              : 'Atendimento ao vivo integrado ao CRM: histórico unificado, alternância IA/humano, fila prioritária e follow-ups comerciais.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'conversations' && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('whatsapp')}
              className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-slate-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Configurar WhatsApp
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowNewDirectMsg((v) => !v);
              loadContacts();
            }}
            className="px-3 py-1.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {mode === 'whatsapp' ? 'Disparo direto' : 'Nova mensagem'}
          </button>
          <div className="inline-flex p-1 rounded-lg bg-[#0E1117] border border-white/[0.07]">
            {headerTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id === 'contacts') loadContacts(contactSearch);
                  if (t.id === 'queue') {
                    loadList(filter, searchTerm, true);
                    loadAllFollowUps();
                  }
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                  tab === t.id ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Painel de resumo exclusivo de cada módulo */}
      {mode === 'whatsapp' ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Bridges online</div>
            <div className="text-lg font-mono font-semibold text-white mt-0.5 tabular-nums">
              {onlineBridgesCount}/{bridges.length}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Instâncias ativas</div>
            <div className="text-lg font-mono font-semibold text-white mt-0.5 tabular-nums">
              {activeConnectionsCount}/{connections.length}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Comandos (falhas)</div>
            <div className={`text-lg font-mono font-semibold mt-0.5 tabular-nums ${failedCommandsCount > 0 ? 'text-amber-300' : 'text-white'}`}>
              {bridgeCommands.length} ({failedCommandsCount})
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Contatos sincronizados</div>
            <div className="text-lg font-mono font-semibold text-white mt-0.5 tabular-nums">
              {contacts.length}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07] col-span-2 lg:col-span-1">
            <div className="text-[11px] text-slate-400">Respostas rápidas IA</div>
            <div className="text-lg font-mono font-semibold text-[#8FA3FF] mt-0.5 tabular-nums">
              {activeTemplatesCount}/{templates.length}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Conversas abertas</div>
            <div className="text-lg font-mono font-semibold text-white mt-0.5 tabular-nums">
              {conversations.length}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Não lidas</div>
            <div className={`text-lg font-mono font-semibold mt-0.5 tabular-nums ${unreadCount > 0 ? 'text-[#8FA3FF]' : 'text-white'}`}>
              {unreadCount}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Com IA ativa</div>
            <div className="text-lg font-mono font-semibold text-emerald-300 mt-0.5 tabular-nums">
              {aiActiveCount}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Humano / Aguardando</div>
            <div className="text-lg font-mono font-semibold text-white mt-0.5 tabular-nums">
              {humanActiveCount} / {awaitingCount}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07] col-span-2 lg:col-span-1">
            <div className="text-[11px] text-slate-400">Follow-ups pendentes</div>
            <div className={`text-lg font-mono font-semibold mt-0.5 tabular-nums ${pendingFollowUpsCount > 0 ? 'text-amber-300' : 'text-white'}`}>
              {pendingFollowUpsCount}
            </div>
          </div>
        </div>
      )}

      {!waConfigured && (
        <div className="p-4 rounded-xl bg-amber-500/8 border border-amber-500/20 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {mode === 'whatsapp' ? (
                <>
                  Conecte seu <strong>Bridge Local Windows (Baileys + Ably)</strong> na aba <strong>Conexão &amp; Bridge</strong> ou configure <span className="font-mono">ABLY_API_KEY</span> e <span className="font-mono">WHATSAPP_BRIDGE_WEBHOOK_SECRET</span> (ou Evolution API).
                </>
              ) : (
                <>
                  Nenhum canal WhatsApp conectado no momento. Configure o <strong>Bridge Local Windows</strong> ou <strong>Evolution API</strong> no módulo <strong>WhatsApp</strong> para enviar e receber mensagens em tempo real.
                </>
              )}
            </span>
          </div>
          {mode === 'conversations' && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('whatsapp')}
              className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 text-[11px] font-medium cursor-pointer whitespace-nowrap"
            >
              Abrir módulo WhatsApp
            </button>
          )}
        </div>
      )}

      {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">{error}</div>}
      {feedback && <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">{feedback}</div>}

      {showNewDirectMsg && (
        <form onSubmit={handleDirectSend} className="p-5 rounded-xl bg-[#0E1117] border border-[#4F6BFF]/35 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Phone className="w-4 h-4 text-[#8FA3FF]" />
              Enviar mensagem para número ou contato cadastrado
            </div>
            <button
              type="button"
              onClick={() => setShowNewDirectMsg(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Destinatário</label>
              <select
                value={directForm.targetMode}
                onChange={(e) => setDirectForm({ ...directForm, targetMode: e.target.value as 'phone' | 'contact' })}
                className="w-full h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
              >
                <option value="phone">Informar número (DDI + DDD)</option>
                <option value="contact">Contato / Lead do ERP</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">
                {directForm.targetMode === 'phone' ? 'Número WhatsApp *' : 'Selecionar contato *'}
              </label>
              {directForm.targetMode === 'phone' ? (
                <input
                  value={directForm.to_phone}
                  onChange={(e) => setDirectForm({ ...directForm, to_phone: e.target.value })}
                  placeholder="5599999999999"
                  className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-xs text-white"
                />
              ) : (
                <select
                  value={directForm.selectedPhoneKey}
                  onChange={(e) => setDirectForm({ ...directForm, selectedPhoneKey: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
                >
                  <option value="">Selecione um contato ({contacts.length})...</option>
                  {contacts.map((c) => (
                    <option key={c.phone} value={c.phone} disabled={c.suppressed}>
                      {c.company_name} ({c.phone}) {c.suppressed ? '[Opt-out]' : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Bridge de envio</label>
              <select
                value={directForm.bridge_id}
                onChange={(e) => setDirectForm({ ...directForm, bridge_id: e.target.value })}
                className="w-full h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
              >
                <option value="">Automático ({bridgeConfigStatus.default_bridge_id})</option>
                {bridges.map((b) => (
                  <option key={b.bridge_id} value={b.bridge_id}>
                    {b.name} ({b.bridge_id} · {b.status})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={directForm.text}
              onChange={(e) => setDirectForm({ ...directForm, text: e.target.value })}
              placeholder="Mensagem opcional (deixe em branco para apenas iniciar e salvar a conversa)..."
              className="flex-1 h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
            />
            <button
              type="button"
              disabled={sendingDirect}
              onClick={handleStartConversationOnly}
              className="px-3.5 h-10 rounded-lg bg-white/[0.06] hover:bg-white/[0.10] border border-white/[0.10] disabled:opacity-50 text-slate-100 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              Apenas iniciar
            </button>
            <button
              type="submit"
              disabled={sendingDirect}
              className="px-4 h-10 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {sendingDirect ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Enviar pelo Bridge
            </button>
          </div>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={directForm.authorize_contact}
                onChange={(e) => setDirectForm({ ...directForm, authorize_contact: e.target.checked })}
              />
              Registrar autorização comercial para este contato manual (respeitando bloqueio de opt-out/supressão).
            </label>
            <p className="text-[11px] text-slate-500">
              Regras: <strong className="text-slate-300">Permitido</strong> iniciar conversa com novos números e leads autorizados (ou com a autorização marcada acima). <strong className="text-slate-300">Bloqueado</strong> para opt-out, lista de supressão e consentimento revogado. Mesmo se o Bridge estiver offline, a conversa e a mensagem ficam salvas no histórico.
            </p>
          </div>
        </form>
      )}

      {tab === 'inbox' && (
        <div className="grid lg:grid-cols-12 rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden min-h-[600px]">
          {/* Coluna Esquerda: Busca + Filtros + Lista */}
          <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-white/[0.07] flex flex-col">
            <div className="p-2.5 border-b border-white/[0.06] space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={searchTerm}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  placeholder="Buscar nome ou telefone..."
                  className="w-full h-8 pl-8 pr-2.5 rounded-md bg-[#08090C] border border-white/[0.08] text-[11px] text-white placeholder:text-slate-500"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {[
                  { id: 'todas', label: 'Todas' },
                  { id: 'nao_lidas', label: 'Não lidas' },
                  { id: 'em_atendimento', label: 'Atendimento' },
                  { id: 'aguardando_resposta', label: 'Aguardando' },
                  { id: 'finalizadas', label: 'Finalizadas' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => handleFilterChange(f.id as typeof filter)}
                    className={`px-2 py-1 rounded text-[11px] cursor-pointer ${
                      filter === f.id ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1 pt-1 border-t border-white/[0.05]">
                {[
                  { id: 'todos', label: 'Todos' },
                  { id: 'ia_ativa', label: 'IA ativa' },
                  { id: 'humano', label: 'Humano' },
                ].map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => setOwnerFilter(o.id as typeof ownerFilter)}
                    className={`px-2 py-0.5 rounded text-[10px] cursor-pointer ${
                      ownerFilter === o.id ? 'bg-white/[0.12] text-white' : 'text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="divide-y divide-white/[0.05] max-h-[540px] overflow-y-auto">
              {filteredConversations.length === 0 ? (
                <div className="p-6 text-xs text-slate-500 text-center">Nenhuma conversa neste filtro.</div>
              ) : (
                filteredConversations.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => selectConversation(conv)}
                    className={`w-full text-left p-4 space-y-1 transition-colors cursor-pointer ${
                      conv.id === activeConv?.id ? 'bg-[#4F6BFF]/12' : 'hover:bg-white/[0.02]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white truncate">{conv.lead_name}</span>
                      <span className="text-[10px] font-mono text-slate-500 shrink-0">
                        {conv.status === 'ia_ativa' ? 'IA' : conv.status === 'humano' ? 'Humano' : conv.status === 'opt_out' ? 'Opt-out' : conv.status}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">{conv.whatsapp}</div>
                    <p className="text-[11px] text-slate-400 line-clamp-2">{conv.last_message_preview}</p>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Coluna Central: Thread + Controles */}
          <div className="lg:col-span-6 flex flex-col border-b lg:border-b-0 lg:border-r border-white/[0.07]">
            {activeConv ? (
              <>
                <div className="px-4 py-3 border-b border-white/[0.07] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white">{activeConv.lead_name}</div>
                      <div className="text-[11px] text-slate-400">
                        {activeConv.status === 'ia_ativa'
                          ? `Atendimento por ${
                              !activeConv.ai_provider || activeConv.ai_provider === 'auto'
                                ? 'IA (Automático)'
                                : activeConv.ai_provider === 'gemini'
                                  ? 'Gemini'
                                  : activeConv.ai_provider === 'nvidia'
                                    ? 'NVIDIA NIM'
                                    : 'GLM Z.AI'
                            }`
                          : activeConv.status === 'humano'
                            ? 'Atendimento humano'
                            : activeConv.status}{' '}
                        · Consentimento: {activeConv.consent_status}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateConv({ status: activeConv.status === 'ia_ativa' ? 'humano' : 'ia_ativa' })}
                        className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.10] text-[11px] text-slate-200 cursor-pointer inline-flex items-center gap-1"
                      >
                        {activeConv.status === 'ia_ativa' ? <UserRound className="w-3 h-3" /> : <Bot className="w-3 h-3" />}
                        {activeConv.status === 'ia_ativa' ? 'Assumir' : 'Devolver ao agente'}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateConv({ auto_messages_paused: !activeConv.auto_messages_paused })}
                        className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.10] text-[11px] text-slate-200 cursor-pointer inline-flex items-center gap-1"
                      >
                        <PauseCircle className="w-3 h-3" />
                        {activeConv.auto_messages_paused ? 'Retomar auto' : 'Pausar auto'}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateConv({ status: 'encerrada' })}
                        className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.10] text-[11px] text-slate-300 cursor-pointer"
                      >
                        Encerrar
                      </button>
                      <button
                        type="button"
                        onClick={() => updateConv({ status: 'opt_out' })}
                        className="px-2 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-[11px] text-rose-300 cursor-pointer"
                      >
                        Opt-out
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Sparkles className="w-3 h-3 text-[#8FA3FF]" />
                      <span>Modelo IA:</span>
                    </div>
                    <select
                      aria-label="Selecionar provedor de IA"
                      value={activeConv.ai_provider || 'auto'}
                      onChange={(e) => {
                        const nextProvider = e.target.value as 'auto' | 'gemini' | 'nvidia' | 'zai';
                        const providerMeta = aiProviders.find((p) => p.provider === nextProvider);
                        updateConv({
                          ai_provider: nextProvider,
                          ai_model: nextProvider === 'auto' ? null : providerMeta?.model || null,
                        });
                      }}
                      className="h-7 px-2 rounded-md bg-[#08090C] border border-white/[0.10] text-[11px] text-slate-200 focus:outline-none focus:border-[#4F6BFF]"
                    >
                      <option value="auto">Automático (fallback entre IAs)</option>
                      {aiProviders.map((p) => (
                        <option key={p.provider} value={p.provider}>
                          {p.label}
                          {!p.configured ? ' (sem chave)' : ''}
                        </option>
                      ))}
                    </select>
                    {activeConv.ai_provider && activeConv.ai_provider !== 'auto' && (() => {
                      const providerMeta = aiProviders.find((p) => p.provider === activeConv.ai_provider);
                      const presets = providerMeta?.model_presets || [];
                      const currentModel = activeConv.ai_model || providerMeta?.model || presets[0] || '';
                      const modelOptions = currentModel && !presets.includes(currentModel)
                        ? [currentModel, ...presets]
                        : presets;
                      return modelOptions.length > 0 ? (
                        <select
                          aria-label="Selecionar modelo de IA"
                          value={currentModel}
                          onChange={(e) => updateConv({ ai_model: e.target.value })}
                          className="h-7 px-2 rounded-md bg-[#08090C] border border-white/[0.10] text-[11px] font-mono text-slate-200 focus:outline-none focus:border-[#4F6BFF] max-w-[230px]"
                        >
                          {modelOptions.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      ) : null;
                    })()}
                  </div>
                </div>

                <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[380px]">
                  {messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex flex-col max-w-[85%] ${m.direction === 'outbound' ? 'ml-auto items-end' : 'mr-auto items-start'}`}
                    >
                      <div className={`px-3.5 py-2.5 rounded-xl text-xs leading-relaxed ${m.direction === 'outbound' ? 'bg-[#4F6BFF]/22 text-slate-100' : 'bg-[#151923] text-slate-200'}`}>
                        {m.media_url && (
                          <div className="text-[10px] font-mono text-[#8FA3FF] mb-1 break-all">[{m.message_type}] {m.media_url}</div>
                        )}
                        {m.body}
                      </div>
                      <span className="text-[10px] text-slate-500 font-mono tabular-nums mt-1">
                        {m.sender_type === 'ai_agent' ? 'Agente IA' : m.sender_type === 'human' ? 'Equipe' : 'Cliente'} · {formatDateBR(m.created_at, true)} ·{' '}
                        <span className={m.delivery_status === 'falha' || m.delivery_status === 'bloqueada' ? 'text-rose-400' : ''}>
                          {m.delivery_status}
                        </span>
                      </span>
                      {m.error_reason && (
                        <span className="text-[10px] text-rose-400 mt-0.5 max-w-full break-words">{m.error_reason}</span>
                      )}
                    </div>
                  ))}
                </div>

                <form onSubmit={handleSend} className="p-3.5 border-t border-white/[0.07] space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={messageType}
                      onChange={(e) => setMessageType(e.target.value as typeof messageType)}
                      className="h-8 px-2 rounded bg-[#08090C] border border-white/[0.10] text-[11px] text-slate-200"
                    >
                      <option value="text">Texto</option>
                      <option value="link">Link</option>
                      <option value="image">Imagem (HTTPS)</option>
                      <option value="document">Documento (HTTPS)</option>
                    </select>
                    {(messageType === 'image' || messageType === 'document') && (
                      <input
                        type="url"
                        value={mediaUrl}
                        onChange={(e) => setMediaUrl(e.target.value)}
                        placeholder="https://..."
                        className="flex-1 h-8 px-2.5 rounded bg-[#08090C] border border-white/[0.10] text-[11px] text-white"
                      />
                    )}
                    {messageType === 'template' && (
                      <input
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        placeholder="nome_do_template"
                        className="flex-1 h-8 px-2.5 rounded bg-[#08090C] border border-white/[0.10] font-mono text-[11px] text-white"
                      />
                    )}
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) applyTemplateToComposer(e.target.value);
                      }}
                      className="h-8 px-2 rounded bg-[#08090C] border border-white/[0.10] text-[11px] text-slate-300 max-w-[230px]"
                    >
                      <option value="">Inserir resposta rápida...</option>
                      {templates.map((tpl) => {
                        const st = templateStages.find((s) => s.id === tpl.stage);
                        return (
                          <option key={tpl.id} value={tpl.id}>
                            {st ? `${st.shortLabel} · ` : ''}
                            {tpl.label || tpl.name}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      disabled={activeConv.status === 'opt_out'}
                      placeholder={activeConv.status === 'opt_out' ? 'Contato em opt-out (bloqueado).' : 'Escreva uma mensagem...'}
                      className="flex-1 h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={aiDrafting || activeConv.status === 'opt_out'}
                      onClick={handleAiSuggest}
                      className="px-3 h-10 rounded-lg bg-white/[0.06] hover:bg-white/[0.10] text-xs text-slate-200 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      {aiDrafting ? 'Gerando...' : 'Sugerir IA'}
                    </button>
                    <button
                      type="submit"
                      disabled={sending || activeConv.status === 'opt_out'}
                      className="px-3.5 h-10 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Enviar
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <div className="p-8 text-xs text-slate-500">Selecione uma conversa.</div>
            )}
          </div>

          {/* Coluna Direita: Lead, Demo, Proposta, Estágio e Follow-up */}
          <div className="lg:col-span-3 p-4 space-y-4 max-h-[600px] overflow-y-auto">
            <div className="text-xs font-semibold text-white">Dados do CRM</div>
            {activeConv && (
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">Estágio da negociação</label>
                <select
                  value={activeConv.sales_stage}
                  onChange={(e) => updateConv({ sales_stage: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
                >
                  {(salesStages.length > 0 ? salesStages : [activeConv.sales_stage]).map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
            )}
            {activeLead ? (
              <div className="space-y-2.5 text-xs">
                <div><span className="text-slate-500 block">Empresa</span><span className="text-slate-100 font-medium">{activeLead.company_name}</span></div>
                <div><span className="text-slate-500 block">Nicho · Cidade</span><span className="text-slate-300">{activeLead.niche} · {activeLead.city}/{activeLead.state}</span></div>
                <div><span className="text-slate-500 block">Etapa no CRM</span><span className="text-slate-200">{LEAD_STATUS_LABELS[activeLead.status]}</span></div>
                {activeDemo && (
                  <div className="pt-2 border-t border-white/[0.06]">
                    <span className="text-slate-500 block">Site demonstrativo</span>
                    <a href={activeDemo.public_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#8FA3FF] hover:text-white break-all text-[11px]">
                      <Link2 className="w-3 h-3 shrink-0" />
                      {activeDemo.slug}
                    </a>
                  </div>
                )}
                {activeProposal && (
                  <div className="pt-2 border-t border-white/[0.06]">
                    <span className="text-slate-500 block">Proposta comercial</span>
                    <span className="text-slate-200">{formatBRL(activeProposal.total_initial)} · {activeProposal.status}</span>
                  </div>
                )}
                {activeLead.notes && (
                  <div className="pt-2 border-t border-white/[0.06]">
                    <span className="text-slate-500 block">Observações</span>
                    <p className="text-[11px] text-slate-400 whitespace-pre-line">{activeLead.notes}</p>
                  </div>
                )}

                <form onSubmit={handleCreateFollowUp} className="pt-3 border-t border-white/[0.06] space-y-2">
                  <div className="text-[11px] font-semibold text-slate-200 flex items-center gap-1">
                    <CalendarPlus className="w-3.5 h-3.5 text-[#6D85FF]" />
                    Agendar follow-up
                  </div>
                  <select
                    value={fuForm.follow_up_type}
                    onChange={(e) => setFuForm({ ...fuForm, follow_up_type: e.target.value as typeof fuForm.follow_up_type })}
                    className="w-full h-8 px-2 rounded bg-[#08090C] border border-white/[0.10] text-[11px] text-white"
                  >
                    <option value="lembrete_retorno">Lembrete de retorno</option>
                    <option value="continuacao_negociacao">Continuação de negociação</option>
                    <option value="reenvio_proposta">Reenvio de proposta</option>
                    <option value="confirmacao_interesse">Confirmação de interesse</option>
                    <option value="encerramento">Encerramento</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={fuForm.hours}
                    onChange={(e) => setFuForm({ ...fuForm, hours: Number(e.target.value) })}
                    className="w-full h-8 px-2 rounded bg-[#08090C] border border-white/[0.10] font-mono text-[11px] text-white"
                    placeholder="Horas até envio"
                  />
                  <input
                    value={fuForm.hint}
                    onChange={(e) => setFuForm({ ...fuForm, hint: e.target.value })}
                    placeholder="Objetivo do retorno..."
                    className="w-full h-8 px-2 rounded bg-[#08090C] border border-white/[0.10] text-[11px] text-white"
                  />
                  <button type="submit" className="w-full h-8 rounded bg-white/[0.06] hover:bg-[#4F6BFF] text-[11px] font-medium text-white cursor-pointer">
                    Programar retorno
                  </button>
                </form>

                {followUps.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    {followUps.slice(0, 3).map((fu) => (
                      <div key={fu.id} className="text-[10px] text-slate-400 bg-[#08090C] p-2 rounded">
                        <div className="font-mono text-slate-300">{fu.follow_up_type} · {fu.status}</div>
                        <div>{formatDateBR(fu.scheduled_for, true)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">Nenhum lead vinculado a esta conversa.</p>
            )}
          </div>
        </div>
      )}

      {tab === 'queue' && (
        <div className="grid lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 p-5 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#8FA3FF]" />
                <h2 className="font-display text-base font-semibold text-white">Fila de atendimento</h2>
              </div>
              <button
                type="button"
                onClick={() => loadList('todas', searchTerm, true)}
                className="px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-[11px] text-slate-300 inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Atualizar
              </button>
            </div>
            {conversations.length === 0 ? (
              <div className="p-8 rounded-lg bg-[#08090C] border border-white/[0.05] text-xs text-slate-500 text-center">
                Nenhuma conversa aberta na fila no momento.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {[...conversations]
                  .sort((a, b) => (b.unread_count || 0) - (a.unread_count || 0) || (b.last_message_at || '').localeCompare(a.last_message_at || ''))
                  .map((conv) => (
                    <div key={conv.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-white truncate">{conv.lead_name}</span>
                          {(conv.unread_count || 0) > 0 && (
                            <span className="text-[10px] font-mono text-[#8FA3FF] font-semibold">
                              {conv.unread_count} nova(s)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {conv.whatsapp} · {conv.status === 'ia_ativa' ? 'IA ativa' : conv.status === 'humano' ? 'Humano' : conv.status}
                        </div>
                        <p className="text-xs text-slate-500 truncate max-w-md">
                          {conv.last_message_preview || 'Sem prévia disponível'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openConversationInModule(conv.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                      >
                        Abrir atendimento
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 p-5 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-300" />
                <h2 className="font-display text-base font-semibold text-white">Follow-ups programados</h2>
              </div>
              <button
                type="button"
                onClick={loadAllFollowUps}
                className="px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-[11px] text-slate-300 cursor-pointer"
              >
                Atualizar
              </button>
            </div>
            {allFollowUps.length === 0 ? (
              <div className="p-8 rounded-lg bg-[#08090C] border border-white/[0.05] text-xs text-slate-500 text-center">
                Nenhum follow-up agendado ainda. Programe retornos diretamente no painel do lead dentro da Caixa de entrada.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[520px] overflow-y-auto">
                {allFollowUps.map((fu) => (
                  <div key={fu.id} className="p-3.5 rounded-lg bg-[#08090C] border border-white/[0.06] space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-white">{fu.follow_up_type.replace(/_/g, ' ')}</span>
                      <span className={`font-mono text-[10px] ${fu.status === 'enviado' ? 'text-emerald-300' : fu.status === 'cancelado' || fu.status === 'falha' || fu.status === 'bloqueado_conformidade' ? 'text-rose-300' : 'text-amber-300'}`}>
                        {fu.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      Agendado para {formatDateBR(fu.scheduled_for, true)}
                    </div>
                    {fu.message_hint && (
                      <p className="text-xs text-slate-300">{fu.message_hint}</p>
                    )}
                    {fu.conversation_id && (
                      <button
                        type="button"
                        onClick={() => openConversationInModule(fu.conversation_id!)}
                        className="mt-1 text-[11px] text-[#8FA3FF] hover:text-white cursor-pointer"
                      >
                        Ir para conversa →
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'contacts' && (
        <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#8FA3FF]" />
                <h2 className="font-display text-base font-semibold text-white">Contatos sincronizados &amp; disparo</h2>
              </div>
              <p className="text-xs text-slate-400">
                Lista unificada de contatos do WhatsApp e leads do CRM com status de consentimento e atalho direto para disparo ou atendimento.
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadContacts(contactSearch)}
              className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sincronizar lista
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={contactSearch}
                onChange={(e) => setContactSearch(e.target.value)}
                placeholder="Buscar empresa, nome ou telefone..."
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white placeholder:text-slate-500"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'todos', label: `Todos (${contacts.length})` },
                { id: 'autorizado', label: 'Autorizados' },
                { id: 'com_conversa', label: 'Com conversa' },
                { id: 'opt_out', label: 'Opt-out' },
              ].map((cf) => (
                <button
                  key={cf.id}
                  type="button"
                  onClick={() => setContactFilter(cf.id as typeof contactFilter)}
                  className={`px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                    contactFilter === cf.id ? 'bg-[#4F6BFF] text-white' : 'bg-white/[0.04] text-slate-400 hover:text-white'
                  }`}
                >
                  {cf.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto border border-white/[0.06] rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#08090C] text-slate-400 border-b border-white/[0.06]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Contato / Empresa</th>
                  <th className="px-4 py-2.5 font-medium">WhatsApp</th>
                  <th className="px-4 py-2.5 font-medium">Consentimento</th>
                  <th className="px-4 py-2.5 font-medium">Origem</th>
                  <th className="px-4 py-2.5 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredContacts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Nenhum contato encontrado para este filtro.
                    </td>
                  </tr>
                ) : (
                  filteredContacts.map((c) => (
                    <tr key={`${c.phone}-${c.lead_id || c.contact_id || ''}`} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{c.company_name || c.name}</div>
                        {c.name && c.name !== c.company_name && (
                          <div className="text-[11px] text-slate-500">{c.name}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-300">{c.phone}</td>
                      <td className="px-4 py-3">
                        {c.suppressed ? (
                          <span className="text-rose-300">Opt-out</span>
                        ) : c.consent_status === 'autorizado' ? (
                          <span className="text-emerald-300">Autorizado</span>
                        ) : c.consent_status === 'revogado' ? (
                          <span className="text-rose-300">Revogado</span>
                        ) : (
                          <span className="text-amber-300">Pendente</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {c.lead_id ? 'CRM + WhatsApp' : 'Agenda WhatsApp'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          {c.conversation_id && (
                            <button
                              type="button"
                              onClick={() => openConversationInModule(c.conversation_id!)}
                              className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.10] text-slate-200 cursor-pointer"
                            >
                              Ver conversa
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={c.suppressed}
                            onClick={() => {
                              setDirectForm({
                                ...directForm,
                                targetMode: 'contact',
                                selectedPhoneKey: c.phone,
                              });
                              setShowNewDirectMsg(true);
                            }}
                            className="px-2.5 py-1 rounded bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-40 text-white cursor-pointer"
                          >
                            Enviar mensagem
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'connection' && (
        <div className="space-y-6">
          {/* Painel do Bridge Local Windows (Baileys + Ably Realtime) */}
          <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Server className="w-4 h-4 text-[#8FA3FF]" />
                  <h2 className="font-display text-base font-semibold text-white">
                    Bridge Local Windows (Baileys + Ably Realtime)
                  </h2>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                      bridgeConfigStatus.ably_configured && bridgeConfigStatus.webhook_secret_configured
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {bridgeConfigStatus.ably_configured && bridgeConfigStatus.webhook_secret_configured
                      ? 'Credenciais de servidor ativas'
                      : 'Configurar variáveis Ably / Webhook'}
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Comunicação bidirecional segura para ERP na Vercel: comandos saem via Ably REST e eventos do serviço local chegam autenticados via HMAC em{' '}
                  <span className="font-mono text-slate-200">{bridgeConfigStatus.events_webhook_url}</span>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBridgeConfig((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer border ${
                    showBridgeConfig
                      ? 'bg-[#4F6BFF]/20 border-[#4F6BFF]/50 text-[#9EB0FF]'
                      : 'bg-[#08090C] border-white/[0.12] text-slate-200 hover:border-white/25'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Configurar Ably no banco
                </button>
                <button
                  type="button"
                  onClick={() => setShowBridgeForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-[#4F6BFF] hover:bg-[#3F59E6] text-xs font-medium text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Cadastrar Bridge
                </button>
                <button
                  type="button"
                  onClick={() => {
                    loadBridges(true);
                    loadBridgeConfig();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#08090C] border border-white/[0.10] text-xs text-slate-300 hover:text-white cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Atualizar
                </button>
              </div>
            </div>

            {showBridgeConfig && (
              <div className="p-4 rounded-xl bg-[#08090C] border border-white/[0.08] space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-white flex items-center gap-2">
                      <Database className="w-3.5 h-3.5 text-[#8FA3FF]" />
                      Credenciais Ably Realtime e Bridge (salvas no banco de dados)
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Salve sua <span className="font-mono text-slate-200">ABLY_API_KEY</span> e o segredo HMAC diretamente no PostgreSQL (criptografados com AES-256-GCM). Nenhuma chave secreta é enviada ao frontend.
                    </p>
                  </div>
                  {bridgeEnvConfig && (
                    <span className={`text-[11px] font-mono ${bridgeEnvConfig.supabase_bootstrap_configured ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {bridgeEnvConfig.supabase_bootstrap_configured ? 'Banco: Supabase PostgreSQL' : 'Banco: Local (.data)'}
                    </span>
                  )}
                </div>

                {bridgeEnvForbidden ? (
                  <div className="text-xs text-slate-400 p-3 rounded-lg bg-[#0E1117] border border-white/[0.06]">
                    Apenas administradores podem visualizar ou salvar a chave da API Ably no banco de dados.
                  </div>
                ) : !bridgeEnvConfig ? (
                  <div className="text-xs text-slate-400">Carregando configuração do banco...</div>
                ) : (
                  <form onSubmit={handleSaveBridgeEnvConfig} className="space-y-3">
                    <div className="p-2.5 rounded-lg bg-[#0E1117] border border-white/[0.06] text-[11px] text-slate-300 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        Chave Ably no formato <span className="font-mono text-slate-200">appId.keyId:secret</span>. Deixe em branco os campos já salvos que não deseja alterar.
                      </span>
                    </div>

                    <div className="grid md:grid-cols-2 gap-3">
                      {bridgeEnvConfig.items.map((item) => {
                        const statusLabel =
                          item.source === 'database'
                            ? 'Salva no banco'
                            : item.source === 'env'
                            ? 'Definida no ambiente'
                            : 'Não configurada';
                        const statusColor =
                          item.source === 'database'
                            ? 'text-emerald-400'
                            : item.source === 'env'
                            ? 'text-sky-300'
                            : 'text-slate-500';
                        return (
                          <div key={item.key} className="p-3 rounded-lg bg-[#0E1117] border border-white/[0.06] space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-xs font-medium text-white">{item.label}</div>
                                <div className="text-[10px] font-mono text-slate-500">{item.key}</div>
                              </div>
                              <span className={`text-[10px] font-medium shrink-0 ${statusColor}`}>{statusLabel}</span>
                            </div>
                            <p className="text-[11px] text-slate-400">{item.description}</p>
                            <div className="flex items-center gap-2 pt-0.5">
                              <input
                                type={item.is_secret ? 'password' : 'text'}
                                autoComplete="new-password"
                                value={bridgeEnvDrafts[item.key] || ''}
                                onChange={(e) => setBridgeEnvDrafts({ ...bridgeEnvDrafts, [item.key]: e.target.value })}
                                placeholder={
                                  item.has_value
                                    ? `Atual: ${item.masked_value} (digite para substituir)`
                                    : item.placeholder
                                }
                                className="flex-1 h-9 px-2.5 rounded-md bg-[#08090C] border border-white/[0.10] font-mono text-[11px] text-white"
                              />
                              {item.source === 'database' && (
                                <button
                                  type="button"
                                  disabled={busyEnvKey === item.key}
                                  onClick={() => handleRemoveBridgeEnvKey(item.key)}
                                  title="Remover do banco"
                                  className="h-9 w-9 inline-flex items-center justify-center rounded-md bg-white/[0.05] hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer disabled:opacity-50"
                                >
                                  {busyEnvKey === item.key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={testingAbly || !bridgeConfigStatus.ably_configured}
                        onClick={handleTestAbly}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-50 text-xs font-medium text-slate-200 cursor-pointer"
                      >
                        {testingAbly ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
                        Testar chave Ably
                      </button>
                      <button
                        type="submit"
                        disabled={savingBridgeEnv}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-xs font-semibold text-white cursor-pointer"
                      >
                        {savingBridgeEnv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        Salvar no banco
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {showBridgeForm && (
              <form onSubmit={handleSaveBridge} className="p-4 rounded-xl bg-[#08090C] border border-white/[0.08] grid md:grid-cols-5 gap-3 items-end">
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">BRIDGE_ID *</label>
                  <input
                    required
                    placeholder="empresa-principal"
                    value={bridgeForm.bridge_id}
                    onChange={(e) => setBridgeForm({ ...bridgeForm, bridge_id: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-md bg-[#0E1117] border border-white/[0.10] font-mono text-xs text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Nome</label>
                  <input
                    placeholder="Computador Comercial"
                    value={bridgeForm.name}
                    onChange={(e) => setBridgeForm({ ...bridgeForm, name: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-md bg-[#0E1117] border border-white/[0.10] text-xs text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Canal comandos (opcional)</label>
                  <input
                    placeholder={bridgeConfigStatus.default_command_channel || 'src/config.js'}
                    value={bridgeForm.command_channel}
                    onChange={(e) => setBridgeForm({ ...bridgeForm, command_channel: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-md bg-[#0E1117] border border-white/[0.10] font-mono text-xs text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Canal eventos (opcional)</label>
                  <input
                    placeholder={bridgeConfigStatus.default_event_channel || 'src/config.js'}
                    value={bridgeForm.event_channel}
                    onChange={(e) => setBridgeForm({ ...bridgeForm, event_channel: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-md bg-[#0E1117] border border-white/[0.10] font-mono text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingBridge}
                  className="h-9 px-3 rounded-md bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingBridge ? 'Salvando...' : 'Salvar Bridge'}
                </button>
                <label className="md:col-span-5 flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={bridgeForm.persistent_external}
                    onChange={(e) => setBridgeForm({ ...bridgeForm, persistent_external: e.target.checked })}
                  />
                  Conexão persistente (servidor externo — manter online/conectado ao trocar de tela)
                </label>
              </form>
            )}

            <div className="grid md:grid-cols-2 gap-4">
              {bridges.map((b) => {
                const isBusy = busyBridgeId === b.bridge_id;
                const isOnline = b.status === 'online';
                const isPersistent = b.metadata?.persistent_external === true;
                return (
                  <div key={b.id} className="p-4 rounded-xl bg-[#08090C] border border-white/[0.07] space-y-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-white">{b.name}</span>
                          <span className="font-mono text-[11px] text-slate-400">({b.bridge_id})</span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              isOnline
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                            }`}
                          >
                            {b.status}
                          </span>
                          {isPersistent && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[#4F6BFF]/15 text-[#9EB0FF] border border-[#4F6BFF]/30">
                              Persistente
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          WhatsApp: <span className={b.whatsapp_status === 'conectado' ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>{b.whatsapp_status}</span>
                          {' · '}
                          Número: <span className="font-mono text-slate-200">{b.phone_number || 'Aguardando conexão'}</span>
                        </div>
                      </div>
                      {b.bridge_id !== bridgeConfigStatus.default_bridge_id && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/integrations/whatsapp/bridges/${encodeURIComponent(b.bridge_id)}`, { method: 'DELETE' });
                            loadBridges();
                          }}
                          title="Remover Bridge"
                          className="text-slate-500 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-slate-400 bg-[#0E1117] p-2.5 rounded-lg">
                      <div>Última recebida: {b.last_inbound_at ? formatDateBR(b.last_inbound_at, true) : '—'}</div>
                      <div>Última enviada: {b.last_outbound_at ? formatDateBR(b.last_outbound_at, true) : '—'}</div>
                      <div>Último sinal: {b.last_seen_at ? formatDateBR(b.last_seen_at, true) : '—'}</div>
                      <div>Atualizado: {formatDateBR(b.updated_at, true)}</div>
                      <div className="col-span-2 truncate text-slate-500">
                        Canais: cmd={b.command_channel || 'não definido'} · evt={b.event_channel || 'não definido'}
                      </div>
                    </div>

                    {b.last_error && (
                      <div className="text-[11px] text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded px-2.5 py-1.5">
                        Último erro: {b.last_error}
                      </div>
                    )}

                    {typeof b.metadata?.qr_code === 'string' &&
                      b.metadata.qr_code.trim() !== '' &&
                      b.whatsapp_status !== 'conectado' && (
                        <div className="p-3 rounded-lg bg-[#0E1117] border border-amber-500/25 flex flex-col sm:flex-row items-center gap-3">
                          {b.metadata.qr_code.startsWith('data:image/') ? (
                            <img
                              src={b.metadata.qr_code}
                              alt={`QR Code do Bridge ${b.bridge_id}`}
                              className="w-36 h-36 rounded-md bg-white p-1.5 object-contain shrink-0"
                            />
                          ) : (
                            <div className="p-2 rounded bg-[#08090C] border border-white/[0.08] font-mono text-[10px] text-slate-300 break-all max-w-full">
                              {b.metadata.qr_code}
                            </div>
                          )}
                          <div className="space-y-1 text-[11px] text-slate-300">
                            <div className="font-semibold text-amber-300">QR Code do Bridge aguardando leitura</div>
                            <p className="text-slate-400">
                              Abra o WhatsApp no celular → Dispositivos conectados → Conectar dispositivo e escaneie o código.
                            </p>
                          </div>
                        </div>
                      )}

                    {bridgeDiagnostics[b.bridge_id] && (
                      <div
                        className={`p-2.5 rounded-lg border text-[11px] space-y-1 ${
                          bridgeDiagnostics[b.bridge_id].ok
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                            : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                        }`}
                      >
                        <div className="font-medium">{bridgeDiagnostics[b.bridge_id].diagnosis}</div>
                        <div className="font-mono text-[10px] text-slate-300/90">
                          evt_msgs={bridgeDiagnostics[b.bridge_id].event_messages_count} · cmd_msgs={bridgeDiagnostics[b.bridge_id].command_messages_count} · presença=({bridgeDiagnostics[b.bridge_id].presence_command_count}/{bridgeDiagnostics[b.bridge_id].presence_event_count})
                          {bridgeDiagnostics[b.bridge_id].last_event_at
                            ? ` · último_evt=${formatDateBR(bridgeDiagnostics[b.bridge_id].last_event_at!, true)}`
                            : ''}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isPersistent}
                          disabled={isBusy}
                          onChange={() => handleToggleBridgePersistent(b)}
                        />
                        Manter conexão persistente
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy || diagnosingBridgeId === b.bridge_id}
                          onClick={() => handleDiagnoseBridge(b.bridge_id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#4F6BFF]/15 hover:bg-[#4F6BFF]/30 text-[#9EB0FF] cursor-pointer disabled:opacity-50"
                        >
                          {diagnosingBridgeId === b.bridge_id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Wifi className="w-3 h-3" />
                          )}
                          Verificar Ably
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleBridgeCommand(b.bridge_id, 'ping')}
                          className="px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 cursor-pointer disabled:opacity-50"
                        >
                          Ping
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleBridgeCommand(b.bridge_id, 'get_status')}
                          className="px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 cursor-pointer disabled:opacity-50"
                        >
                          Solicitar status
                        </button>
                        {b.whatsapp_status !== 'conectado' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleBridgeCommand(b.bridge_id, 'request_qr')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 cursor-pointer disabled:opacity-50"
                          >
                            <QrCode className="w-3 h-3" />
                            QR Code
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleBridgeCommand(b.bridge_id, 'reconnect')}
                          className="px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 cursor-pointer disabled:opacity-50"
                        >
                          Reconectar
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {bridgeCommands.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                <div className="text-xs font-semibold text-slate-200">
                  Histórico recente de comandos Ably ({bridgeCommands.length})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {bridgeCommands.slice(0, 12).map((cmd) => (
                    <div
                      key={cmd.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#08090C] border border-white/[0.05] text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-white">{cmd.action}</span>
                        <span className="font-mono text-slate-500">{cmd.bridge_id}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                            cmd.status === 'confirmado' || cmd.status === 'enviado'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : cmd.status === 'falha'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-white/[0.07] text-slate-300'
                          }`}
                        >
                          {cmd.status}
                        </span>
                        {cmd.error_message && <span className="text-rose-400">{cmd.error_message}</span>}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500">
                        <span>tent.{cmd.attempts} · {formatDateBR(cmd.created_at, true)}</span>
                        {cmd.status === 'falha' && (
                          <button
                            type="button"
                            onClick={() => handleRetryCommand(cmd.command_id)}
                            className="px-2 py-0.5 rounded bg-[#4F6BFF]/20 hover:bg-[#4F6BFF]/35 text-[#9EB0FF] cursor-pointer"
                          >
                            Reenviar
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="grid lg:grid-cols-12 gap-6">
          <form onSubmit={handleCreateConnection} className="lg:col-span-5 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4 h-fit">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-white">Nova conexão WhatsApp</h2>
              <p className="text-xs text-slate-400">
                {connForm.connection_mode === 'baileys'
                  ? 'Baileys roda diretamente no servidor (sem API externa) com credenciais persistentes em disco, QR Code e código de pareamento.'
                  : 'Conecta via servidor Evolution API v2 por QR Code mantendo a sessão persistente. A chave EVOLUTION_API_KEY fica exclusivamente no servidor.'}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] text-slate-400">Provedor de conexão</label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#08090C] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setConnForm({ ...connForm, connection_mode: 'baileys' })}
                  className={`py-2 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    connForm.connection_mode === 'baileys'
                      ? 'bg-[#4F6BFF] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Baileys (direto)
                </button>
                <button
                  type="button"
                  onClick={() => setConnForm({ ...connForm, connection_mode: 'evolution_api' })}
                  className={`py-2 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    connForm.connection_mode === 'evolution_api'
                      ? 'bg-[#4F6BFF] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Evolution API
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Nome identificador da empresa *</label>
              <input required placeholder="Ex.: Agência Digital IA" value={connForm.business_name} onChange={(e) => setConnForm({ ...connForm, business_name: e.target.value })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white" />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Nome da instância *</label>
              <input required placeholder="agencia-principal" value={connForm.instance_name} onChange={(e) => setConnForm({ ...connForm, instance_name: e.target.value })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-xs text-white" />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Número do WhatsApp (opcional)</label>
              <input placeholder="5599981234567" value={connForm.phone_number} onChange={(e) => setConnForm({ ...connForm, phone_number: e.target.value })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-xs text-white" />
            </div>
            {connForm.connection_mode === 'evolution_api' && (
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">URL da Evolution API (opcional se definida em Secrets)</label>
                <input type="url" placeholder="https://sua-evolution-api.com" value={connForm.evolution_api_url} onChange={(e) => setConnForm({ ...connForm, evolution_api_url: e.target.value })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-xs text-white" />
              </div>
            )}

            <div className="space-y-2 pt-1 text-xs text-slate-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={connForm.auto_reconnect}
                  onChange={(e) => setConnForm({ ...connForm, auto_reconnect: e.target.checked })}
                />
                Reconexão automática persistente (evita deslogar)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={connForm.always_online}
                  onChange={(e) => setConnForm({ ...connForm, always_online: e.target.checked })}
                />
                Manter instância sempre online (keepalive)
              </label>
            </div>

            <button
              type="submit"
              disabled={creatingConn}
              className="w-full h-10 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {creatingConn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Criar instância e gerar QR Code
            </button>
          </form>

          <div className="lg:col-span-7 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-white">Instâncias WhatsApp (QR Code)</h2>
                <div className="text-[11px] font-mono text-slate-400 mt-1 break-all">
                  Webhook Evolution API: {webhookUrl || '/api/webhooks/evolution'}
                </div>
              </div>
              <button
                type="button"
                onClick={loadConnections}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#08090C] border border-white/[0.10] text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Atualizar
              </button>
            </div>

            <div className="space-y-4">
              {connections.length === 0 ? (
                <p className="py-6 text-xs text-slate-500">Nenhuma instância WhatsApp cadastrada ainda.</p>
              ) : (
                connections.map((c) => {
                  const isBusy = busyConnId === c.id;
                  const isBaileys = c.connection_mode === 'baileys';
                  const statusColor =
                    c.status === 'conectado'
                      ? 'text-emerald-400'
                      : c.status === 'aguardando_qr' || c.status === 'reconectando'
                      ? 'text-amber-300'
                      : 'text-rose-400';

                  return (
                    <div key={c.id} className="p-4 rounded-xl bg-[#08090C] border border-white/[0.07] space-y-4 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="font-semibold text-white flex flex-wrap items-center gap-2">
                            <span>{c.business_name}</span>
                            <span className="font-mono text-[11px] text-slate-400">({c.instance_name})</span>
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-medium text-slate-300">
                              {isBaileys ? 'Baileys' : 'Evolution API'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Status: <span className={`font-semibold ${statusColor}`}>{c.status}</span> · Socket: <span className="font-mono text-slate-300">{c.session_state}</span> · Reconexões: <span className="font-mono tabular-nums text-slate-300">{c.reconnect_attempts}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {c.last_ping_at ? `Último ping: ${formatDateBR(c.last_ping_at, true)}` : 'Ainda não verificado'} · {isBaileys ? 'Sessão direta em disco' : `Webhook: ${c.webhook_status}`}
                          </div>
                          {c.last_error && (
                            <div className="text-[11px] text-rose-400">{c.last_error}</div>
                          )}
                        </div>

                        {c.id !== 'conn-env-evolution' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/whatsapp/connections/${c.id}`, { method: 'DELETE' });
                              loadConnections();
                            }}
                            title="Remover instância"
                            className="text-slate-500 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Exibição do QR Code / Código de pareamento */}
                      {(c.qr_code_base64 || c.pairing_code) && c.status !== 'conectado' && (
                        <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-lg bg-[#0E1117] border border-white/[0.08]">
                          {c.qr_code_base64 && (
                            <img
                              src={c.qr_code_base64}
                              alt={`QR Code WhatsApp ${c.instance_name}`}
                              className="w-44 h-44 rounded-lg bg-white p-2 shrink-0"
                            />
                          )}
                          <div className="space-y-2 text-[11px] text-slate-300">
                            <div className="font-semibold text-white">
                              {c.qr_code_base64 ? 'Escaneie no seu WhatsApp' : 'Pareamento por código'}
                            </div>
                            <p className="text-slate-400 leading-relaxed">
                              Abra o WhatsApp no celular → <strong>Aparelhos conectados</strong> →{' '}
                              {c.qr_code_base64 ? (
                                <><strong>Conectar um aparelho</strong> e aponte a câmera para o QR Code.</>
                              ) : (
                                <><strong>Conectar com número de telefone</strong> e digite o código abaixo.</>
                              )}
                            </p>
                            {c.pairing_code && (
                              <div className="font-mono text-sm text-amber-300">
                                Código de pareamento: <strong>{c.pairing_code}</strong>
                              </div>
                            )}
                            {c.last_qr_at && (
                              <div className="text-slate-500 font-mono tabular-nums">
                                Gerado em: {formatDateBR(c.last_qr_at, true)}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Pareamento opcional por número (apenas Baileys desconectado/aguardando) */}
                      {isBaileys && c.status !== 'conectado' && (
                        <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-[#0E1117]/70 border border-white/[0.06]">
                          <input
                            placeholder="DDI+DDD+Número (ex.: 5599981234567)"
                            value={pairingPhones[c.id] ?? (c.phone_number && /^\d+$/.test(c.phone_number) ? c.phone_number : '')}
                            onChange={(e) => setPairingPhones({ ...pairingPhones, [c.id]: e.target.value })}
                            className="flex-1 min-w-[200px] h-8 px-2.5 rounded bg-[#08090C] border border-white/[0.10] font-mono text-[11px] text-white"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRequestPairingCode(c.id)}
                            className="h-8 px-3 rounded bg-white/[0.07] hover:bg-white/[0.12] text-[11px] font-medium text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Gerar código de pareamento
                          </button>
                        </div>
                      )}

                      {/* Controles de persistência */}
                      {c.id !== 'conn-env-evolution' && (
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-300">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={c.auto_reconnect}
                                disabled={isBusy}
                                onChange={() => handleTogglePersistence(c, 'auto_reconnect')}
                              />
                              Reconexão automática
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={c.always_online}
                                disabled={isBusy}
                                onChange={() => handleTogglePersistence(c, 'always_online')}
                              />
                              Sempre online
                            </label>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleConnAction(c.id, 'qrcode')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#4F6BFF] hover:bg-[#3F59E6] text-white font-medium cursor-pointer disabled:opacity-50"
                            >
                              {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <QrCode className="w-3 h-3" />}
                              QR Code
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleConnAction(c.id, 'status')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-slate-200 cursor-pointer disabled:opacity-50"
                            >
                              <Wifi className="w-3 h-3" />
                              Status
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleConnAction(c.id, 'reconnect')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-slate-200 cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Reconectar
                            </button>
                            {c.status !== 'desconectado' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleConnAction(c.id, 'logout')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer disabled:opacity-50"
                              >
                                <LogOut className="w-3 h-3" />
                                Desconectar
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
        </div>
      )}

      {tab === 'templates' && (() => {
        const filteredTemplates =
          stageFilter === 'todas'
            ? templates
            : templates.filter((t) => (t.stage || 'apresentacao') === stageFilter);
        const activeAgentCount = templates.filter((t) => t.active_for_agent !== false).length;

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#8FA3FF]" />
                  Roteiro padrão do agente comercial
                </div>
                <p className="text-xs text-slate-400">
                  Edite as respostas desde a identificação inicial até o fechamento. O agente comercial usa as etapas ativas ({activeAgentCount} de {templates.length}) como padrão oficial no WhatsApp e no MCP.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSeedPlaybook}
                disabled={seedingPlaybook}
                className="px-3.5 h-9 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {seedingPlaybook ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Completar etapas padrão
              </button>
            </div>

            <div className="grid lg:grid-cols-12 gap-6">
              <form onSubmit={handleSaveTemplate} className="lg:col-span-5 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4 h-fit">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-white">
                    {editingTplId ? 'Editar resposta rápida' : 'Nova resposta rápida'}
                  </h2>
                  {editingTplId && (
                    <button
                      type="button"
                      onClick={resetTplForm}
                      className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Cancelar edição
                    </button>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Título da etapa *</label>
                  <input
                    required
                    placeholder="Ex.: Primeiro contato e identificação"
                    value={tplForm.label}
                    onChange={(e) => {
                      const nextLabel = e.target.value;
                      setTplForm((prev) => ({
                        ...prev,
                        label: nextLabel,
                        name:
                          editingTplId || prev.name
                            ? prev.name
                            : nextLabel
                                .normalize('NFD')
                                .replace(/[\u0300-\u036f]/g, '')
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, '_')
                                .replace(/^_+|_+$/g, '')
                                .slice(0, 60),
                      }));
                    }}
                    className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Identificador (slug)</label>
                  <input
                    placeholder="ex.: identificacao_primeiro_contato"
                    value={tplForm.name}
                    onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-xs text-white"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <label className="text-[11px] text-slate-400">Etapa do funil comercial</label>
                    <select
                      value={tplForm.stage}
                      onChange={(e) => {
                        const nextStage = e.target.value as WhatsAppTemplateStage;
                        const meta = templateStages.find((s) => s.id === nextStage);
                        setTplForm({
                          ...tplForm,
                          stage: nextStage,
                          stage_order: meta?.order || tplForm.stage_order,
                        });
                      }}
                      className="w-full h-10 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
                    >
                      {templateStages.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400">Ordem</label>
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={tplForm.stage_order}
                      onChange={(e) => setTplForm({ ...tplForm, stage_order: Number(e.target.value) || 1 })}
                      className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Categoria WhatsApp</label>
                  <select
                    value={tplForm.category}
                    onChange={(e) => setTplForm({ ...tplForm, category: e.target.value as typeof tplForm.category })}
                    className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
                  >
                    <option value="UTILITY">Atendimento / Comercial (UTILITY)</option>
                    <option value="MARKETING">Apresentação / Oferta (MARKETING)</option>
                    <option value="AUTHENTICATION">Confirmação (AUTHENTICATION)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] text-slate-400">Mensagem padrão *</label>
                  <textarea
                    required
                    rows={6}
                    placeholder="Escreva a mensagem padrão com opção de saída (SAIR) quando for primeiro contato ou retorno."
                    value={tplForm.body_text}
                    onChange={(e) => setTplForm({ ...tplForm, body_text: e.target.value })}
                    className="w-full p-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white leading-relaxed"
                  />
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {TEMPLATE_VARIABLES.map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() =>
                          setTplForm((prev) => ({
                            ...prev,
                            body_text: `${prev.body_text}${prev.body_text && !prev.body_text.endsWith(' ') ? ' ' : ''}${v}`,
                          }))
                        }
                        className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] font-mono text-[10px] text-[#8FA3FF] cursor-pointer"
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tplForm.active_for_agent}
                    onChange={(e) => setTplForm({ ...tplForm, active_for_agent: e.target.checked })}
                  />
                  Usar como padrão no agente comercial (IA)
                </label>

                <button
                  type="submit"
                  disabled={savingTpl}
                  className="w-full h-10 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {savingTpl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : editingTplId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {editingTplId ? 'Salvar alterações' : 'Salvar resposta rápida'}
                </button>
              </form>

              <div className="lg:col-span-7 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-white">
                    Respostas rápidas ({filteredTemplates.length})
                  </h2>
                  <select
                    value={stageFilter}
                    onChange={(e) => setStageFilter(e.target.value as 'todas' | WhatsAppTemplateStage)}
                    className="h-8 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-slate-200"
                  >
                    <option value="todas">Todas as etapas</option>
                    {templateStages.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                {filteredTemplates.length === 0 ? (
                  <div className="p-6 rounded-lg bg-[#08090C] border border-white/[0.06] text-xs text-slate-400">
                    Nenhuma resposta cadastrada nesta etapa. Crie uma ao lado ou clique em &ldquo;Completar etapas padrão&rdquo;.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredTemplates.map((tpl) => {
                      const stageMeta = templateStages.find((s) => s.id === tpl.stage);
                      const isEditing = editingTplId === tpl.id;
                      const isAgentActive = tpl.active_for_agent !== false;
                      return (
                        <div
                          key={tpl.id}
                          className={`p-4 rounded-xl border space-y-2.5 text-xs transition-colors ${
                            isEditing
                              ? 'bg-[#131926] border-[#4F6BFF]/60'
                              : 'bg-[#08090C] border-white/[0.07]'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2 py-0.5 rounded bg-[#4F6BFF]/15 border border-[#4F6BFF]/30 text-[10px] font-medium text-[#9EB0FF]">
                                  {stageMeta?.shortLabel || `Etapa ${tpl.stage_order || '-'}`}
                                </span>
                                <span className="font-semibold text-white">
                                  {tpl.label || tpl.name.replace(/_/g, ' ')}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                                    isAgentActive
                                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                      : 'bg-white/[0.05] text-slate-400 border border-white/[0.08]'
                                  }`}
                                >
                                  {isAgentActive ? 'IA ativa' : 'Só manual'}
                                </span>
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">
                                {tpl.name} · {tpl.category} · ordem {tpl.stage_order || stageMeta?.order || '-'}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleToggleTemplateAgent(tpl)}
                                title={isAgentActive ? 'Desativar no agente IA' : 'Ativar no agente IA'}
                                className="px-2 h-7 rounded bg-white/[0.05] hover:bg-white/[0.10] text-slate-300 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Bot className="w-3 h-3" />
                                {isAgentActive ? 'Pausar IA' : 'Usar na IA'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStartEditTemplate(tpl)}
                                className="px-2.5 h-7 rounded bg-[#4F6BFF]/15 hover:bg-[#4F6BFF]/25 text-[#9EB0FF] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Editar
                              </button>
                              {confirmDeleteTplId === tpl.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTemplate(tpl.id)}
                                    className="px-2 h-7 rounded bg-red-600 hover:bg-red-500 text-white text-[11px] font-medium cursor-pointer"
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTplId(null)}
                                    className="px-1.5 h-7 rounded bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 text-[11px] cursor-pointer"
                                  >
                                    Não
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTplId(tpl.id)}
                                  title="Excluir resposta rápida"
                                  className="p-1.5 h-7 rounded bg-white/[0.04] hover:bg-red-500/20 text-slate-400 hover:text-red-300 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <p className="text-slate-300 leading-relaxed whitespace-pre-line">
                            {tpl.body_text}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
