import type { Lead, LeadConsent, LeadStatus, ScoreFactor, SuppressionEntry, WebsiteStatus } from '../src/types/domain.ts';
import { DEFAULT_COMPANY_ID, getSupabaseAdmin, isSupabaseMode, loadDb } from './store.ts';
import { toUuid } from './supabaseSync.ts';

const FOOD_KEYWORDS = [
  'pizzaria',
  'restaurante',
  'hamburgueria',
  'lanchonete',
  'padaria',
  'confeitaria',
  'cafeteria',
  'açai',
  'açaí',
  'sushi',
  'churrascaria',
  'bar',
  'marmitaria',
  'sorveteria',
  'alimentação',
  'food',
];

let companyEnsured = false;
let lastLoadedAt = 0;
let loadingPromise: Promise<void> | null = null;
const LEADS_CACHE_TTL_MS = 4_000;

function inferSegment(category?: string | null, niche?: string | null): 'food' | 'servicos' {
  const hay = `${category || ''} ${niche || ''}`.toLowerCase();
  return FOOD_KEYWORDS.some((kw) => hay.includes(kw)) ? 'food' : 'servicos';
}

export function findLeadById(leads: Lead[], rawId: string): Lead | undefined {
  const targetUuid = toUuid(rawId);
  return leads.find((l) => l.id === rawId || (targetUuid && toUuid(l.id) === targetUuid));
}

function mapLeadToRow(lead: Lead): Record<string, unknown> {
  const companyUuid = toUuid(DEFAULT_COMPANY_ID)!;
  return {
    id: toUuid(lead.id),
    company_id: toUuid(lead.company_id) || companyUuid,
    company_name: lead.company_name,
    contact_name: lead.contact_name || null,
    phone: lead.phone || null,
    whatsapp: lead.whatsapp || null,
    email: lead.email || null,
    address: lead.address || null,
    neighborhood: lead.neighborhood || null,
    city: lead.city,
    state: (lead.state || 'SP').slice(0, 2).toUpperCase(),
    niche: lead.niche,
    category: lead.category || null,
    current_website: lead.current_website || null,
    website_status: lead.website_status || 'nao_verificado',
    has_digital_menu: lead.has_digital_menu ?? null,
    instagram: lead.instagram || null,
    source_name: lead.source_name || 'Cadastro manual',
    source_external_id: lead.source_external_id || null,
    status: lead.status,
    opportunity_score: Math.min(100, Math.max(0, Math.round(lead.opportunity_score || 0))),
    score_explanation: lead.score_explanation || [],
    estimated_value: lead.estimated_value ?? 250,
    notes: lead.notes || null,
    deleted_at: lead.deleted_at || null,
    created_at: lead.created_at,
    updated_at: lead.updated_at,
  };
}

async function ensureCompanyRow(): Promise<void> {
  if (companyEnsured) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  const db = loadDb();
  const companyUuid = toUuid(DEFAULT_COMPANY_ID)!;
  const { error } = await sb.from('companies').upsert(
    [
      {
        id: companyUuid,
        name: db.system_settings?.agency_name || 'Agência Digital IA',
        slug: 'agencia-digital-ia',
        timezone: db.system_settings?.timezone || 'America/Sao_Paulo',
        currency: db.system_settings?.currency || 'BRL',
      },
    ],
    { onConflict: 'id' },
  );
  if (!error) {
    companyEnsured = true;
  } else {
    console.error('Erro ao garantir registro de empresa no Supabase:', error.message);
  }
}

export async function upsertLeadToSupabase(
  lead: Lead,
  consent?: LeadConsent,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseMode()) return { ok: true };
  const sb = getSupabaseAdmin();
  if (!sb) return { ok: false, error: 'Cliente Supabase não inicializado.' };

  try {
    await ensureCompanyRow();
    const { error } = await sb.from('leads').upsert([mapLeadToRow(lead)], { onConflict: 'id' });
    if (error) {
      console.error('Erro ao salvar lead no Supabase:', error.message);
      return { ok: false, error: error.message };
    }

    if (consent) {
      const companyUuid = toUuid(DEFAULT_COMPANY_ID)!;
      const { error: cErr } = await sb.from('lead_consents').upsert(
        [
          {
            id: toUuid(consent.id),
            company_id: companyUuid,
            lead_id: toUuid(consent.lead_id),
            channel: consent.channel,
            status: consent.status,
            origin: consent.origin,
            evidence_note: consent.evidence_note || null,
            created_at: consent.recorded_at,
          },
        ],
        { onConflict: 'id' },
      );
      if (cErr) {
        console.error('Erro ao salvar consentimento no Supabase:', cErr.message);
      }
    }

    lastLoadedAt = 0; // força leitura fresca na próxima consulta
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Exceção ao salvar lead no Supabase:', msg);
    return { ok: false, error: msg };
  }
}

export async function upsertLeadsBatchToSupabase(
  leads: Lead[],
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseMode() || leads.length === 0) return { ok: true };
  const sb = getSupabaseAdmin();
  if (!sb) return { ok: false, error: 'Cliente Supabase não inicializado.' };

  try {
    await ensureCompanyRow();
    const { error } = await sb.from('leads').upsert(leads.map(mapLeadToRow), { onConflict: 'id' });
    if (error) {
      console.error('Erro ao salvar lote de leads no Supabase:', error.message);
      return { ok: false, error: error.message };
    }
    lastLoadedAt = 0;
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Exceção ao salvar lote de leads no Supabase:', msg);
    return { ok: false, error: msg };
  }
}

export async function deleteAllLeadsFromSupabase(
  companyId?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseMode()) return { ok: true };
  const sb = getSupabaseAdmin();
  if (!sb) return { ok: false, error: 'Cliente Supabase não inicializado.' };

  try {
    const companyUuid = toUuid(companyId || DEFAULT_COMPANY_ID) || toUuid(DEFAULT_COMPANY_ID)!;
    const { error } = await sb.from('leads').delete().eq('company_id', companyUuid);
    if (error) {
      console.error('Erro ao apagar todos os leads no Supabase:', error.message);
      return { ok: false, error: error.message };
    }
    lastLoadedAt = 0;
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Exceção ao apagar todos os leads no Supabase:', msg);
    return { ok: false, error: msg };
  }
}

export async function loadLeadsFromSupabase(force = false): Promise<void> {
  if (!isSupabaseMode()) return;
  if (!force && lastLoadedAt > 0 && Date.now() - lastLoadedAt < LEADS_CACHE_TTL_MS) {
    return;
  }
  if (loadingPromise && !force) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    try {
      const sb = getSupabaseAdmin();
      if (!sb) return;

      const { data: rows, error } = await sb
        .from('leads')
        .select(
          'id, company_id, company_name, contact_name, phone, whatsapp, email, address, neighborhood, city, state, niche, category, current_website, website_status, has_digital_menu, instagram, source_name, source_external_id, status, opportunity_score, score_explanation, estimated_value, notes, deleted_at, created_at, updated_at',
        )
        .order('updated_at', { ascending: false });

      if (error) {
        console.error('Erro ao carregar leads do Supabase:', error.message);
        lastLoadedAt = Date.now();
        return;
      }

      if (!Array.isArray(rows) || rows.length === 0) {
        const db = loadDb();
        db.leads = db.leads.filter((local) => Date.now() - new Date(local.updated_at).getTime() < 30_000);
        if (db.leads.length === 0) db.consents = [];
        lastLoadedAt = Date.now();
        return;
      }

      const [consentsRes, suppRes] = await Promise.all([
        sb
          .from('lead_consents')
          .select('id, lead_id, channel, status, origin, evidence_note, created_at')
          .order('created_at', { ascending: false }),
        sb
          .from('suppression_list')
          .select('id, identifier, channel, reason, created_at')
          .order('created_at', { ascending: false }),
      ]);

      const db = loadDb();
      const localByUuid = new Map<string, Lead>();
      for (const local of db.leads) {
        const key = toUuid(local.id);
        if (key) localByUuid.set(key, local);
      }

      const latestConsentByLeadUuid = new Map<
        string,
        { status: LeadConsent['status']; origin: string; created_at: string }
      >();
      if (!consentsRes.error && Array.isArray(consentsRes.data)) {
        const remoteConsents: LeadConsent[] = consentsRes.data.map((c) => ({
          id: String(c.id),
          lead_id: String(c.lead_id),
          channel: (c.channel || 'whatsapp') as LeadConsent['channel'],
          status: (
            c.status === 'revogado' ? 'revogado' : c.status === 'pendente' ? 'pendente' : 'autorizado'
          ) as LeadConsent['status'],
          origin: String(c.origin || ''),
          evidence_note: String(c.evidence_note || ''),
          recorded_at: String(c.created_at || new Date().toISOString()),
          recorded_by: 'Supabase',
        }));
        for (const c of remoteConsents) {
          const leadUuid = toUuid(c.lead_id);
          if (leadUuid && !latestConsentByLeadUuid.has(leadUuid)) {
            latestConsentByLeadUuid.set(leadUuid, {
              status: c.status,
              origin: c.origin,
              created_at: c.recorded_at,
            });
          }
        }
        db.consents = remoteConsents;
      }

      if (!suppRes.error && Array.isArray(suppRes.data)) {
        const remoteSupp: SuppressionEntry[] = suppRes.data.map((s) => ({
          id: String(s.id),
          identifier: String(s.identifier || ''),
          channel: (s.channel || 'whatsapp') as SuppressionEntry['channel'],
          reason: String(s.reason || ''),
          created_at: String(s.created_at || new Date().toISOString()),
        }));
        if (remoteSupp.length > 0) {
          db.suppression_list = remoteSupp;
        }
      }

      const merged: Lead[] = rows.map((row) => {
        const rowId = String(row.id);
        const existing = localByUuid.get(toUuid(rowId) || rowId);
        const latestConsent = latestConsentByLeadUuid.get(toUuid(rowId) || rowId);
        const createdAt = String(row.created_at || new Date().toISOString());
        const updatedAt = String(row.updated_at || createdAt);

        return {
          id: existing ? existing.id : rowId,
          company_id: String(row.company_id || DEFAULT_COMPANY_ID),
          company_name: String(row.company_name || ''),
          contact_name: String(row.contact_name || ''),
          phone: String(row.phone || ''),
          whatsapp: String(row.whatsapp || ''),
          email: String(row.email || ''),
          address: String(row.address || ''),
          neighborhood: String(row.neighborhood || ''),
          city: String(row.city || ''),
          state: String(row.state || 'SP'),
          niche: String(row.niche || ''),
          category: String(row.category || ''),
          segment: existing?.segment || inferSegment(row.category as string | null, row.niche as string | null),
          current_website: String(row.current_website || ''),
          website_status: (row.website_status || 'nao_verificado') as WebsiteStatus,
          has_digital_menu: (row.has_digital_menu ?? null) as boolean | null,
          instagram: String(row.instagram || ''),
          source_name: String(row.source_name || 'Cadastro manual'),
          source_external_id: String(row.source_external_id || ''),
          status: (row.status || 'novo') as LeadStatus,
          opportunity_score: Number(row.opportunity_score || 0),
          score_explanation: Array.isArray(row.score_explanation) ? (row.score_explanation as ScoreFactor[]) : [],
          estimated_value: Number(row.estimated_value ?? 250),
          notes: String(row.notes || ''),
          consent_status: latestConsent ? latestConsent.status : existing?.consent_status || 'pendente',
          consent_origin: latestConsent ? latestConsent.origin : existing?.consent_origin || 'Aguardando autorização',
          consent_date: latestConsent ? latestConsent.created_at : existing?.consent_date || null,
          history:
            existing?.history && existing.history.length > 0
              ? existing.history
              : [{ at: createdAt, event: 'Lead sincronizado do Supabase', actor: 'Supabase' }],
          brand_profile: existing?.brand_profile ?? null,
          deleted_at: row.deleted_at ? String(row.deleted_at) : null,
          created_at: createdAt,
          updated_at: updatedAt,
        };
      });

      // Mantém leads locais que foram criados há poucos instantes e ainda não existem no remoto
      const remoteUuids = new Set(rows.map((r) => toUuid(String(r.id)) || String(r.id)));
      for (const local of db.leads) {
        const key = toUuid(local.id) || local.id;
        if (!remoteUuids.has(key) && Date.now() - new Date(local.updated_at).getTime() < 30_000) {
          merged.unshift(local);
        }
      }

      db.leads = merged;
      lastLoadedAt = Date.now();
    } catch (err) {
      console.error('Exceção ao carregar leads do Supabase:', err);
      lastLoadedAt = Date.now();
    } finally {
      loadingPromise = null;
    }
  })();

  return loadingPromise;
}
