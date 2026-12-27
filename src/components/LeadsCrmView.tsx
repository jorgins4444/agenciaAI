import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Copy,
  ExternalLink,
  Globe,
  Instagram,
  Kanban,
  Loader2,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldBan,
  ShieldCheck,
  Sparkles,
  Square,
  Table as TableIcon,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  ALL_NICHES,
  BRAZIL_STATES,
  DEMO_STYLE_PRESET_LABELS,
  FOOD_NICHES,
  LEAD_STATUS_LABELS,
  LEAD_STATUS_ORDER,
  LEAD_STATUS_TONE,
  WEBSITE_STATUS_LABELS,
  formatBRL,
  formatDateBR,
  safeExternalUrl,
} from '../lib/formatters';
import type {
  BrandEnrichmentProfile,
  Conversation,
  Demonstration,
  Lead,
  LeadStatus,
  SuppressionEntry,
} from '../types/domain';

interface LeadsCrmViewProps {
  onDataChanged: () => void;
  defaultFilterStatus?: string;
  heading?: string;
  onOpenConversation?: (conversation: Conversation) => void;
}

interface DuplicatePhoneGroupLead {
  id: string;
  company_name: string;
  contact_name: string;
  phone: string;
  whatsapp: string;
  email: string;
  city: string;
  state: string;
  niche: string;
  status: LeadStatus;
  consent_status: string;
  opportunity_score: number;
  source_name: string;
  created_at: string;
  updated_at: string;
  completeness: number;
}

interface DuplicatePhoneGroup {
  phone_key: string;
  display_phone: string;
  count: number;
  recommended_keep_id: string;
  leads: DuplicatePhoneGroupLead[];
}

interface DuplicatePhoneReport {
  groups: DuplicatePhoneGroup[];
  total_groups: number;
  total_duplicate_leads: number;
  total_removable_leads: number;
}

export const LeadsCrmView: React.FC<LeadsCrmViewProps> = ({
  onDataChanged,
  defaultFilterStatus = '',
  heading = 'CRM e gerenciamento de leads',
  onOpenConversation,
}) => {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [exampleLeadsCount, setExampleLeadsCount] = useState(0);
  const [cleaningExamples, setCleaningExamples] = useState(false);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [deleteAllConfirm, setDeleteAllConfirm] = useState('');
  const [deletingAll, setDeletingAll] = useState(false);
  const [duplicatesReport, setDuplicatesReport] = useState<DuplicatePhoneReport | null>(null);
  const [loadingDuplicates, setLoadingDuplicates] = useState(false);
  const [selectedDupIds, setSelectedDupIds] = useState<Set<string>>(new Set());
  const [deletingDuplicates, setDeletingDuplicates] = useState(false);
  const [confirmDeleteDupIds, setConfirmDeleteDupIds] = useState<string[] | null>(null);
  const [suppression, setSuppression] = useState<SuppressionEntry[]>([]);
  const [viewMode, setViewMode] = useState<'table' | 'kanban' | 'duplicates' | 'suppression'>('table');
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [nicheFilter, setNicheFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState(defaultFilterStatus);
  const [sortBy, setSortBy] = useState<'updated' | 'score' | 'name'>('updated');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [noteText, setNoteText] = useState('');
  const [consentOrigin, setConsentOrigin] = useState('');
  const [supIdentifier, setSupIdentifier] = useState('');
  const [supReason, setSupReason] = useState('');
  const [startingConversationId, setStartingConversationId] = useState<string | null>(null);
  const [enrichingLeadId, setEnrichingLeadId] = useState<string | null>(null);
  const [generatingCatalogId, setGeneratingCatalogId] = useState<string | null>(null);
  const [generatedDemoBanner, setGeneratedDemoBanner] = useState<{
    leadName: string;
    slug: string;
    publicUrl: string;
  } | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [form, setForm] = useState({
    company_name: '',
    contact_name: '',
    phone: '',
    whatsapp: '',
    email: '',
    address: '',
    neighborhood: '',
    city: '',
    state: 'SP',
    niche: 'Pizzaria',
    current_website: '',
    website_status: 'nao_verificado' as Lead['website_status'],
    instagram: '',
    notes: '',
  });

  const isExampleLead = (lead: Lead) =>
    /^place_ex_\d+/i.test(lead.source_external_id || '') ||
    /\(exemplo\)|fict[ií]ci/i.test(lead.company_name || '') ||
    /\(exemplo\)|fict[ií]ci/i.test(lead.source_name || '') ||
    /-exemplo\.com|example\.com/i.test(`${lead.email || ''} ${lead.current_website || ''} ${lead.source_url || ''}`);

  const loadDuplicates = () => {
    setLoadingDuplicates(true);
    apiRequest<DuplicatePhoneReport>('/api/leads/duplicates')
      .then((res) => {
        setDuplicatesReport(res);
        setSelectedDupIds((prev) => {
          if (prev.size === 0) return prev;
          const validIds = new Set<string>();
          for (const g of res.groups) {
            for (const item of g.leads) {
              if (prev.has(item.id)) validIds.add(item.id);
            }
          }
          return validIds;
        });
      })
      .catch(() => {
        // Silencia erro secundário ao atualizar contagem; erro principal aparece ao abrir a aba
      })
      .finally(() => setLoadingDuplicates(false));
  };

  const loadLeads = () => {
    setLoading(true);
    apiRequest<{
      leads: Lead[];
      example_leads_count?: number;
      suppression_list: SuppressionEntry[];
    }>('/api/leads')
      .then((res) => {
        setLeads(res.leads);
        setExampleLeadsCount(
          typeof res.example_leads_count === 'number'
            ? res.example_leads_count
            : res.leads.filter(isExampleLead).length,
        );
        setSuppression(res.suppression_list);
        if (selectedLead) {
          const updated = res.leads.find((l) => l.id === selectedLead.id) || null;
          setSelectedLead(updated);
        }
        loadDuplicates();
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Erro ao carregar leads.'),
      )
      .finally(() => setLoading(false));
  };

  const toggleDupSelection = (id: string) => {
    setSelectedDupIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectExtraDuplicates = () => {
    if (!duplicatesReport) return;
    const keepIds = new Set(duplicatesReport.groups.map((g) => g.recommended_keep_id));
    const extras = new Set<string>();
    for (const group of duplicatesReport.groups) {
      for (const lead of group.leads) {
        if (!keepIds.has(lead.id)) {
          extras.add(lead.id);
        }
      }
    }
    setSelectedDupIds(extras);
  };

  const handleConfirmDeleteDuplicates = async () => {
    if (!confirmDeleteDupIds || confirmDeleteDupIds.length === 0) return;
    setError(null);
    setFeedback(null);
    setDeletingDuplicates(true);
    try {
      const res = await apiRequest<{
        deleted_count: number;
        deleted_ids: string[];
        duplicates: DuplicatePhoneReport;
      }>('/api/leads/duplicates/delete', {
        method: 'POST',
        body: JSON.stringify({ lead_ids: confirmDeleteDupIds }),
      });
      setConfirmDeleteDupIds(null);
      setDuplicatesReport(res.duplicates);
      setSelectedDupIds(new Set());
      if (selectedLead && res.deleted_ids.includes(selectedLead.id)) {
        setSelectedLead(null);
      }
      setFeedback(
        res.deleted_count > 0
          ? `${res.deleted_count} contato(s) duplicado(s) removido(s) com sucesso.`
          : 'Nenhum contato foi removido.',
      );
      loadLeads();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao apagar contatos duplicados.');
    } finally {
      setDeletingDuplicates(false);
    }
  };

  const handleCleanupExamples = async () => {
    setError(null);
    setFeedback(null);
    setCleaningExamples(true);
    try {
      const res = await apiRequest<{ removed_count: number }>('/api/leads/cleanup-examples', {
        method: 'POST',
      });
      setSelectedLead(null);
      setFeedback(
        res.removed_count > 0
          ? `${res.removed_count} lead(s) de exemplo fictício removido(s) da base.`
          : 'Nenhum lead de exemplo fictício encontrado na base.',
      );
      loadLeads();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao remover leads de exemplo.');
    } finally {
      setCleaningExamples(false);
    }
  };

  const handleDeleteAllLeads = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteAllConfirm.trim().toUpperCase() !== 'APAGAR') return;
    setError(null);
    setFeedback(null);
    setDeletingAll(true);
    try {
      const res = await apiRequest<{ deleted_count: number; total_removed: number }>(
        '/api/leads/delete-all',
        {
          method: 'POST',
          body: JSON.stringify({ confirm_text: deleteAllConfirm.trim() }),
        },
      );
      setDeleteAllOpen(false);
      setDeleteAllConfirm('');
      setSelectedLead(null);
      setFeedback(
        res.deleted_count > 0 || res.total_removed > 0
          ? `Todos os leads foram apagados permanentemente (${res.deleted_count} lead(s) ativo(s)).`
          : 'A base de leads já estava vazia.',
      );
      loadLeads();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao apagar todos os leads.');
    } finally {
      setDeletingAll(false);
    }
  };

  useEffect(() => {
    loadLeads();
  }, []);

  const normalizeFilterText = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const availableStates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const lead of leads) {
      const uf = (lead.state || '').trim().toUpperCase();
      if (!uf) continue;
      counts.set(uf, (counts.get(uf) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
  }, [leads]);

  const availableCities = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const lead of leads) {
      const uf = (lead.state || '').trim().toUpperCase();
      if (stateFilter && uf !== stateFilter) continue;
      const cityLabel = (lead.city || '').trim();
      if (!cityLabel) continue;
      const key = normalizeFilterText(cityLabel);
      const prev = counts.get(key);
      if (prev) prev.count += 1;
      else counts.set(key, { label: cityLabel, count: 1 });
    }
    return Array.from(counts.entries()).sort((a, b) =>
      a[1].label.localeCompare(b[1].label, 'pt-BR'),
    );
  }, [leads, stateFilter]);

  const availableNiches = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of ALL_NICHES) {
      map.set(normalizeFilterText(n), n);
    }
    for (const lead of leads) {
      const label = (lead.niche || '').trim();
      if (!label) continue;
      const key = normalizeFilterText(label);
      if (!map.has(key)) map.set(key, label);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [leads]);

  const hasActiveFilters = Boolean(
    search.trim() || stateFilter || cityFilter || nicheFilter || statusFilter !== defaultFilterStatus,
  );

  const handleStateFilterChange = (nextState: string) => {
    setStateFilter(nextState);
    if (nextState && cityFilter) {
      const cityExistsInState = leads.some(
        (l) =>
          (l.state || '').trim().toUpperCase() === nextState &&
          normalizeFilterText(l.city || '') === cityFilter,
      );
      if (!cityExistsInState) setCityFilter('');
    }
  };

  const handleClearFilters = () => {
    setSearch('');
    setStateFilter('');
    setCityFilter('');
    setNicheFilter('');
    setStatusFilter(defaultFilterStatus);
  };

  const filteredLeads = useMemo(() => {
    let rows = [...leads];
    const q = normalizeFilterText(search);
    if (q) {
      rows = rows.filter(
        (l) =>
          normalizeFilterText(l.company_name).includes(q) ||
          normalizeFilterText(l.contact_name).includes(q) ||
          normalizeFilterText(l.city).includes(q) ||
          normalizeFilterText(l.state).includes(q) ||
          normalizeFilterText(l.niche).includes(q) ||
          normalizeFilterText(l.neighborhood || '').includes(q) ||
          l.phone.includes(q) ||
          l.whatsapp.includes(q),
      );
    }
    if (stateFilter) {
      rows = rows.filter((l) => (l.state || '').trim().toUpperCase() === stateFilter);
    }
    if (cityFilter) {
      rows = rows.filter((l) => normalizeFilterText(l.city || '') === cityFilter);
    }
    if (nicheFilter) {
      rows = rows.filter((l) => normalizeFilterText(l.niche || '') === nicheFilter);
    }
    if (statusFilter) rows = rows.filter((l) => l.status === statusFilter);
    if (sortBy === 'score') rows.sort((a, b) => b.opportunity_score - a.opportunity_score);
    else if (sortBy === 'name') rows.sort((a, b) => a.company_name.localeCompare(b.company_name, 'pt-BR'));
    else rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return rows;
  }, [leads, search, stateFilter, cityFilter, nicheFilter, statusFilter, sortBy]);

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreateError(null);
    setFeedback(null);
    try {
      const segment = (FOOD_NICHES as readonly string[]).includes(form.niche) ? 'food' : 'servicos';
      await apiRequest('/api/leads', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          segment,
          category: segment === 'food' ? 'Alimentação' : 'Serviços',
        }),
      });
      setCreateOpen(false);
      setCreateError(null);
      setForm({
        company_name: '',
        contact_name: '',
        phone: '',
        whatsapp: '',
        email: '',
        address: '',
        neighborhood: '',
        city: '',
        state: 'SP',
        niche: 'Pizzaria',
        current_website: '',
        website_status: 'nao_verificado',
        instagram: '',
        notes: '',
      });
      setFeedback('Lead cadastrado com sucesso.');
      loadLeads();
      onDataChanged();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao criar lead.';
      setCreateError(msg);
      setError(msg);
    }
  };

  const handleStatusChange = async (leadId: string, status: LeadStatus) => {
    try {
      await apiRequest(`/api/leads/${leadId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      loadLeads();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao alterar etapa.');
    }
  };

  const handleAddNote = async () => {
    if (!selectedLead || !noteText.trim()) return;
    try {
      await apiRequest(`/api/leads/${selectedLead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ note_to_add: noteText.trim() }),
      });
      setNoteText('');
      loadLeads();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar anotação.');
    }
  };

  const handleConsent = async (status: 'autorizado' | 'revogado') => {
    if (!selectedLead || !consentOrigin.trim()) {
      setError('Informe a origem da autorização ou revogação.');
      return;
    }
    try {
      await apiRequest(`/api/leads/${selectedLead.id}/consent`, {
        method: 'POST',
        body: JSON.stringify({
          channel: 'whatsapp',
          status,
          origin: consentOrigin.trim(),
        }),
      });
      setConsentOrigin('');
      setFeedback(
        status === 'autorizado'
          ? 'Autorização de contato registrada.'
          : 'Revogação registrada e contato adicionado à supressão.',
      );
      loadLeads();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar consentimento.');
    }
  };

  const handleSoftDelete = async (leadId: string) => {
    try {
      await apiRequest(`/api/leads/${leadId}`, { method: 'DELETE' });
      setSelectedLead(null);
      setFeedback('Lead arquivado (exclusão lógica).');
      loadLeads();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao arquivar lead.');
    }
  };

  const handleStartConversation = async (lead: Lead, authorizeContact = false) => {
    setError(null);
    setDrawerError(null);
    setFeedback(null);
    const phone = (lead.whatsapp || lead.phone || '').trim();
    if (!phone) {
      const msg = 'Este lead não possui WhatsApp ou telefone cadastrado para iniciar conversa.';
      setError(msg);
      setDrawerError(msg);
      return;
    }
    if (lead.consent_status === 'revogado') {
      const msg = 'Não é permitido iniciar conversa: consentimento revogado para este lead.';
      setError(msg);
      setDrawerError(msg);
      return;
    }
    setStartingConversationId(lead.id);
    try {
      const res = await apiRequest<{
        ok: boolean;
        created?: boolean;
        conversation: Conversation;
      }>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: lead.id,
          authorize_contact: authorizeContact,
        }),
      });
      if (!res.conversation) {
        throw new Error('Não foi possível abrir a conversa.');
      }
      onDataChanged();
      if (authorizeContact) {
        loadLeads();
      }
      setSelectedLead(null);
      if (onOpenConversation) {
        onOpenConversation(res.conversation);
      } else {
        setFeedback(`Conversa iniciada para ${lead.company_name}.`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao iniciar conversa.';
      setError(msg);
      setDrawerError(msg);
    } finally {
      setStartingConversationId(null);
    }
  };

  const handleEnrichBrand = async (lead: Lead) => {
    setDrawerError(null);
    setError(null);
    setFeedback(null);
    setEnrichingLeadId(lead.id);
    try {
      const res = await apiRequest<{ lead: Lead; brand_profile: BrandEnrichmentProfile }>(
        `/api/leads/${lead.id}/enrich-brand`,
        {
          method: 'POST',
          body: JSON.stringify({
            website_url: lead.current_website || undefined,
            instagram_url: lead.instagram || undefined,
          }),
        },
      );
      setLeads((prev) => prev.map((l) => (l.id === res.lead.id ? res.lead : l)));
      setSelectedLead(res.lead);
      setFeedback(
        `Presença digital pesquisada para ${res.lead.company_name}: ${res.brand_profile.product_photos.length} foto(s) extraída(s).`,
      );
      onDataChanged();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao pesquisar site e Instagram.';
      setDrawerError(msg);
      setError(msg);
    } finally {
      setEnrichingLeadId(null);
    }
  };

  const handleGenerateAiCatalog = async (lead: Lead) => {
    setDrawerError(null);
    setError(null);
    setFeedback(null);
    setGeneratedDemoBanner(null);
    setGeneratingCatalogId(lead.id);
    try {
      const res = await apiRequest<{
        demo: Demonstration;
        brand_profile: BrandEnrichmentProfile;
      }>('/api/demos/generate-ai-catalog', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: lead.id,
          refresh_brand: !lead.brand_profile,
        }),
      });
      setGeneratedDemoBanner({
        leadName: lead.company_name,
        slug: res.demo.slug,
        publicUrl: res.demo.public_url,
      });
      setFeedback(`Catálogo Digital IA criado para ${lead.company_name}.`);
      loadLeads();
      onDataChanged();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao gerar Catálogo Digital IA.';
      setDrawerError(msg);
      setError(msg);
    } finally {
      setGeneratingCatalogId(null);
    }
  };

  const handleAddSuppression = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/suppression', {
        method: 'POST',
        body: JSON.stringify({
          identifier: supIdentifier,
          channel: 'todos',
          reason: supReason,
        }),
      });
      setSupIdentifier('');
      setSupReason('');
      loadLeads();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao adicionar supressão.');
    }
  };

  const kanbanColumns: LeadStatus[] = [
    'novo',
    'qualificado',
    'demo_criada',
    'aguardando_autorizacao',
    'autorizado_contato',
    'proposta_enviada',
    'em_negociacao',
    'venda_concluida',
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">{heading}</h1>
          <p className="text-sm text-slate-400">
            Visualização em tabela e Kanban, detecção de duplicidade, exclusão lógica, consentimento LGPD e lista de supressão.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={leads.length === 0 || deletingAll}
            onClick={() => {
              setDeleteAllConfirm('');
              setDeleteAllOpen(true);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 disabled:cursor-not-allowed border border-rose-500/30 text-rose-300 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Apagar todos
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Novo lead
          </button>
        </div>
      </div>

      {duplicatesReport && duplicatesReport.total_groups > 0 && viewMode !== 'duplicates' && (
        <div className="p-4 rounded-xl bg-amber-500/8 border border-amber-500/25 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-start gap-2.5">
            <Copy className="w-4 h-4 mt-0.5 shrink-0 text-amber-300" />
            <div>
              Encontrados <strong className="font-mono tabular-nums">{duplicatesReport.total_groups}</strong>{' '}
              número(s) de telefone repetido(s) em{' '}
              <strong className="font-mono tabular-nums">{duplicatesReport.total_duplicate_leads}</strong>{' '}
              contato(s). Revise e apague os excedentes mantendo apenas um cadastro por número.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setViewMode('duplicates');
              loadDuplicates();
            }}
            className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#08090C] font-semibold cursor-pointer whitespace-nowrap"
          >
            Revisar duplicados
          </button>
        </div>
      )}

      {exampleLeadsCount > 0 && (
        <div className="p-4 rounded-xl bg-amber-500/8 border border-amber-500/25 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-300" />
            <div>
              Foram identificados <strong>{exampleLeadsCount} lead(s) de exemplo fictício</strong> nesta base (gerados na carga inicial de demonstração).
              Você pode removê-los em um clique para manter apenas clientes reais.
            </div>
          </div>
          <button
            type="button"
            disabled={cleaningExamples}
            onClick={handleCleanupExamples}
            className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-[#08090C] font-semibold cursor-pointer whitespace-nowrap"
          >
            {cleaningExamples ? 'Removendo...' : 'Remover leads de exemplo'}
          </button>
        </div>
      )}

      {/* Barra de controles */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 rounded-lg bg-[#0E1117] border border-white/[0.07]">
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              viewMode === 'table' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <TableIcon className="w-3.5 h-3.5" />
            Tabela
          </button>
          <button
            type="button"
            onClick={() => setViewMode('kanban')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              viewMode === 'kanban' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Kanban className="w-3.5 h-3.5" />
            Kanban
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('duplicates');
              loadDuplicates();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              viewMode === 'duplicates'
                ? 'bg-[#4F6BFF] text-white'
                : duplicatesReport && duplicatesReport.total_groups > 0
                  ? 'text-amber-300 hover:text-white'
                  : 'text-slate-400 hover:text-white'
            }`}
          >
            <Phone className="w-3.5 h-3.5" />
            Duplicados ({duplicatesReport?.total_groups ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('suppression')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              viewMode === 'suppression' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <ShieldBan className="w-3.5 h-3.5" />
            Supressão ({suppression.length})
          </button>
        </div>

        {(viewMode === 'table' || viewMode === 'kanban') && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-mono tabular-nums">
              {filteredLeads.length} de {leads.length} leads
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="text-[#8EA2FF] hover:text-white cursor-pointer"
              >
                Limpar filtros
              </button>
            )}
          </div>
        )}
      </div>

      {(viewMode === 'table' || viewMode === 'kanban') && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 p-3 rounded-xl bg-[#0E1117] border border-white/[0.07]">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar empresa, cidade, nicho, telefone..."
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#08090C] border border-white/[0.08] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#4F6BFF]"
            />
          </div>
          <select
            aria-label="Filtrar por estado"
            value={stateFilter}
            onChange={(e) => handleStateFilterChange(e.target.value)}
            className="h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.08] text-xs text-slate-200 focus:outline-none focus:border-[#4F6BFF]"
          >
            <option value="">Todos os estados</option>
            {availableStates.map(([uf, count]) => (
              <option key={uf} value={uf}>
                {uf} ({count})
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrar por cidade"
            value={cityFilter}
            onChange={(e) => setCityFilter(e.target.value)}
            className="h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.08] text-xs text-slate-200 focus:outline-none focus:border-[#4F6BFF]"
          >
            <option value="">
              {stateFilter ? `Todas as cidades (${stateFilter})` : 'Todas as cidades'}
            </option>
            {availableCities.map(([key, info]) => (
              <option key={key} value={key}>
                {info.label} ({info.count})
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrar por nicho"
            value={nicheFilter}
            onChange={(e) => setNicheFilter(e.target.value)}
            className="h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.08] text-xs text-slate-200 focus:outline-none focus:border-[#4F6BFF]"
          >
            <option value="">Todos os nichos</option>
            {availableNiches.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Filtrar por etapa"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 px-2 rounded-lg bg-[#08090C] border border-white/[0.08] text-xs text-slate-200 focus:outline-none focus:border-[#4F6BFF]"
            >
              <option value="">Etapas</option>
              {LEAD_STATUS_ORDER.map((st) => (
                <option key={st} value={st}>
                  {LEAD_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
            <select
              aria-label="Ordenar leads"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'updated' | 'score' | 'name')}
              className="h-9 px-2 rounded-lg bg-[#08090C] border border-white/[0.08] text-xs text-slate-200 focus:outline-none focus:border-[#4F6BFF]"
            >
              <option value="updated">Recentes</option>
              <option value="score">Pontuação</option>
              <option value="name">A–Z</option>
            </select>
          </div>
        </div>
      )}

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-4 py-2.5">
          {error}
        </div>
      )}
      {feedback && (
        <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-4 py-2.5">
          {feedback}
        </div>
      )}

      {/* Tabela */}
      {viewMode === 'table' && (
        <div className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-white/[0.07]">
                  <th className="px-4 py-3 font-medium">Empresa</th>
                  <th className="px-4 py-3 font-medium">Nicho · Cidade</th>
                  <th className="px-4 py-3 font-medium">Etapa</th>
                  <th className="px-4 py-3 font-medium">Consentimento</th>
                  <th className="px-4 py-3 font-medium text-right">Pontuação</th>
                  <th className="px-4 py-3 font-medium text-right">Estimativa</th>
                  <th className="px-4 py-3 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-500">
                      Carregando registros...
                    </td>
                  </tr>
                ) : filteredLeads.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-500">
                      Nenhum lead encontrado com os filtros atuais.
                    </td>
                  </tr>
                ) : (
                  filteredLeads.map((lead) => {
                    const hasPhone = Boolean((lead.whatsapp || lead.phone || '').trim());
                    const blocked = lead.consent_status === 'revogado';
                    const isStarting = startingConversationId === lead.id;
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => {
                          setDrawerError(null);
                          setSelectedLead(lead);
                        }}
                        className="hover:bg-white/[0.025] cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-100 flex flex-wrap items-center gap-2">
                            <span>{lead.company_name}</span>
                            {isExampleLead(lead) && (
                              <span className="text-[10px] font-medium text-amber-300 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded">
                                Exemplo fictício
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {lead.contact_name || 'Responsável não informado'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-400">
                          {lead.niche} · {lead.city}/{lead.state}
                        </td>
                        <td className={`px-4 py-3 text-xs font-medium ${LEAD_STATUS_TONE[lead.status]}`}>
                          {LEAD_STATUS_LABELS[lead.status]}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span
                            className={
                              lead.consent_status === 'autorizado'
                                ? 'text-emerald-400'
                                : lead.consent_status === 'revogado'
                                  ? 'text-rose-400'
                                  : 'text-amber-300'
                            }
                          >
                            {lead.consent_status === 'autorizado'
                              ? 'Autorizado'
                              : lead.consent_status === 'revogado'
                                ? 'Revogado'
                                : 'Pendente'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-200">
                          {lead.opportunity_score}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-200">
                          {formatBRL(lead.estimated_value)}
                        </td>
                        <td
                          className="px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={!hasPhone || blocked || isStarting}
                            onClick={() => handleStartConversation(lead)}
                            title={
                              blocked
                                ? 'Consentimento revogado'
                                : !hasPhone
                                  ? 'Lead sem telefone ou WhatsApp'
                                  : 'Iniciar conversa no módulo Conversas'
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#4F6BFF]/15 hover:bg-[#4F6BFF] disabled:opacity-40 disabled:cursor-not-allowed border border-[#4F6BFF]/35 text-[#A5B4FF] hover:text-white text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap"
                          >
                            {isStarting ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <MessageSquare className="w-3.5 h-3.5" />
                            )}
                            Iniciar conversa
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Kanban */}
      {viewMode === 'kanban' && (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {kanbanColumns.map((col) => {
            const colLeads = filteredLeads.filter((l) => l.status === col);
            return (
              <div
                key={col}
                className="w-72 shrink-0 rounded-xl bg-[#0E1117] border border-white/[0.07] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between text-xs px-1">
                  <span className="font-semibold text-slate-200">{LEAD_STATUS_LABELS[col]}</span>
                  <span className="font-mono tabular-nums text-slate-500">{colLeads.length}</span>
                </div>
                <div className="space-y-2.5">
                  {colLeads.map((lead) => {
                    const hasPhone = Boolean((lead.whatsapp || lead.phone || '').trim());
                    const blocked = lead.consent_status === 'revogado';
                    const isStarting = startingConversationId === lead.id;
                    return (
                      <div
                        key={lead.id}
                        onClick={() => {
                          setDrawerError(null);
                          setSelectedLead(lead);
                        }}
                        className="p-3.5 rounded-lg bg-[#131720] hover:bg-[#181D29] cursor-pointer space-y-2 transition-colors"
                      >
                        <div className="text-xs font-medium text-white leading-snug">
                          {lead.company_name}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {lead.niche} · {lead.city}
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 pt-1">
                          <span>{lead.opportunity_score} pts</span>
                          <span>{formatBRL(lead.estimated_value)}</span>
                        </div>
                        <button
                          type="button"
                          disabled={!hasPhone || blocked || isStarting}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleStartConversation(lead);
                          }}
                          className="w-full mt-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#4F6BFF]/15 hover:bg-[#4F6BFF] disabled:opacity-40 disabled:cursor-not-allowed border border-[#4F6BFF]/30 text-[#A5B4FF] hover:text-white text-[11px] font-medium cursor-pointer transition-colors"
                        >
                          {isStarting ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <MessageSquare className="w-3 h-3" />
                          )}
                          Iniciar conversa
                        </button>
                      </div>
                    );
                  })}
                  {colLeads.length === 0 && (
                    <div className="py-6 text-center text-[11px] text-slate-600">Sem registros</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Ferramenta de contatos com mesmo telefone */}
      {viewMode === 'duplicates' && (
        <div className="space-y-4">
          <div className="p-5 rounded-xl bg-[#0E1117] border border-white/[0.07] flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-white">
                Identificar e apagar contatos duplicados por telefone
              </h2>
              <p className="text-xs text-slate-400">
                Novos cadastros e importações já são bloqueados por telefone, e-mail e nome. Use esta ferramenta para limpar números repetidos que já estavam na base.
              </p>
              {duplicatesReport && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pt-2 text-xs text-slate-300 font-mono tabular-nums">
                  <span>
                    <strong className="text-white">{duplicatesReport.total_groups}</strong> número(s) duplicado(s)
                  </span>
                  <span>
                    <strong className="text-white">{duplicatesReport.total_duplicate_leads}</strong> lead(s) envolvido(s)
                  </span>
                  <span>
                    <strong className="text-amber-300">{duplicatesReport.total_removable_leads}</strong> excedente(s) removível(is)
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loadingDuplicates}
                onClick={loadDuplicates}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.10] text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingDuplicates ? 'animate-spin' : ''}`} />
                Verificar novamente
              </button>
              {duplicatesReport && duplicatesReport.total_groups > 0 && (
                <button
                  type="button"
                  onClick={handleSelectExtraDuplicates}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-semibold cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  Selecionar excedentes (manter 1)
                </button>
              )}
              {selectedDupIds.size > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedDupIds(new Set())}
                    className="h-9 px-3 rounded-lg text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    Limpar seleção
                  </button>
                  <button
                    type="button"
                    disabled={deletingDuplicates}
                    onClick={() => setConfirmDeleteDupIds(Array.from(selectedDupIds))}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Apagar selecionados ({selectedDupIds.size})
                  </button>
                </>
              )}
            </div>
          </div>

          {loadingDuplicates && !duplicatesReport ? (
            <div className="p-10 rounded-xl bg-[#0E1117] border border-white/[0.07] flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              Analisando números repetidos na base...
            </div>
          ) : !duplicatesReport || duplicatesReport.total_groups === 0 ? (
            <div className="p-10 rounded-xl bg-[#0E1117] border border-white/[0.07] text-center space-y-2">
              <div className="text-sm font-medium text-emerald-300">
                Nenhum contato com telefone duplicado encontrado.
              </div>
              <p className="text-xs text-slate-500">
                Todos os leads ativos com telefone ou WhatsApp cadastrado possuem números únicos.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {duplicatesReport.groups.map((group) => {
                const groupExtraIds = group.leads
                  .filter((l) => l.id !== group.recommended_keep_id)
                  .map((l) => l.id);
                return (
                  <div
                    key={group.phone_key}
                    className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden"
                  >
                    <div className="px-5 py-3.5 bg-white/[0.02] border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <Phone className="w-4 h-4 text-amber-300 shrink-0" />
                        <div>
                          <div className="font-mono text-sm font-semibold text-white tabular-nums">
                            {group.display_phone}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                            {group.count} contatos compartilham este número
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={deletingDuplicates || groupExtraIds.length === 0}
                        onClick={() => setConfirmDeleteDupIds(groupExtraIds)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 border border-rose-500/30 text-rose-300 text-xs font-medium cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Apagar excedentes ({groupExtraIds.length})
                      </button>
                    </div>

                    <div className="divide-y divide-white/[0.05]">
                      {group.leads.map((item) => {
                        const isKeep = item.id === group.recommended_keep_id;
                        const isSelected = selectedDupIds.has(item.id);
                        return (
                          <div
                            key={item.id}
                            onClick={() => toggleDupSelection(item.id)}
                            className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 cursor-pointer transition-colors ${
                              isSelected ? 'bg-rose-500/[0.07]' : 'hover:bg-white/[0.02]'
                            }`}
                          >
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <button
                                type="button"
                                aria-label={isSelected ? 'Desmarcar contato' : 'Selecionar para apagar'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleDupSelection(item.id);
                                }}
                                className={`mt-0.5 shrink-0 cursor-pointer ${
                                  isSelected ? 'text-rose-400' : 'text-slate-500 hover:text-white'
                                }`}
                              >
                                {isSelected ? (
                                  <CheckSquare className="w-4 h-4" />
                                ) : (
                                  <Square className="w-4 h-4" />
                                )}
                              </button>
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-medium text-white truncate">
                                    {item.company_name}
                                  </span>
                                  {isKeep && (
                                    <span className="text-[11px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded">
                                      Recomendado manter
                                    </span>
                                  )}
                                  {isSelected && (
                                    <span className="text-[11px] font-medium text-rose-300">
                                      Marcado para apagar
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                  <span>
                                    {item.niche} · {item.city}/{item.state}
                                  </span>
                                  {item.email && <span className="text-slate-300">{item.email}</span>}
                                  <span className="font-mono text-slate-400">
                                    {item.whatsapp || item.phone}
                                  </span>
                                  {item.source_name && <span>Origem: {item.source_name}</span>}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-4 text-xs shrink-0">
                              <div className="text-right">
                                <div className={LEAD_STATUS_TONE[item.status] || 'text-slate-300'}>
                                  {LEAD_STATUS_LABELS[item.status] || item.status}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                  {item.opportunity_score} pts · {formatDateBR(item.created_at, false)}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const full = leads.find((l) => l.id === item.id);
                                  if (full) setSelectedLead(full);
                                }}
                                className="px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.10] text-xs text-slate-200 cursor-pointer"
                              >
                                Abrir
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Lista de supressão */}
      {viewMode === 'suppression' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddSuppression}
            className="lg:col-span-4 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4 h-fit"
          >
            <h2 className="font-display text-base font-semibold text-white">Bloquear contato (Opt-out)</h2>
            <p className="text-xs text-slate-400">
              Identificadores cadastrados aqui são impedidos automaticamente de receber novas abordagens.
            </p>
            <input
              type="text"
              required
              value={supIdentifier}
              onChange={(e) => setSupIdentifier(e.target.value)}
              placeholder="WhatsApp ou e-mail"
              className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
            />
            <input
              type="text"
              required
              value={supReason}
              onChange={(e) => setSupReason(e.target.value)}
              placeholder="Motivo do bloqueio"
              className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
            />
            <button
              type="submit"
              className="w-full h-10 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
            >
              Adicionar à lista de supressão
            </button>
          </form>

          <div className="lg:col-span-8 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <h2 className="font-display text-base font-semibold text-white">Contatos suprimidos</h2>
            <div className="divide-y divide-white/[0.05]">
              {suppression.length === 0 ? (
                <p className="py-6 text-xs text-slate-500">Nenhum contato bloqueado até o momento.</p>
              ) : (
                suppression.map((entry) => (
                  <div key={entry.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-mono text-white">{entry.identifier}</div>
                      <div className="text-xs text-slate-400">
                        {entry.reason} · {formatDateBR(entry.created_at, true)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/suppression/${entry.id}`, { method: 'DELETE' });
                        loadLeads();
                      }}
                      className="text-xs text-slate-400 hover:text-white cursor-pointer"
                    >
                      Remover
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Drawer de detalhes do lead */}
      {selectedLead && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-black/65" onClick={() => setSelectedLead(null)} />
          <div className="relative w-full max-w-lg bg-[#0B0D12] border-l border-white/[0.09] h-full overflow-y-auto p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.07] pb-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-white flex flex-wrap items-center gap-2">
                  <span>{selectedLead.company_name}</span>
                  {isExampleLead(selectedLead) && (
                    <span className="text-[10px] font-medium text-amber-300 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded">
                      Exemplo fictício
                    </span>
                  )}
                </h2>
                <div className="text-xs text-slate-400 mt-1">
                  {selectedLead.niche} · {selectedLead.city}/{selectedLead.state} · Pontuação{' '}
                  <span className="font-mono tabular-nums text-white">
                    {selectedLead.opportunity_score}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerError(null);
                  setSelectedLead(null);
                }}
                aria-label="Fechar detalhes"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawerError && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3.5 py-2">
                {drawerError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={
                  !((selectedLead.whatsapp || selectedLead.phone || '').trim()) ||
                  selectedLead.consent_status === 'revogado' ||
                  startingConversationId === selectedLead.id
                }
                onClick={() => handleStartConversation(selectedLead, false)}
                className="flex-1 h-10 inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-colors"
              >
                {startingConversationId === selectedLead.id ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <MessageSquare className="w-4 h-4" />
                )}
                Iniciar conversa
              </button>
              {selectedLead.consent_status === 'pendente' &&
                Boolean((selectedLead.whatsapp || selectedLead.phone || '').trim()) && (
                  <button
                    type="button"
                    disabled={startingConversationId === selectedLead.id}
                    onClick={() => handleStartConversation(selectedLead, true)}
                    className="h-10 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600 disabled:opacity-40 border border-emerald-500/40 text-emerald-300 hover:text-white text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Autorizar e abrir
                  </button>
                )}
            </div>

            <div className="space-y-2">
              <label className="text-xs text-slate-400">Etapa do funil</label>
              <select
                value={selectedLead.status}
                onChange={(e) => handleStatusChange(selectedLead.id, e.target.value as LeadStatus)}
                className="w-full h-10 px-3 rounded-lg bg-[#131720] border border-white/[0.10] text-sm text-white"
              >
                {LEAD_STATUS_ORDER.map((st) => (
                  <option key={st} value={st}>
                    {LEAD_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block">Responsável</span>
                <span className="text-slate-200">{selectedLead.contact_name || '—'}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Telefone comercial</span>
                <span className="font-mono text-slate-200">{selectedLead.phone || '—'}</span>
              </div>
              <div>
                <span className="text-slate-500 block">WhatsApp</span>
                <span className="font-mono text-slate-200">{selectedLead.whatsapp || '—'}</span>
              </div>
              <div>
                <span className="text-slate-500 block">E-mail</span>
                <span className="text-slate-200 break-all">{selectedLead.email || '—'}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Situação do site</span>
                <span className="text-slate-200">
                  {WEBSITE_STATUS_LABELS[selectedLead.website_status]}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Qualidade dos dados</span>
                <span
                  className={
                    selectedLead.data_quality === 'excelente'
                      ? 'text-emerald-400 font-medium capitalize'
                      : selectedLead.data_quality === 'bom'
                        ? 'text-sky-300 font-medium capitalize'
                        : selectedLead.data_quality === 'regular'
                          ? 'text-amber-300 font-medium capitalize'
                          : 'text-slate-300 capitalize'
                  }
                >
                  {selectedLead.data_quality || 'Não classificado'}
                </span>
              </div>
              {(selectedLead.subcategory || selectedLead.cep) && (
                <>
                  <div>
                    <span className="text-slate-500 block">Subcategoria</span>
                    <span className="text-slate-200">{selectedLead.subcategory || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">CEP</span>
                    <span className="font-mono text-slate-200">{selectedLead.cep || '—'}</span>
                  </div>
                </>
              )}
              {(selectedLead.source_url || selectedLead.collected_at) && (
                <div className="col-span-2 pt-2 border-t border-white/[0.06] space-y-1">
                  <span className="text-slate-500 block">Origem e data da coleta</span>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
                    {selectedLead.source_url && /^https?:\/\//i.test(selectedLead.source_url) ? (
                      <a
                        href={selectedLead.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#8FA3FF] hover:text-white underline underline-offset-2 truncate max-w-full"
                      >
                        {selectedLead.source_url}
                      </a>
                    ) : (
                      <span>{selectedLead.source_url || 'Cadastro interno'}</span>
                    )}
                    {selectedLead.collected_at && (
                      <span className="font-mono tabular-nums text-slate-500">
                        {formatDateBR(selectedLead.collected_at, true)}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Presença Digital & Catálogo Digital IA */}
            <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.06] space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#8EA2FF]" />
                  Presença Digital &amp; Catálogo IA
                </span>
                {selectedLead.brand_profile && (
                  <span className="text-[11px] text-emerald-300 tabular-nums">
                    {DEMO_STYLE_PRESET_LABELS[selectedLead.brand_profile.style_suggestion]}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-lg bg-[#08090C] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Globe className="w-3 h-3" />
                    Site oficial
                  </div>
                  {safeExternalUrl(
                    selectedLead.brand_profile?.website_url || selectedLead.current_website,
                  ) ? (
                    <a
                      href={
                        safeExternalUrl(
                          selectedLead.brand_profile?.website_url || selectedLead.current_website,
                        ) || '#'
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="text-emerald-300 hover:text-white truncate block mt-0.5"
                    >
                      {selectedLead.brand_profile?.website_url || selectedLead.current_website}
                    </a>
                  ) : (
                    <span className="text-slate-400 block mt-0.5">Não identificado</span>
                  )}
                </div>

                <div className="p-2.5 rounded-lg bg-[#08090C] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Instagram className="w-3 h-3" />
                    Instagram público
                  </div>
                  {selectedLead.brand_profile?.instagram_handle || selectedLead.instagram ? (
                    <span className="text-[#B4C3FF] truncate block mt-0.5">
                      {selectedLead.brand_profile?.instagram_handle
                        ? `@${selectedLead.brand_profile.instagram_handle}`
                        : selectedLead.instagram}
                    </span>
                  ) : (
                    <span className="text-slate-400 block mt-0.5">Não identificado</span>
                  )}
                </div>
              </div>

              {selectedLead.brand_profile && (
                <div className="space-y-2.5">
                  {(selectedLead.brand_profile.tagline || selectedLead.brand_profile.instagram_bio) && (
                    <p className="text-[11px] text-slate-300 leading-relaxed line-clamp-3">
                      {selectedLead.brand_profile.instagram_bio || selectedLead.brand_profile.tagline}
                    </p>
                  )}

                  {selectedLead.brand_profile.palette_colors.length > 0 && (
                    <div className="flex items-center gap-2 text-[11px] text-slate-400">
                      <span>Paleta extraída:</span>
                      <div className="flex items-center gap-1.5">
                        {selectedLead.brand_profile.palette_colors.slice(0, 5).map((hex) => (
                          <span
                            key={hex}
                            title={hex}
                            className="w-4 h-4 rounded border border-white/20 inline-block"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedLead.brand_profile.product_photos.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        {selectedLead.brand_profile.product_photos.length} foto(s) pública(s) capturada(s)
                      </div>
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {selectedLead.brand_profile.product_photos.slice(0, 8).map((photo, idx) => {
                          const thumbSrc = photo.url.startsWith('http')
                            ? `/api/public/media-proxy?url=${encodeURIComponent(photo.url)}`
                            : photo.url;
                          if (brokenThumbs[photo.url]) return null;
                          return (
                            <div
                              key={`${photo.url}-${idx}`}
                              className="w-16 h-16 rounded-lg overflow-hidden bg-[#08090C] border border-white/[0.08] shrink-0"
                              title={photo.caption || photo.source}
                            >
                              <img
                                src={thumbSrc}
                                alt={photo.caption || selectedLead.company_name}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setBrokenThumbs((prev) => ({ ...prev, [photo.url]: true }))
                                }
                                className="w-full h-full object-cover"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {selectedLead.brand_profile.extraction_notes.length > 0 && (
                    <div className="text-[11px] text-slate-500">
                      {selectedLead.brand_profile.extraction_notes.slice(0, 2).join(' · ')}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <button
                  type="button"
                  disabled={enrichingLeadId === selectedLead.id}
                  onClick={() => handleEnrichBrand(selectedLead)}
                  className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                >
                  {enrichingLeadId === selectedLead.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  Pesquisar Site / Instagram
                </button>
                <button
                  type="button"
                  disabled={generatingCatalogId === selectedLead.id}
                  onClick={() => handleGenerateAiCatalog(selectedLead)}
                  className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                >
                  {generatingCatalogId === selectedLead.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  Gerar Catálogo IA
                </button>
              </div>

              {generatedDemoBanner && generatedDemoBanner.leadName === selectedLead.company_name && (
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center justify-between gap-2">
                  <span className="truncate">Catálogo criado: /demo/{generatedDemoBanner.slug}</span>
                  <a
                    href={`/?demo=${encodeURIComponent(generatedDemoBanner.slug)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-300 hover:text-white font-semibold shrink-0"
                  >
                    Abrir
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>

            {/* Consentimento LGPD */}
            <div className="p-4 rounded-xl bg-[#131720] space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#6D85FF]" />
                  Consentimento de contato
                </span>
                <span
                  className={
                    selectedLead.consent_status === 'autorizado'
                      ? 'text-emerald-400'
                      : selectedLead.consent_status === 'revogado'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                  }
                >
                  {selectedLead.consent_status}
                </span>
              </div>
              <input
                type="text"
                value={consentOrigin}
                onChange={(e) => setConsentOrigin(e.target.value)}
                placeholder="Origem (ex.: Formulário site, solicitação e-mail)"
                className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleConsent('autorizado')}
                  className="flex-1 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                >
                  Registrar autorização
                </button>
                <button
                  type="button"
                  onClick={() => handleConsent('revogado')}
                  className="flex-1 h-9 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-medium cursor-pointer"
                >
                  Revogar / bloquear
                </button>
              </div>
            </div>

            {/* Anotações */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-300">Adicionar anotação</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Escreva uma observação comercial..."
                  className="flex-1 h-9 px-3 rounded-lg bg-[#131720] border border-white/[0.10] text-xs text-white"
                />
                <button
                  type="button"
                  onClick={handleAddNote}
                  className="px-3.5 h-9 rounded-lg bg-[#4F6BFF] text-white text-xs font-medium cursor-pointer"
                >
                  Salvar
                </button>
              </div>
              {selectedLead.notes && (
                <p className="text-xs text-slate-400 whitespace-pre-line pt-1">{selectedLead.notes}</p>
              )}
            </div>

            {/* Histórico */}
            <div className="space-y-2 border-t border-white/[0.07] pt-4">
              <div className="text-xs font-semibold text-white">Histórico de movimentação</div>
              <div className="space-y-2">
                {selectedLead.history.map((h, i) => (
                  <div key={i} className="text-xs text-slate-400">
                    <span className="text-slate-200">{h.event}</span>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {formatDateBR(h.at, true)} · {h.actor}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t border-white/[0.07]">
              <button
                type="button"
                onClick={() => handleSoftDelete(selectedLead.id)}
                className="inline-flex items-center gap-1.5 text-xs text-rose-400 hover:text-rose-300 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Arquivar lead (exclusão lógica)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal novo lead */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/70" onClick={() => setCreateOpen(false)} />
          <form
            onSubmit={handleCreateLead}
            className="relative w-full max-w-2xl rounded-xl bg-[#0E1117] border border-white/[0.10] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">Cadastrar novo lead</h2>
              <button
                type="button"
                onClick={() => {
                  setCreateError(null);
                  setCreateOpen(false);
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {createError && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3.5 py-2.5">
                {createError}
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-3.5">
              <input required placeholder="Nome da empresa *" value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <input placeholder="Nome do responsável" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <input placeholder="Telefone comercial" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <input placeholder="WhatsApp" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <input type="email" placeholder="E-mail" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <input placeholder="Instagram" value={form.instagram} onChange={(e) => setForm({ ...form, instagram: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <input placeholder="Endereço" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <input required placeholder="Cidade *" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <select value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white">
                {BRAZIL_STATES.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
              </select>
              <select value={form.niche} onChange={(e) => setForm({ ...form, niche: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white">
                {ALL_NICHES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <input placeholder="Site atual (se houver)" value={form.current_website} onChange={(e) => setForm({ ...form, current_website: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
              <select value={form.website_status} onChange={(e) => setForm({ ...form, website_status: e.target.value as Lead['website_status'] })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white">
                <option value="nao_verificado">Site não verificado</option>
                <option value="confirmado_inexistente">Sem site confirmado</option>
                <option value="confirmado_ativo">Site ativo confirmado</option>
                <option value="em_analise">Em análise</option>
              </select>
            </div>
            <textarea rows={3} placeholder="Observações iniciais..." value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full p-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer">Cancelar</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer">Salvar lead</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de confirmação para apagar todos os leads */}
      {deleteAllOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => {
              if (!deletingAll) setDeleteAllOpen(false);
            }}
          />
          <form
            onSubmit={handleDeleteAllLeads}
            className="relative w-full max-w-md rounded-xl bg-[#0E1117] border border-rose-500/30 p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-rose-500/15 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5 text-rose-400" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Apagar todos os leads?
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Esta ação removerá permanentemente <strong className="text-white">{leads.length} lead(s)</strong> e seus registros de consentimento do sistema (incluindo banco de dados). Não é possível desfazer.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => setDeleteAllOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-slate-300">
                Digite <strong className="font-mono text-rose-300">APAGAR</strong> para confirmar
              </label>
              <input
                type="text"
                autoFocus
                value={deleteAllConfirm}
                onChange={(e) => setDeleteAllConfirm(e.target.value)}
                placeholder="APAGAR"
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-600"
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => setDeleteAllOpen(false)}
                className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={deletingAll || deleteAllConfirm.trim().toUpperCase() !== 'APAGAR'}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer"
              >
                {deletingAll ? 'Apagando...' : 'Apagar todos os leads'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Modal de confirmação para apagar contatos duplicados */}
      {confirmDeleteDupIds && confirmDeleteDupIds.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => {
              if (!deletingDuplicates) setConfirmDeleteDupIds(null);
            }}
          />
          <div className="relative w-full max-w-md rounded-xl bg-[#0E1117] border border-rose-500/30 p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-rose-500/15 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5 text-rose-400" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Apagar {confirmDeleteDupIds.length} contato(s) duplicado(s)?
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Os contatos selecionados serão removidos da lista ativa do CRM (exclusão lógica com histórico salvo).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingDuplicates}
                onClick={() => setConfirmDeleteDupIds(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={deletingDuplicates}
                onClick={() => setConfirmDeleteDupIds(null)}
                className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingDuplicates}
                onClick={handleConfirmDeleteDuplicates}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
              >
                {deletingDuplicates ? 'Apagando...' : `Apagar ${confirmDeleteDupIds.length} contato(s)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
