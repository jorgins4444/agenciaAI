import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBRL, formatDateBR } from '../lib/formatters';
import type {
  Client,
  Lead,
  MercadoPagoPublicStatus,
  Order,
  Payment,
  PaymentPixSettings,
  PixKeyType,
  Proposal,
} from '../types/domain';

interface CommerceViewProps {
  section: 'sales' | 'payments' | 'clients';
  onDataChanged: () => void;
}

interface CommerceResponse {
  proposals: Proposal[];
  orders: Order[];
  payments: Payment[];
  clients: Client[];
  pix_settings?: PaymentPixSettings;
  pix_message_preview?: string;
  mercadopago?: MercadoPagoPublicStatus;
}

interface MpMcpTool {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

const PIX_KEY_TYPE_OPTIONS: Array<{ value: PixKeyType; label: string }> = [
  { value: '', label: 'Detectar automaticamente' },
  { value: 'cpf', label: 'CPF' },
  { value: 'cnpj', label: 'CNPJ' },
  { value: 'email', label: 'E-mail' },
  { value: 'telefone', label: 'Telefone / Celular' },
  { value: 'aleatoria', label: 'Chave Aleatória (EVP)' },
];

const DEFAULT_MP_MCP_JSON = JSON.stringify(
  {
    mcp: {
      servers: {
        'mercadopago-mcp-server': {
          type: 'http',
          url: 'https://mcp.mercadopago.com/mcp',
        },
      },
    },
  },
  null,
  2,
);

function safeExternalUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.hostname.endsWith('.exemplo')) return null;
    return u.href;
  } catch {
    return null;
  }
}

export const CommerceView: React.FC<CommerceViewProps> = ({ section, onDataChanged }) => {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [pixSettings, setPixSettings] = useState<PaymentPixSettings>({
    pix_key_type: '',
    pix_key: '',
    pix_receiver_name: 'Agência Digital IA',
    pix_instructions:
      'Após o pagamento via Pix, envie o comprovante por aqui para liberarmos seu pedido.',
    configured: false,
  });
  const [pixPreview, setPixPreview] = useState('');
  const [mpStatus, setMpStatus] = useState<MercadoPagoPublicStatus | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Form proposta
  const [form, setForm] = useState({
    lead_id: '',
    title: 'Implantação de site profissional',
    setup_fee: 250,
    hosting_fee: 39.9,
    domain_fee: 40,
    maintenance_fee: 0,
  });

  // Form Pix
  const [pixForm, setPixForm] = useState<{
    pix_key_type: PixKeyType;
    pix_key: string;
    pix_receiver_name: string;
    pix_instructions: string;
  }>({
    pix_key_type: '',
    pix_key: '',
    pix_receiver_name: 'Agência Digital IA',
    pix_instructions:
      'Após o pagamento via Pix, envie o comprovante por aqui para liberarmos seu pedido.',
  });
  const [savingPix, setSavingPix] = useState(false);

  // Form Mercado Pago Config
  const [showMpConfig, setShowMpConfig] = useState(false);
  const [mpConfigDraft, setMpConfigDraft] = useState({
    access_token: '',
    client_id: '',
    client_secret: '',
    refresh_token: '',
    webhook_secret: '',
    mcp_url: 'https://mcp.mercadopago.com/mcp',
    sandbox: false,
  });
  const [savingMpConfig, setSavingMpConfig] = useState(false);
  const [refreshingOauth, setRefreshingOauth] = useState(false);

  // Form Checkout Externo Mercado Pago
  const [checkoutMode, setCheckoutMode] = useState<'order' | 'custom'>('order');
  const [checkoutDraft, setCheckoutDraft] = useState({
    order_id: '',
    lead_id: '',
    title: 'Implantação de site profissional',
    amount: 329.9,
    payer_email: '',
  });
  const [creatingCheckout, setCreatingCheckout] = useState(false);
  const [lastCheckoutUrl, setLastCheckoutUrl] = useState<string | null>(null);
  const [checkingOrderId, setCheckingOrderId] = useState<string | null>(null);

  // Mercado Pago MCP state
  const [mpMcpTools, setMpMcpTools] = useState<MpMcpTool[]>([]);
  const [loadingMpMcpTools, setLoadingMpMcpTools] = useState(false);
  const [mcpToolName, setMcpToolName] = useState('');
  const [mcpToolArgs, setMcpToolArgs] = useState('{}');
  const [callingMpMcp, setCallingMpMcp] = useState(false);
  const [mpMcpOutput, setMpMcpOutput] = useState<string | null>(null);

  const pendingOrders = useMemo(
    () => orders.filter((o) => o.status === 'aguardando_pagamento'),
    [orders],
  );

  const copyText = (id: string, value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  };

  const loadData = () => {
    Promise.all([
      apiRequest<CommerceResponse>('/api/commerce'),
      apiRequest<{ leads: Lead[] }>('/api/leads'),
    ])
      .then(([c, l]) => {
        setProposals(c.proposals);
        setOrders(c.orders);
        setPayments(c.payments);
        setClients(c.clients);
        setLeads(l.leads);

        if (c.pix_settings) {
          setPixSettings(c.pix_settings);
          setPixForm({
            pix_key_type: c.pix_settings.pix_key_type,
            pix_key: c.pix_settings.pix_key,
            pix_receiver_name: c.pix_settings.pix_receiver_name,
            pix_instructions: c.pix_settings.pix_instructions,
          });
        }
        if (typeof c.pix_message_preview === 'string') {
          setPixPreview(c.pix_message_preview);
        }
        if (c.mercadopago) {
          setMpStatus(c.mercadopago);
          setMpConfigDraft((prev) => ({
            ...prev,
            mcp_url: c.mercadopago?.mcp_url || 'https://mcp.mercadopago.com/mcp',
            sandbox: Boolean(c.mercadopago?.sandbox),
          }));
        }

        if (!form.lead_id && l.leads.length > 0) {
          setForm((prev) => ({ ...prev, lead_id: l.leads[0].id }));
        }
        const firstPending = c.orders.find((o) => o.status === 'aguardando_pagamento');
        setCheckoutDraft((prev) => ({
          ...prev,
          order_id: prev.order_id || firstPending?.id || '',
          lead_id: prev.lead_id || l.leads[0]?.id || '',
        }));
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Erro ao carregar dados comerciais.'),
      );
  };

  useEffect(() => {
    loadData();
  }, []);

  const createProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/proposals', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: form.lead_id,
          title: form.title,
          setup_fee: Number(form.setup_fee),
          hosting_fee: Number(form.hosting_fee),
          domain_fee: Number(form.domain_fee),
          maintenance_fee: Number(form.maintenance_fee),
        }),
      });
      setFeedback('Proposta registrada e vinculada ao funil do lead.');
      loadData();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar proposta.');
    }
  };

  const generateOrder = async (proposalId: string) => {
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ order: Order; checkout_warning?: string | null }>(
        '/api/orders/from-proposal',
        {
          method: 'POST',
          body: JSON.stringify({ proposal_id: proposalId }),
        },
      );
      if (safeExternalUrl(res.order.checkout_url)) {
        setFeedback(
          `Pedido ${res.order.order_number} criado com link de checkout Mercado Pago pronto para envio.`,
        );
      } else if (res.checkout_warning) {
        setFeedback(
          `Pedido ${res.order.order_number} criado (checkout Mercado Pago não gerado: ${res.checkout_warning}).`,
        );
      } else {
        setFeedback(
          `Pedido ${res.order.order_number} criado. Use Pix ou gere o link externo do Mercado Pago na aba Pagamentos.`,
        );
      }
      loadData();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar pedido.');
    }
  };

  const savePixSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPix(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        pix_settings: PaymentPixSettings;
        pix_message_preview: string;
      }>('/api/payments/pix', {
        method: 'PUT',
        body: JSON.stringify(pixForm),
      });
      setPixSettings(res.pix_settings);
      setPixPreview(res.pix_message_preview);
      setFeedback(
        res.pix_settings.configured
          ? 'Chave Pix salva com sucesso! Já disponível no Atendimento IA e no servidor MCP.'
          : 'Chave Pix removida das configurações.',
      );
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar Chave Pix.');
    } finally {
      setSavingPix(false);
    }
  };

  const saveMercadoPagoConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMpConfig(true);
    setError(null);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        mcp_url: mpConfigDraft.mcp_url,
        sandbox: mpConfigDraft.sandbox,
      };
      if (mpConfigDraft.access_token.trim()) payload.access_token = mpConfigDraft.access_token.trim();
      if (mpConfigDraft.client_id.trim()) payload.client_id = mpConfigDraft.client_id.trim();
      if (mpConfigDraft.client_secret.trim())
        payload.client_secret = mpConfigDraft.client_secret.trim();
      if (mpConfigDraft.refresh_token.trim())
        payload.refresh_token = mpConfigDraft.refresh_token.trim();
      if (mpConfigDraft.webhook_secret.trim())
        payload.webhook_secret = mpConfigDraft.webhook_secret.trim();

      const res = await apiRequest<{
        ok: boolean;
        mercadopago: MercadoPagoPublicStatus;
        warning?: string | null;
      }>('/api/payments/mercadopago/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setMpStatus(res.mercadopago);
      setMpConfigDraft((prev) => ({
        ...prev,
        access_token: '',
        client_id: '',
        client_secret: '',
        refresh_token: '',
        webhook_secret: '',
      }));
      setFeedback(
        res.warning
          ? `Credenciais do Mercado Pago atualizadas. ${res.warning}`
          : 'Credenciais do Mercado Pago salvas de forma criptografada no servidor.',
      );
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configuração do Mercado Pago.');
    } finally {
      setSavingMpConfig(false);
    }
  };

  const refreshMercadoPagoOauth = async () => {
    setRefreshingOauth(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        grant_type: string;
        expires_in: number | null;
        masked_access_token: string;
        mercadopago: MercadoPagoPublicStatus;
      }>('/api/payments/mercadopago/oauth-token', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setMpStatus(res.mercadopago);
      setFeedback(
        `Token OAuth obtido via https://api.mercadopago.com/oauth/token (${res.grant_type} · ${res.masked_access_token}).`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao renovar token OAuth no Mercado Pago.');
    } finally {
      setRefreshingOauth(false);
    }
  };

  const generateMercadoPagoCheckoutFor = async (payload: {
    order_id?: string;
    lead_id?: string;
    title?: string;
    amount?: number;
    payer_email?: string;
  }) => {
    setCreatingCheckout(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: true;
        order: Order;
        checkout_url: string;
        preference_id: string;
        sandbox: boolean;
      }>('/api/payments/mercadopago/checkout', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setLastCheckoutUrl(res.checkout_url);
      setFeedback(
        `Checkout externo Mercado Pago gerado para ${res.order.order_number} (${res.sandbox ? 'Sandbox' : 'Produção'}).`,
      );
      loadData();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao gerar checkout no Mercado Pago.');
    } finally {
      setCreatingCheckout(false);
    }
  };

  const checkOrderPaymentOnMp = async (order: Order) => {
    setCheckingOrderId(order.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        found: boolean;
        mp_status: string | null;
        mp_payment_id: string | null;
        confirmed: boolean;
      }>('/api/payments/mercadopago/check', {
        method: 'POST',
        body: JSON.stringify({ order_id: order.id }),
      });
      if (res.confirmed) {
        setFeedback(
          `Pagamento #${res.mp_payment_id} confirmado no Mercado Pago! Pedido ${order.order_number} quitado e cliente liberado.`,
        );
        loadData();
        onDataChanged();
      } else if (res.found) {
        setFeedback(
          `Pagamento encontrado no Mercado Pago (#${res.mp_payment_id}) com status "${res.mp_status || 'pendente'}".`,
        );
      } else {
        setFeedback(
          `Nenhum pagamento registrado ainda no Mercado Pago para o pedido ${order.order_number}.`,
        );
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao verificar pedido no Mercado Pago.');
    } finally {
      setCheckingOrderId(null);
    }
  };

  const loadMercadoPagoMcpTools = async () => {
    setLoadingMpMcpTools(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; mcp_url: string; tools: MpMcpTool[] }>(
        '/api/payments/mercadopago/mcp/tools',
      );
      setMpMcpTools(res.tools);
      if (res.tools.length > 0 && !mcpToolName) {
        setMcpToolName(res.tools[0].name);
      }
      setFeedback(
        `${res.tools.length} ferramenta(s) carregada(s) de ${res.mcp_url}.`,
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível listar ferramentas em https://mcp.mercadopago.com/mcp.',
      );
    } finally {
      setLoadingMpMcpTools(false);
    }
  };

  const executeMercadoPagoMcpTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpToolName.trim()) {
      setError('Informe ou selecione o nome da ferramenta MCP do Mercado Pago.');
      return;
    }
    let parsedArgs: Record<string, unknown> = {};
    try {
      const decoded = JSON.parse(mcpToolArgs.trim() || '{}') as unknown;
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
        throw new Error('JSON inválido');
      }
      parsedArgs = decoded as Record<string, unknown>;
    } catch {
      setError('Argumentos do MCP precisam estar em formato JSON válido, ex.: {"limit": 5}.');
      return;
    }

    setCallingMpMcp(true);
    setError(null);
    setMpMcpOutput(null);
    try {
      const res = await apiRequest<{ ok: boolean; tool_name: string; result: unknown }>(
        '/api/payments/mercadopago/mcp/call',
        {
          method: 'POST',
          body: JSON.stringify({ tool_name: mcpToolName.trim(), arguments: parsedArgs }),
        },
      );
      setMpMcpOutput(JSON.stringify(res.result, null, 2));
      setFeedback(`Ferramenta "${res.tool_name}" executada no Mercado Pago MCP.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao executar ferramenta no MCP Mercado Pago.');
    } finally {
      setCallingMpMcp(false);
    }
  };

  if (section === 'clients') {
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">Clientes</h1>
          <p className="text-sm text-slate-400">
            Empresas convertidas após confirmação de pagamento, com dados isolados e controle de implantação.
          </p>
        </div>
        <div className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-white/[0.07]">
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="px-4 py-3 font-medium">Nicho · Cidade</th>
                  <th className="px-4 py-3 font-medium">Contato</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Recorrência</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {clients.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3 font-medium text-white">{c.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-400">
                      {c.niche} · {c.city}/{c.state}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-300">
                      {c.contact_name || '—'} · {c.email || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-emerald-400">{c.status}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-200">
                      {formatBRL(c.monthly_fee)}/mês
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  const mpConfigJson = mpStatus
    ? JSON.stringify(mpStatus.mcp_server_config, null, 2)
    : DEFAULT_MP_MCP_JSON;

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
          {section === 'payments'
            ? 'Pagamentos, Pix e Checkout Mercado Pago'
            : 'Vendas, propostas e pedidos'}
        </h1>
        <p className="text-sm text-slate-400">
          {section === 'payments'
            ? 'Configure sua Chave Pix (E-mail, CPF, CNPJ, Telefone ou Aleatória) para envio automático aos clientes e conecte o checkout externo + MCP do Mercado Pago.'
            : 'Fluxo seguro: proposta → pedido → checkout Mercado Pago ou Pix → confirmação validada na API/webhook → cadastro de cliente → implantação.'}
        </p>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
          {error}
        </div>
      )}
      {feedback && (
        <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">
          {feedback}
        </div>
      )}

      {section === 'payments' && (
        <div className="grid xl:grid-cols-2 gap-6">
          {/* Card 1: Chave Pix */}
          <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center">
                  <QrCode className="w-4 h-4 text-emerald-400" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Chave Pix para envio ao cliente
                  </h2>
                  <p className="text-xs text-slate-400">
                    Acessível pelo Comercial via MCP (<span className="font-mono">payment_pix_get</span>) e pelo Agente IA.
                  </p>
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                  pixSettings.configured
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                    : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                }`}
              >
                {pixSettings.configured ? 'Pix ativo' : 'Não configurado'}
              </span>
            </div>

            <form onSubmit={savePixSettings} className="space-y-3.5 text-xs">
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-slate-400">
                    Tipo da chave Pix
                  </label>
                  <select
                    value={pixForm.pix_key_type}
                    onChange={(e) =>
                      setPixForm((prev) => ({
                        ...prev,
                        pix_key_type: e.target.value as PixKeyType,
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
                  >
                    {PIX_KEY_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value || 'auto'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-slate-400">
                    Favorecido / Titular da conta
                  </label>
                  <input
                    value={pixForm.pix_receiver_name}
                    onChange={(e) =>
                      setPixForm((prev) => ({ ...prev, pix_receiver_name: e.target.value }))
                    }
                    placeholder="Nome ou Razão Social"
                    className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-400">
                  Chave Pix (E-mail, CPF, CNPJ, Telefone ou Aleatória)
                </label>
                <div className="flex gap-2">
                  <input
                    value={pixForm.pix_key}
                    onChange={(e) =>
                      setPixForm((prev) => ({ ...prev, pix_key: e.target.value }))
                    }
                    placeholder="Ex.: financeiro@suaagencia.com.br ou 000.000.000-00"
                    className="flex-1 h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-white"
                  />
                  {pixForm.pix_key && (
                    <button
                      type="button"
                      onClick={() => copyText('pix-key', pixForm.pix_key)}
                      className="h-10 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.10] border border-white/[0.10] text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedId === 'pix-key' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copiar
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-400">
                  Instruções padrão para o cliente
                </label>
                <textarea
                  rows={2}
                  value={pixForm.pix_instructions}
                  onChange={(e) =>
                    setPixForm((prev) => ({ ...prev, pix_instructions: e.target.value }))
                  }
                  placeholder="Ex.: Após o pagamento via Pix, envie o comprovante por aqui."
                  className="w-full p-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500">
                  Para limpar a chave, deixe o campo vazio e clique em salvar.
                </span>
                <button
                  type="submit"
                  disabled={savingPix}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {savingPix && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Salvar Chave Pix
                </button>
              </div>
            </form>

            {pixPreview && (
              <div className="rounded-lg bg-[#08090C] border border-white/[0.07] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-400">
                    Prévia da mensagem para enviar no WhatsApp
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('pix-msg', pixPreview)}
                    className="text-[11px] text-[#8EA2FF] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === 'pix-msg' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" /> Copiada
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" /> Copiar mensagem
                      </>
                    )}
                  </button>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs text-slate-300 leading-relaxed">
                  {pixPreview}
                </pre>
              </div>
            )}
          </section>

          {/* Card 2: Checkout Externo Mercado Pago */}
          <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#4F6BFF]/10 border border-[#4F6BFF]/25 flex items-center justify-center">
                  <CreditCard className="w-4 h-4 text-[#8EA2FF]" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Checkout Externo Mercado Pago
                  </h2>
                  <p className="text-xs text-slate-400">
                    Integração direta via <span className="font-mono">api.mercadopago.com</span> e OAuth{' '}
                    <span className="font-mono">/oauth/token</span>.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                    mpStatus?.api_configured
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                      : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                  }`}
                >
                  {mpStatus?.api_configured
                    ? mpStatus.sandbox
                      ? 'API conectada (Sandbox)'
                      : 'API conectada'
                    : 'Token pendente'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowMpConfig((prev) => !prev)}
                  className="px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.10] border border-white/[0.10] text-[11px] text-slate-200 cursor-pointer"
                >
                  {showMpConfig ? 'Ocultar chaves' : 'Configurar API / OAuth'}
                </button>
              </div>
            </div>

            {mpStatus && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11px]">
                <div className="p-2.5 rounded-lg bg-[#08090C] border border-white/[0.06]">
                  <div className="text-slate-500">Access Token</div>
                  <div className="font-mono text-slate-200 mt-0.5 truncate">
                    {mpStatus.has_access_token ? mpStatus.masked_access_token : 'Não informado'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#08090C] border border-white/[0.06]">
                  <div className="text-slate-500">OAuth (/oauth/token)</div>
                  <div className="text-slate-200 mt-0.5">
                    {mpStatus.oauth_configured
                      ? `Pronto (${mpStatus.masked_client_id})`
                      : 'Opcional / não configurado'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#08090C] border border-white/[0.06] col-span-2 sm:col-span-1">
                  <div className="text-slate-500">Webhook MP</div>
                  <div className="text-slate-200 mt-0.5">
                    {mpStatus.has_webhook_secret ? 'Assinatura HMAC ativa' : 'Verificação via API'}
                  </div>
                </div>
              </div>
            )}

            {showMpConfig && (
              <form
                onSubmit={saveMercadoPagoConfig}
                className="p-4 rounded-lg bg-[#08090C] border border-white/[0.08] space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-white inline-flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[#8EA2FF]" />
                    Credenciais Mercado Pago (salvas criptografadas no servidor)
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mpConfigDraft.sandbox}
                      onChange={(e) =>
                        setMpConfigDraft((prev) => ({ ...prev, sandbox: e.target.checked }))
                      }
                    />
                    Modo Sandbox (testes)
                  </label>
                </div>

                <div className="grid sm:grid-cols-2 gap-2.5">
                  <input
                    type="password"
                    value={mpConfigDraft.access_token}
                    onChange={(e) =>
                      setMpConfigDraft((prev) => ({ ...prev, access_token: e.target.value }))
                    }
                    placeholder="MERCADOPAGO_ACCESS_TOKEN (APP_USR-...)"
                    className="h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-white"
                  />
                  <input
                    value={mpConfigDraft.client_id}
                    onChange={(e) =>
                      setMpConfigDraft((prev) => ({ ...prev, client_id: e.target.value }))
                    }
                    placeholder="MERCADOPAGO_CLIENT_ID"
                    className="h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-white"
                  />
                  <input
                    type="password"
                    value={mpConfigDraft.client_secret}
                    onChange={(e) =>
                      setMpConfigDraft((prev) => ({ ...prev, client_secret: e.target.value }))
                    }
                    placeholder="MERCADOPAGO_CLIENT_SECRET"
                    className="h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-white"
                  />
                  <input
                    type="password"
                    value={mpConfigDraft.refresh_token}
                    onChange={(e) =>
                      setMpConfigDraft((prev) => ({ ...prev, refresh_token: e.target.value }))
                    }
                    placeholder="MERCADOPAGO_REFRESH_TOKEN (opcional)"
                    className="h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-white"
                  />
                  <input
                    type="password"
                    value={mpConfigDraft.webhook_secret}
                    onChange={(e) =>
                      setMpConfigDraft((prev) => ({ ...prev, webhook_secret: e.target.value }))
                    }
                    placeholder="MERCADOPAGO_WEBHOOK_SECRET (assinatura)"
                    className="h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-white"
                  />
                  <input
                    value={mpConfigDraft.mcp_url}
                    onChange={(e) =>
                      setMpConfigDraft((prev) => ({ ...prev, mcp_url: e.target.value }))
                    }
                    placeholder="https://mcp.mercadopago.com/mcp"
                    className="h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-white"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={refreshingOauth}
                    onClick={refreshMercadoPagoOauth}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.10] border border-white/[0.10] text-slate-200 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshingOauth ? 'animate-spin' : ''}`} />
                    Obter / Renovar Token (/oauth/token)
                  </button>
                  <button
                    type="submit"
                    disabled={savingMpConfig}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {savingMpConfig && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Salvar credenciais
                  </button>
                </div>
              </form>
            )}

            {/* Gerador de Checkout Externo */}
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-white inline-flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[#8EA2FF]" />
                  Gerar link de checkout externo Mercado Pago
                </span>
                <div className="flex rounded-lg bg-[#08090C] p-0.5 border border-white/[0.08] text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCheckoutMode('order')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      checkoutMode === 'order' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400'
                    }`}
                  >
                    Pedido existente
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckoutMode('custom')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      checkoutMode === 'custom' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400'
                    }`}
                  >
                    Cobrança avulsa
                  </button>
                </div>
              </div>

              {checkoutMode === 'order' ? (
                <div className="flex flex-col sm:flex-row gap-2.5 text-xs">
                  <select
                    value={checkoutDraft.order_id}
                    onChange={(e) =>
                      setCheckoutDraft((prev) => ({ ...prev, order_id: e.target.value }))
                    }
                    className="flex-1 h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
                  >
                    {pendingOrders.length === 0 ? (
                      <option value="">Nenhum pedido pendente disponível</option>
                    ) : (
                      pendingOrders.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.order_number} · {o.lead_name} · {formatBRL(o.amount)}
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    disabled={creatingCheckout || !checkoutDraft.order_id}
                    onClick={() =>
                      generateMercadoPagoCheckoutFor({
                        order_id: checkoutDraft.order_id,
                      })
                    }
                    className="h-10 px-4 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {creatingCheckout && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Gerar checkout MP
                  </button>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
                  <select
                    value={checkoutDraft.lead_id}
                    onChange={(e) =>
                      setCheckoutDraft((prev) => ({ ...prev, lead_id: e.target.value }))
                    }
                    className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
                  >
                    <option value="">Cliente avulso (sem lead)</option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.company_name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={checkoutDraft.title}
                    onChange={(e) =>
                      setCheckoutDraft((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="Descrição do pagamento"
                    className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    value={checkoutDraft.amount}
                    onChange={(e) =>
                      setCheckoutDraft((prev) => ({ ...prev, amount: Number(e.target.value) }))
                    }
                    placeholder="Valor (R$)"
                    className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-white"
                  />
                  <div className="flex gap-2">
                    <input
                      type="email"
                      value={checkoutDraft.payer_email}
                      onChange={(e) =>
                        setCheckoutDraft((prev) => ({ ...prev, payer_email: e.target.value }))
                      }
                      placeholder="E-mail pagador (opcional)"
                      className="flex-1 h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
                    />
                    <button
                      type="button"
                      disabled={creatingCheckout || !(checkoutDraft.amount > 0)}
                      onClick={() =>
                        generateMercadoPagoCheckoutFor({
                          lead_id: checkoutDraft.lead_id || undefined,
                          title: checkoutDraft.title,
                          amount: Number(checkoutDraft.amount),
                          payer_email: checkoutDraft.payer_email || undefined,
                        })
                      }
                      className="h-10 px-4 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {creatingCheckout && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Gerar link
                    </button>
                  </div>
                </div>
              )}

              {safeExternalUrl(lastCheckoutUrl) && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="truncate flex-1 min-w-[200px] font-mono text-emerald-200">
                    {lastCheckoutUrl}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyText('last-mp-url', lastCheckoutUrl || '')}
                      className="px-2.5 py-1 rounded bg-white/[0.08] hover:bg-white/[0.14] text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === 'last-mp-url' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copiar
                    </button>
                    <a
                      href={safeExternalUrl(lastCheckoutUrl) || '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded bg-[#4F6BFF] hover:bg-[#3F59E6] text-white inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Abrir checkout
                    </a>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {section === 'payments' && (
        /* Card 3: MCP do Mercado Pago + Acesso Comercial via MCP */
        <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-center">
                <Server className="w-4 h-4 text-indigo-400" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  MCP do Mercado Pago e Acesso do Comercial via MCP
                </h2>
                <p className="text-xs text-slate-400">
                  Conectado ao servidor <span className="font-mono">mercadopago-mcp-server</span> (
                  <span className="font-mono">{mpStatus?.mcp_url || 'https://mcp.mercadopago.com/mcp'}</span>) e exposto no MCP interno para o Comercial.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyText('mp-mcp-json', mpConfigJson)}
                className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.10] border border-white/[0.10] text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedId === 'mp-mcp-json' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copiar JSON MCP
              </button>
              <button
                type="button"
                disabled={loadingMpMcpTools}
                onClick={loadMercadoPagoMcpTools}
                className="px-3 py-1.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                {loadingMpMcpTools ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                Carregar ferramentas MCP Mercado Pago
              </button>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="rounded-lg bg-[#08090C] border border-white/[0.06] p-4 space-y-2.5">
              <div className="text-[11px] font-medium text-slate-400">
                Configuração MCP Mercado Pago (Streamable HTTP)
              </div>
              <pre className="text-[11px] font-mono text-indigo-200 overflow-x-auto leading-relaxed">
                {mpConfigJson}
              </pre>
              <div className="pt-2 border-t border-white/[0.06] text-[11px] text-slate-400 space-y-1">
                <div className="text-slate-300 font-medium inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Ferramentas liberadas no MCP do ERP para o Comercial:
                </div>
                <div className="font-mono text-[11px] text-slate-400 leading-relaxed">
                  payment_pix_get · payment_pix_update · mercadopago_status · mercadopago_oauth_refresh · mercadopago_create_checkout · mercadopago_check_payment · mercadopago_mcp_list_tools · mercadopago_mcp_call
                </div>
              </div>
            </div>

            <form
              onSubmit={executeMercadoPagoMcpTool}
              className="rounded-lg bg-[#08090C] border border-white/[0.06] p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-300">
                  Executar ferramenta em mercadopago-mcp-server
                </span>
                {mpMcpTools.length > 0 && (
                  <span className="text-[11px] text-emerald-400">
                    {mpMcpTools.length} ferramentas carregadas
                  </span>
                )}
              </div>

              {mpMcpTools.length > 0 ? (
                <select
                  value={mcpToolName}
                  onChange={(e) => setMcpToolName(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-white"
                >
                  {mpMcpTools.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={mcpToolName}
                  onChange={(e) => setMcpToolName(e.target.value)}
                  placeholder="Nome da ferramenta (clique em Carregar ferramentas acima)"
                  className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-white"
                />
              )}

              <textarea
                rows={3}
                value={mcpToolArgs}
                onChange={(e) => setMcpToolArgs(e.target.value)}
                placeholder='{"query": "pix"}'
                className="w-full p-2.5 rounded-lg bg-[#0E1117] border border-white/[0.10] font-mono text-[11px] text-white"
              />

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={callingMpMcp}
                  className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {callingMpMcp && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Executar no Mercado Pago MCP
                </button>
              </div>

              {mpMcpOutput && (
                <pre className="max-h-48 overflow-auto p-2.5 rounded bg-[#0E1117] border border-white/[0.06] font-mono text-[11px] text-slate-200">
                  {mpMcpOutput}
                </pre>
              )}
            </form>
          </div>
        </section>
      )}

      {section === 'sales' && (
        <>
          <form
            onSubmit={createProposal}
            className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4"
          >
            <h2 className="font-display text-base font-semibold text-white">Nova proposta comercial</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <select
                value={form.lead_id}
                onChange={(e) => setForm({ ...form, lead_id: e.target.value })}
                className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
              >
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.company_name}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Título da proposta"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
              />
              <div className="flex items-center justify-between px-3 rounded-lg bg-[#131720] border border-white/[0.06] font-mono tabular-nums text-white">
                <span className="text-slate-400">Total inicial:</span>
                <span>
                  {formatBRL(
                    Number(form.setup_fee) +
                      Number(form.hosting_fee) +
                      Number(form.domain_fee) +
                      Number(form.maintenance_fee),
                  )}
                </span>
              </div>
              <input
                type="number"
                step="0.01"
                placeholder="Implantação"
                value={form.setup_fee}
                onChange={(e) => setForm({ ...form, setup_fee: Number(e.target.value) })}
                className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
              />
              <input
                type="number"
                step="0.01"
                placeholder="Hospedagem"
                value={form.hosting_fee}
                onChange={(e) => setForm({ ...form, hosting_fee: Number(e.target.value) })}
                className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
              />
              <input
                type="number"
                step="0.01"
                placeholder="Domínio"
                value={form.domain_fee}
                onChange={(e) => setForm({ ...form, domain_fee: Number(e.target.value) })}
                className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Registrar proposta
              </button>
            </div>
          </form>

          <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <h2 className="font-display text-base font-semibold text-white">Propostas emitidas</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                    <th className="pb-2.5 font-medium">Cliente</th>
                    <th className="pb-2.5 font-medium">Implantação · Hosp. · Dom.</th>
                    <th className="pb-2.5 font-medium">Status</th>
                    <th className="pb-2.5 font-medium text-right">Total</th>
                    <th className="pb-2.5 font-medium text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {proposals.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 pr-3 font-medium text-white">{p.lead_name}</td>
                      <td className="py-3 pr-3 font-mono tabular-nums text-xs text-slate-400">
                        {formatBRL(p.setup_fee)} · {formatBRL(p.hosting_fee)} · {formatBRL(p.domain_fee)}
                      </td>
                      <td className="py-3 pr-3 text-xs text-slate-300">{p.status}</td>
                      <td className="py-3 pr-3 text-right font-mono tabular-nums text-xs text-white">
                        {formatBRL(p.total_initial)}
                      </td>
                      <td className="py-3 text-right">
                        {p.status !== 'aceita' ? (
                          <button
                            type="button"
                            onClick={() => generateOrder(p.id)}
                            className="text-xs text-[#8EA2FF] hover:text-white cursor-pointer"
                          >
                            Gerar pedido
                          </button>
                        ) : (
                          <span className="text-xs text-slate-500">Convertida</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Pedidos */}
      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-white">Pedidos e checkout externo</h2>
          <span className="text-[11px] text-slate-500">
            Confirmação oficial via API Mercado Pago / Webhook assinado
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                <th className="pb-2.5 font-medium">Pedido</th>
                <th className="pb-2.5 font-medium">Empresa</th>
                <th className="pb-2.5 font-medium">Provedor</th>
                <th className="pb-2.5 font-medium">Status</th>
                <th className="pb-2.5 font-medium">Checkout</th>
                <th className="pb-2.5 font-medium text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {orders.map((o) => {
                const checkoutHref = safeExternalUrl(o.checkout_url);
                return (
                  <tr key={o.id}>
                    <td className="py-3 pr-3 font-mono tabular-nums text-xs text-white">
                      {o.order_number}
                    </td>
                    <td className="py-3 pr-3 text-xs text-slate-200">{o.lead_name}</td>
                    <td className="py-3 pr-3 text-xs text-slate-400">
                      {o.provider || (checkoutHref ? 'mercadopago' : 'pix / manual')}
                    </td>
                    <td
                      className={`py-3 pr-3 text-xs ${
                        o.status === 'pago' ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {o.status.replace('_', ' ')}
                    </td>
                    <td className="py-3 pr-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        {checkoutHref ? (
                          <>
                            <a
                              href={checkoutHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#8EA2FF] hover:text-white"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Abrir link
                            </a>
                            <button
                              type="button"
                              onClick={() => copyText(`ord-${o.id}`, checkoutHref)}
                              className="text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedId === `ord-${o.id}` ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Copiar
                            </button>
                          </>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}

                        {o.status === 'aguardando_pagamento' && (
                          <>
                            <button
                              type="button"
                              disabled={creatingCheckout}
                              onClick={() =>
                                generateMercadoPagoCheckoutFor({ order_id: o.id })
                              }
                              className="text-[11px] px-2 py-0.5 rounded bg-[#4F6BFF]/15 text-[#9CB0FF] hover:bg-[#4F6BFF]/25 cursor-pointer"
                            >
                              {checkoutHref ? 'Novo link MP' : 'Gerar link MP'}
                            </button>
                            <button
                              type="button"
                              disabled={checkingOrderId === o.id}
                              onClick={() => checkOrderPaymentOnMp(o)}
                              className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 inline-flex items-center gap-1 cursor-pointer"
                            >
                              {checkingOrderId === o.id && (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              )}
                              Verificar MP
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums text-xs text-white">
                      {formatBRL(o.amount)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pagamentos confirmados */}
      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#6D85FF]" />
            <h2 className="font-display text-base font-semibold text-white">
              Pagamentos e comprovantes internos
            </h2>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            POST /api/webhooks/mercadopago · /api/webhooks/payments
          </span>
        </div>
        <p className="text-xs text-slate-500">
          Nenhum pedido é marcado como pago por simples retorno do navegador. Somente confirmação direta na API do Mercado Pago ou webhooks com assinatura HMAC válida (<span className="font-mono">x-signature</span> / <span className="font-mono">x-webhook-signature</span>) e chave de idempotência confirmam o recebimento.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                <th className="pb-2.5 font-medium">Comprovante</th>
                <th className="pb-2.5 font-medium">Pedido</th>
                <th className="pb-2.5 font-medium">Método · Provedor</th>
                <th className="pb-2.5 font-medium">Confirmação</th>
                <th className="pb-2.5 font-medium text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 pr-3 font-mono text-xs text-white">{p.receipt_code}</td>
                  <td className="py-3 pr-3 font-mono text-xs text-slate-300">{p.order_number}</td>
                  <td className="py-3 pr-3 text-xs text-slate-400 uppercase">
                    {p.method} · {p.provider}
                  </td>
                  <td className="py-3 pr-3 font-mono tabular-nums text-xs text-emerald-400">
                    {formatDateBR(p.confirmed_at, true)}
                  </td>
                  <td className="py-3 text-right font-mono tabular-nums text-xs text-white">
                    {formatBRL(p.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
