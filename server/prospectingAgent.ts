import crypto from 'node:crypto';
import type { Lead, TavilyCandidate, TavilySearchParams } from '../src/types/domain.ts';
import { getCitiesForState } from '../src/data/brazilianCities.ts';
import { findDuplicateLeadConflict, isExampleOrFictitiousLead, isValidPublicSourceUrl } from './leadVerifier.ts';
import { normalizeBrazilianPhone } from './tavilyService.ts';
import { loadLeadsFromSupabase, upsertLeadsBatchToSupabase } from './supabaseLeads.ts';
import { getSupabaseAdmin, isSupabaseMode, loadDb, persistDb, logActivity, DEFAULT_COMPANY_ID } from './store.ts';
import { runZaiJob } from './zaiService.ts';

const STATE_CAPITALS: Record<string, string> = {
  AL: 'Maceió', BA: 'Salvador', CE: 'Fortaleza', MA: 'São Luís',
  PB: 'João Pessoa', PE: 'Recife', PI: 'Teresina', RN: 'Natal', SE: 'Aracaju',
};
const FALLBACK_NICHES = ['Pizzaria', 'Restaurante', 'Barbearia', 'Clínica', 'Academia', 'Loja de roupas', 'Material de construção'];

function localDateKey(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function companyUuid(raw: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) return raw.toLowerCase();
  const hash = crypto.createHash('sha256').update(`agencia-digital-ia:${raw}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function normalizedDomain(raw: string): string {
  try { return new URL(raw).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return ''; }
}

function hasSuppression(db: ReturnType<typeof loadDb>, phone: string, email: string): boolean {
  const phoneKey = phone.replace(/\D/g, '');
  const emailKey = email.trim().toLowerCase();
  return (db.suppression_list || []).some((entry) => {
    const id = entry.identifier.replace(/\D/g, '');
    const emailMatch = emailKey && entry.identifier.trim().toLowerCase() === emailKey;
    const phoneMatch = phoneKey && id && id === phoneKey;
    const appliesPhone = entry.channel === 'todos' || entry.channel === 'whatsapp' || entry.channel === 'telefone';
    const appliesEmail = entry.channel === 'todos' || entry.channel === 'email';
    return Boolean((appliesPhone && phoneMatch) || (appliesEmail && emailMatch));
  });
}

export function getCandidateQualityReason(candidate: TavilyCandidate): string | null {
  if (!candidate.company_name?.trim() || candidate.company_name.trim().length < 2) return 'Nome empresarial insuficiente';
  if (!isValidPublicSourceUrl(candidate.source_url || '')) return 'Fonte pública inválida ou ausente';
  if (isExampleOrFictitiousLead({
    company_name: candidate.company_name,
    source_external_id: candidate.source_external_id,
    current_website: candidate.current_website,
    source_url: candidate.source_url,
  })) return 'Registro de exemplo/fictício';
  if (!['excelente', 'bom'].includes(candidate.data_quality)) return 'Qualidade de dados abaixo do mínimo (bom)';
  if (!(candidate.phone || candidate.whatsapp || candidate.email || candidate.current_website || candidate.instagram)) {
    return 'Sem canal público de contato ou presença digital';
  }
  if (candidate.duplicate_in_crm || candidate.duplicate_in_batch) return candidate.duplicate_reason || 'Duplicidade identificada na pesquisa';
  return null;
}

function getNextLocation(companyId: string) {
  const db = loadDb();
  const operation = (db.ai_team_operations || []).find((item) => item.company_id === companyId)
    || (db.ai_team_operations || []).find((item) => item.company_id === DEFAULT_COMPANY_ID);
  const states = (operation?.states || ['AL', 'BA', 'CE', 'MA', 'PB', 'PE', 'PI', 'RN', 'SE']).filter((state) => STATE_CAPITALS[state]);
  const priority = [...(operation?.priority_cities || [])].sort((a, b) => a.priority - b.priority);
  const locations: Array<{ city: string; state: string }> = [];
  const seen = new Set<string>();
  const add = (city: string, state: string) => {
    const key = `${state}:${city.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}`;
    if (!city || !states.includes(state) || seen.has(key)) return;
    seen.add(key);
    locations.push({ city, state });
  };
  for (const item of priority) add(item.city, item.state);
  for (const state of states) {
    const cities = getCitiesForState(state);
    if (cities.length) {
      for (const city of cities) add(city, state);
    } else {
      add(STATE_CAPITALS[state], state);
    }
  }
  if (!locations.length) return { city: 'Teresina', state: 'PI' };
  const lastAgentSearch = (db.prospect_searches || []).find((item) => item.provider_used.startsWith('Jorge Prospecção'));
  if (!lastAgentSearch) return locations[0];
  const lastIndex = locations.findIndex((item) => item.city.toLowerCase() === lastAgentSearch.city.toLowerCase() && item.state === lastAgentSearch.state.toUpperCase());
  return locations[(lastIndex + 1 + locations.length) % locations.length] || locations[0];
}

function getNextNiche(companyId: string): string {
  const db = loadDb();
  const sched = (db.ai_agent_schedules || []).find((item) => item.company_id === companyId && item.worker_service === 'prospecting')
    || (db.ai_agent_schedules || []).find((item) => item.worker_service === 'prospecting');
  const niches = (sched?.niches || []).map((item) => item.trim()).filter(Boolean);
  const pool = niches.length ? niches : FALLBACK_NICHES;
  const completed = (db.prospect_searches || []).filter((item) => item.provider_used.startsWith('Jorge Prospecção')).length;
  return pool[completed % pool.length] || FALLBACK_NICHES[0];
}

function countAgentLeadsToday(companyId: string, timezone: string): number {
  const db = loadDb();
  const today = localDateKey(new Date(), timezone);
  return db.leads.filter((lead) =>
    !lead.deleted_at &&
    (lead.company_id || DEFAULT_COMPANY_ID) === companyId &&
    (lead.source_name || '').startsWith('Jorge Prospecção') &&
    localDateKey(new Date(lead.created_at), timezone) === today
  ).length;
}

async function reserveDailyQuota(companyId: string, timezone: string, goal: number, alreadyImported: number, requested: number): Promise<boolean> {
  if (requested <= 0) return false;
  if (!isSupabaseMode()) return alreadyImported + requested <= goal;
  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Supabase configurado, mas cliente administrativo indisponível para reservar a cota diária.');
  const { data, error } = await sb.rpc('reserve_ai_prospecting_quota', {
    p_company_id: companyUuid(companyId),
    p_work_date: localDateKey(new Date(), timezone),
    p_goal: goal,
    p_existing_count: alreadyImported,
    p_requested: requested,
  });
  if (error) throw new Error(`Falha ao reservar cota diária no Supabase: ${error.message}`);
  return data !== null && data !== false;
}

async function releaseDailyQuota(companyId: string, timezone: string, amount: number): Promise<void> {
  if (!isSupabaseMode() || amount <= 0) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  await sb.rpc('release_ai_prospecting_quota', {
    p_company_id: companyUuid(companyId),
    p_work_date: localDateKey(new Date(), timezone),
    p_amount: amount,
  });
}

function buildLead(candidate: TavilyCandidate, companyId: string, actor: string): Lead {
  const now = new Date().toISOString();
  const phone = normalizeBrazilianPhone(candidate.phone || '');
  const whatsapp = normalizeBrazilianPhone(candidate.whatsapp || '');
  const email = (candidate.email || '').trim().toLowerCase();
  const sourceName = candidate.source_external_id.startsWith('parallel_') ? 'Parallel MCP'
    : candidate.source_external_id.startsWith('osm_') ? 'OpenStreetMap'
    : candidate.source_external_id.startsWith('zai_') ? 'GLM Z.AI Search' : 'Keenable Search';
  const suppressed = hasSuppression(loadDb(), whatsapp || phone, email);
  return {
    id: `lead-${crypto.randomUUID().slice(0, 12)}`,
    company_id: companyId,
    company_name: candidate.company_name.trim(),
    contact_name: '',
    phone,
    whatsapp,
    email,
    address: candidate.address || '',
    neighborhood: candidate.neighborhood || '',
    city: candidate.city,
    state: candidate.state.toUpperCase(),
    niche: candidate.niche,
    category: candidate.segment === 'food' ? 'Alimentação' : 'Serviços',
    segment: candidate.segment,
    current_website: candidate.current_website || '',
    website_status: candidate.website_status,
    has_digital_menu: candidate.segment === 'food' ? false : null,
    instagram: candidate.instagram || '',
    source_name: `Jorge Prospecção · ${sourceName}`,
    source_external_id: candidate.source_external_id,
    status: suppressed ? 'nao_contatar' : 'novo',
    opportunity_score: candidate.opportunity_score || 0,
    score_explanation: candidate.score_explanation || [],
    estimated_value: 250,
    notes: [
      candidate.cnpj ? `CNPJ: ${candidate.cnpj}` : '',
      candidate.activity_description ? `Atividade identificada: ${candidate.activity_description}` : '',
      `Fonte pública: ${candidate.source_url}`,
      `Qualidade dos dados: ${candidate.data_quality} — ${candidate.quality_reason}`,
      'Prospecção automatizada; contato comercial não autorizado automaticamente.',
    ].filter(Boolean).join('\n'),
    consent_status: 'pendente',
    consent_origin: 'Dados públicos; autorização para contato ainda não concedida.',
    consent_date: null,
    history: [{ at: now, event: 'Qualificado e importado pelo agente Jorge — Prospecção; fonte pública registrada.', actor }],
    subcategory: candidate.subcategory || '',
    facebook: candidate.facebook || '',
    cep: candidate.cep || '',
    data_quality: candidate.data_quality,
    validation_status: 'validado',
    source_url: candidate.source_url,
    collected_at: candidate.collected_at || now,
    field_sources: candidate.field_sources || {},
    brand_profile: candidate.brand_profile || null,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
}

function getCandidateIdentityKeys(candidate: TavilyCandidate): string[] {
  const phone = normalizeBrazilianPhone(candidate.phone || '');
  const whatsapp = normalizeBrazilianPhone(candidate.whatsapp || '');
  const email = (candidate.email || '').trim().toLowerCase();
  const cnpj = (candidate.cnpj || '').replace(/\D/g, '');
  const domain = normalizedDomain(candidate.current_website || '');
  const name = candidate.company_name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return Array.from(new Set([
    candidate.source_external_id ? `source:${candidate.source_external_id}` : '',
    cnpj ? `cnpj:${cnpj}` : '',
    phone ? `phone:${phone}` : '',
    whatsapp ? `phone:${whatsapp}` : '',
    email ? `email:${email}` : '',
    domain ? `domain:${domain}` : '',
    name ? `name:${name}` : '',
  ].filter(Boolean)));
}

export async function runProspectingAgentCycle(companyId = DEFAULT_COMPANY_ID, actor = 'Jorge — Prospecção') {
  const db = loadDb();
  await loadLeadsFromSupabase(true);
  const operation = (db.ai_team_operations || []).find((item) => item.company_id === companyId)
    || (db.ai_team_operations || []).find((item) => item.company_id === DEFAULT_COMPANY_ID);
  const goal = Math.max(1, Math.min(500, operation?.daily_lead_goal || 30));
  const timezone = operation?.timezone || 'America/Sao_Paulo';
  const alreadyImported = countAgentLeadsToday(companyId, timezone);
  const remaining = Math.max(0, goal - alreadyImported);
  if (remaining === 0) {
    return { status: 'limite_diario', summary: `Meta diária atingida: ${alreadyImported}/${goal} leads qualificados.`, details: { imported_today: alreadyImported, daily_goal: goal } };
  }

  const location = getNextLocation(companyId);
  const niche = getNextNiche(companyId);
  const segment = /pizz|restaur|hamburg|bar|lanch|padar|caf[eé]|mercad|supermercad|food/i.test(niche) ? 'food' : 'servicos';
  const params: TavilySearchParams = {
    state: location.state,
    city: location.city,
    niche,
    subcategory: '',
    keywords: 'empresa real contato público site telefone endereço CNPJ',
    segment,
    max_results: Math.min(30, Math.max(5, remaining * 2)),
    search_depth: 'advanced',
    require_phone: false,
    require_website: false,
    require_instagram: false,
    enrich_digital_presence: false,
    engine: 'keenable',
  };

  const job = await runZaiJob(params, actor);
  if (job.status !== 'concluido') {
    return { status: job.status, summary: job.error_message || job.progress_message, details: { job_id: job.id, city: location.city, state: location.state, niche } };
  }

  const searchLog = db.prospect_searches.find((item) => item.id === job.id);
  if (searchLog) searchLog.provider_used = `Jorge Prospecção · ${searchLog.provider_used}`;

  const existingLeads = db.leads.filter((lead) => !lead.deleted_at && (lead.company_id || DEFAULT_COMPANY_ID) === companyId);
  const seenBatch = new Set<string>();
  const eligible: TavilyCandidate[] = [];
  let rejected = 0;
  for (const candidate of job.candidates) {
    const reason = getCandidateQualityReason(candidate);
    const phone = normalizeBrazilianPhone(candidate.phone || '');
    const whatsapp = normalizeBrazilianPhone(candidate.whatsapp || '');
    const email = (candidate.email || '').trim().toLowerCase();
    const conflict = findDuplicateLeadConflict({
      company_name: candidate.company_name,
      phone,
      whatsapp,
      email,
      source_external_id: candidate.source_external_id,
    }, existingLeads);
    const domain = normalizedDomain(candidate.current_website || '');
    const domainConflict = domain && existingLeads.some((lead) => !lead.deleted_at && normalizedDomain(lead.current_website || '') === domain);
    const cnpj = (candidate.cnpj || '').replace(/\D/g, '');
    const cnpjConflict = cnpj && existingLeads.some((lead) => {
      const existingCnpj = ((lead.notes || '').match(/CNPJ:\s*([\d./-]+)/i)?.[1] || '').replace(/\D/g, '');
      return existingCnpj.length === 14 && existingCnpj === cnpj;
    });
    const candidateKeys = getCandidateIdentityKeys(candidate);
    const duplicateInBatch = candidateKeys.some((key) => seenBatch.has(key));
    if (reason || conflict || domainConflict || cnpjConflict || duplicateInBatch) {
      rejected += 1;
      continue;
    }
    for (const key of candidateKeys) seenBatch.add(key);
    eligible.push(candidate);
    if (eligible.length >= remaining) break;
  }

  if (!eligible.length) {
    persistDb();
    return { status: 'concluido_sem_importacao', summary: `Pesquisa concluída em ${location.city}/${location.state}: ${job.candidates.length} candidatos, nenhum atingiu os critérios mínimos; ${rejected} descartados.`, details: { job_id: job.id, city: location.city, state: location.state, niche, candidates: job.candidates.length, rejected, imported: 0 } };
  }

  const reserved = await reserveDailyQuota(companyId, timezone, goal, alreadyImported, eligible.length);
  if (!reserved) {
    return { status: 'limite_diario', summary: 'A cota diária foi consumida por outra execução antes da importação; nenhum lead foi adicionado.', details: { job_id: job.id, imported_today: countAgentLeadsToday(companyId, timezone), daily_goal: goal } };
  }

  let importableCandidates = eligible;
  const claimedIdentityKeys: string[] = [];
  if (isSupabaseMode()) {
    const sb = getSupabaseAdmin();
    if (!sb) {
      await releaseDailyQuota(companyId, timezone, eligible.length);
      throw new Error('Supabase indisponível para proteger a importação contra duplicidades concorrentes.');
    }
    importableCandidates = [];
    for (const candidate of eligible) {
      const keys = getCandidateIdentityKeys(candidate);
      const { data, error } = await sb.rpc('claim_ai_prospecting_identity_keys', {
        p_company_id: companyUuid(companyId),
        p_identity_keys: keys,
      });
      if (error) {
        await releaseDailyQuota(companyId, timezone, eligible.length);
        if (claimedIdentityKeys.length) {
          await sb.rpc('release_ai_prospecting_identity_keys', {
            p_company_id: companyUuid(companyId),
            p_identity_keys: claimedIdentityKeys,
          });
        }
        throw new Error(\`Falha ao reservar identidades de leads: \${error.message}\`);
      }
      if (Array.isArray(data) && data.length === keys.length) {
        importableCandidates.push(candidate);
        claimedIdentityKeys.push(...data);
      } else {
        rejected += 1;
      }
    }
  }

  const unusedQuota = eligible.length - importableCandidates.length;
  if (unusedQuota > 0) await releaseDailyQuota(companyId, timezone, unusedQuota);
  if (!importableCandidates.length) {
    return {
      status: 'concluido_sem_importacao',
      summary: 'A pesquisa foi concluída, mas todos os candidatos elegíveis já foram reservados por outra execução. Nenhum duplicado foi importado.',
      details: { job_id: job.id, city: location.city, state: location.state, niche, candidates: job.candidates.length, rejected, imported: 0 },
    };
  }

  const created = importableCandidates.map((candidate) => buildLead(candidate, companyId, actor));
  db.leads.unshift(...created);
  if (searchLog) searchLog.imported_count = created.length;
  if (job) job.imported_count = created.length;
  persistDb();
  const saved = await upsertLeadsBatchToSupabase(created);
  if (!saved.ok) {
    const ids = new Set(created.map((lead) => lead.id));
    db.leads = db.leads.filter((lead) => !ids.has(lead.id));
    if (searchLog) searchLog.imported_count = 0;
    if (job) job.imported_count = 0;
    persistDb();
    await releaseDailyQuota(companyId, timezone, created.length);
    if (claimedIdentityKeys.length && isSupabaseMode()) {
      const sb = getSupabaseAdmin();
      if (sb) await sb.rpc('release_ai_prospecting_identity_keys', {
        p_company_id: companyUuid(companyId),
        p_identity_keys: claimedIdentityKeys,
      });
    }
    throw new Error(`Falha ao salvar leads no Supabase; importação revertida: ${saved.error || 'erro desconhecido'}`);
  }

  logActivity('prospecting', job.id, 'agente_prospeccao_importacao',
    `Jorge — Prospecção: ${created.length} leads qualificados importados de ${location.city}/${location.state}; ${rejected} candidatos rejeitados por qualidade, evidência ou duplicidade.`,
    actor);
  return {
    status: 'concluido',
    summary: `Jorge — Prospecção pesquisou ${niche} em ${location.city}/${location.state}: ${created.length} leads qualificados importados; ${rejected} rejeitados. Meta diária: ${alreadyImported + created.length}/${goal}.`,
    details: { job_id: job.id, city: location.city, state: location.state, niche, candidates: job.candidates.length, rejected, imported: created.length, imported_today: alreadyImported + created.length, daily_goal: goal },
  };
}
