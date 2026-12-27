import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDefaultAiTeamOperation, buildSeedTeamAgents } from '../server/seedData.ts';

test('cria exatamente os três agentes especializados e os mantém pausados', () => {
  const agents = buildSeedTeamAgents('company-test');
  assert.equal(agents.length, 3);
  assert.deepEqual(agents.map((agent) => agent.slug), [
    'jorge-prospeccao',
    'jorge-silva-comercial',
    'jorge-cardoso-programador',
  ]);
  assert.ok(agents.every((agent) => agent.company_id === 'company-test' && !agent.enabled));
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
  assert.equal(operation.daily_lead_goal, 30);
  assert.deepEqual(operation.priority_cities.map((item) => item.city), [
    'Teresina', 'Timon', 'Caxias', 'São Luís',
  ]);
  assert.equal(operation.require_human_approval_before_contact, true);
  assert.equal(operation.require_human_approval_before_proposal, true);
  assert.equal(operation.require_human_approval_before_production, true);
});
