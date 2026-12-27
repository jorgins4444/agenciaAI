import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDefaultAiTeamOperation, buildSeedAgent, buildSeedTeamAgents } from '../server/seedData.ts';
import { buildDefaultSchedules } from '../server/store.ts';
import { getCandidateQualityReason } from '../server/prospectingAgent.ts';
import type { TavilyCandidate } from '../src/types/domain.ts';

test('o agente comercial usa a identificação institucional da 3I Soluções', () => {
  const agent = buildSeedAgent();
  assert.equal(agent.name, 'Jorge Silva — Comercial');
  assert.match(agent.personality, /3I Soluções Tecnológicas Comercial/);
  assert.ok(agent.rules.some((rule) => rule.includes('Jorge Silva') && rule.includes('3I Soluções')));
  assert.ok(agent.rules.every((rule) => !/assistente virtual|assistente comercial/i.test(rule)));
});

test('ativa somente o agente Jorge — Prospecção para validação', () => {
  const agents = buildSeedTeamAgents('company-test');
  assert.equal(agents.length, 3);
  assert.deepEqual(agents.map((agent) => agent.slug), [
    'jorge-prospeccao',
    'jorge-silva-comercial',
    'jorge-cardoso-programador',
  ]);
  assert.ok(agents.every((agent) => agent.company_id === 'company-test'));
  assert.equal(agents.find((agent) => agent.slug === 'jorge-prospeccao')?.enabled, true);
  assert.ok(agents.filter((agent) => agent.slug !== 'jorge-prospeccao').every((agent) => !agent.enabled));
});

test('o cron de prospecção está habilitado para até 100 leads por dia', () => {
  const schedule = buildDefaultSchedules().find((item) => item.worker_service === 'prospecting');
  assert.ok(schedule);
  assert.equal(schedule.enabled, true);
  assert.equal(schedule.lead_limit, 100);
  assert.equal(schedule.max_daily_runs, 1);
});

test('o agente de prospecção não recebe permissão para enviar mensagens', () => {
  const agent = buildSeedTeamAgents().find((item) => item.slug === 'jorge-prospeccao');
  assert.ok(agent);
  assert.ok(!agent.allowed_tools.includes('whatsapp.send'));
  assert.ok(agent.denied_actions.includes('whatsapp.send'));
});

test('o agente comercial exige aprovação e bloqueia fechamento autônomo', () => {
  const agent = buildSeedTeamAgents().find((item) => item.slug === 'jorge-silva-comercial');
  assert.ok(agent);
  assert.equal(agent.autonomy_mode, 'aprovacao_obrigatoria');
  assert.ok(agent.denied_actions.includes('sales.close'));
  assert.ok(agent.denied_actions.includes('sales.proposal.send_without_approval'));
});

test('o agente programador não pode publicar em produção nem alterar DNS', () => {
  const agent = buildSeedTeamAgents().find((item) => item.slug === 'jorge-cardoso-programador');
  assert.ok(agent);
  assert.equal(agent.autonomy_mode, 'manual');
  assert.ok(agent.denied_actions.includes('production.deploy'));
  assert.ok(agent.denied_actions.includes('dns.modify'));
});

test('a operação cobre os nove estados do Nordeste e prioriza as quatro cidades definidas', () => {
  const operation = buildDefaultAiTeamOperation();
  assert.deepEqual(operation.states, ['AL', 'BA', 'CE', 'MA', 'PB', 'PE', 'PI', 'RN', 'SE']);
  assert.equal(operation.daily_lead_goal, 100);
  assert.deepEqual(operation.priority_cities.map((item) => item.city), [
    'Teresina', 'Timon', 'Caxias', 'São Luís',
  ]);
  assert.equal(operation.require_human_approval_before_contact, true);
  assert.equal(operation.require_human_approval_before_proposal, true);
  assert.equal(operation.require_human_approval_before_production, true);
});

const qualifiedCandidate: TavilyCandidate = {
  temp_id: 'candidate-test',
  source_external_id: 'keenable_test_001',
  company_name: 'Empresa Comercial Real',
  phone: '86999990000',
  whatsapp: '',
  whatsapp_evidence: '',
  email: '',
  cnpj: '',
  address: 'Centro',
  neighborhood: '',
  city: 'Teresina',
  state: 'PI',
  cep: '',
  current_website: '',
  website_status: 'nao_verificado',
  instagram: '',
  facebook: '',
  niche: 'Loja de roupas',
  subcategory: '',
  segment: 'servicos',
  activity_description: 'Comércio varejista',
  source_url: 'https://empresa-real.com.br/perfil',
  collected_at: new Date().toISOString(),
  field_sources: { company_name: 'https://empresa-real.com.br/perfil' },
  data_quality: 'bom',
  quality_reason: 'Nome, telefone e endereço encontrados em fonte pública.',
  opportunity_score: 55,
  score_explanation: [],
  duplicate_in_crm: false,
  duplicate_in_batch: false,
  duplicate_reason: '',
  has_phone: true,
  has_website: false,
};

test('o agente aceita candidato bom com fonte pública e canal de contato', () => {
  assert.equal(getCandidateQualityReason(qualifiedCandidate), null);
});

test('o agente rejeita candidato sem fonte pública verificável', () => {
  assert.match(getCandidateQualityReason({ ...qualifiedCandidate, source_url: '' }) || '', /Fonte pública/);
});

test('o agente rejeita candidato com qualidade regular', () => {
  assert.match(getCandidateQualityReason({ ...qualifiedCandidate, data_quality: 'regular' }) || '', /qualidade de dados/i);
});

test('o agente rejeita candidato sem telefone, e-mail ou presença digital', () => {
  assert.match(getCandidateQualityReason({
    ...qualifiedCandidate,
    phone: '',
    whatsapp: '',
    email: '',
    current_website: '',
    instagram: '',
  }) || '', /Sem canal público/);
});

test('o agente rejeita candidatos marcados como duplicados pelo motor', () => {
  assert.match(getCandidateQualityReason({ ...qualifiedCandidate, duplicate_in_crm: true, duplicate_reason: 'Telefone duplicado' }) || '', /Telefone duplicado/);
});
