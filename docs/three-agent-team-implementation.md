# Equipe de três agentes — Especificação de implementação

Status: especificação aprovada para desenvolvimento; agentes ainda não provisionados em produção.

## Objetivo

Evoluir a Central de IA atual (um perfil comercial principal e seis workers) para três agentes especializados, com permissões, instruções, tarefas, logs e handoffs próprios, preservando o CRM, a persistência híbrida JSON/Supabase, o isolamento por company_id e os workers existentes.

## Configuração de negócio

- Território: Nordeste brasileiro (AL, BA, CE, MA, PB, PE, PI, RN, SE).
- Cidades prioritárias: Teresina/PI, Timon/MA, Caxias/MA e São Luís/MA; demais municípios dos nove estados na expansão.
- Portfólio: sites institucionais, catálogos digitais, lojas virtuais e sistemas personalizados.
- Prospecção: meta de 30 leads qualificados/importados por dia. Não contar resultados brutos, duplicados, empresas não verificadas ou candidatos sem evidência suficiente.
- Comercial: autonomia limitada à abordagem, qualificação, apresentação e preparação de proposta. Aprovação humana obrigatória antes de enviar proposta vinculante, conceder desconto, aceitar condições ou fechar venda.
- Programação/entrega: iniciar somente com escopo aprovado e pedido/contrato confirmado; validar pagamento conforme regra comercial antes de produção quando aplicável.

## Agentes

### 1. Jorge — Prospecção

Responsabilidades:
- Pesquisar empresas reais nos nove estados do Nordeste, priorizando a lista de cidades configurada.
- Registrar fontes/evidências públicas, segmento, município/UF, site, Instagram e meios de contato publicados.
- Validar existência/atividade empresarial e qualificar oportunidade.
- Pontuar qualidade e potencial; rejeitar dados inventados, incompletos ou duplicados.
- Importar candidatos válidos no CRM usando os serviços já existentes de prospecção/importação.
- Encerrar o ciclo quando atingir 30 leads qualificados no dia; controlar o saldo diário para não exceder a meta.

Restrições:
- Não enviar mensagens nem iniciar negociações.
- Não inferir ou fabricar telefones, emails, CNPJ, nomes ou interesse comercial.
- Respeitar supressão/opt-out e minimização de dados.

### 2. Jorge Silva — Comercial

Responsabilidades:
- Trabalhar apenas leads elegíveis e priorizados no CRM.
- Personalizar abordagem, identificar necessidades e apresentar os quatro produtos definidos.
- Registrar conversas, respostas, objeções e próximos passos.
- Preparar rascunhos de propostas e follow-ups para aprovação.
- Transferir ao humano pedidos de desconto, negociação fora da tabela, dúvidas jurídicas/técnicas complexas, reclamações ou solicitação humana.

Restrições:
- Não enviar contato sem consentimento/base legal e sem respeitar supressão, opt-out, limites e janela de contato.
- A configuração inicial é abordagem assistida: mensagens comerciais externas, envio de proposta final e fechamento ficam sujeitos à aprovação humana.
- Não confirmar pagamento sem retorno verificado do gateway/webhook.

### 3. Jorge Cardoso — Programação e entrega

Responsabilidades:
- Receber projeto com escopo, critérios de aceite, prazo e materiais aprovados.
- Criar tarefas técnicas, implementar, testar e documentar.
- Usar GitHub para versionamento e Vercel/ambiente de hospedagem quando configurados.
- Entregar URL/artefatos, instruções de uso, changelog e checklist de aceite.
- Registrar progresso e evidências no ERP e encaminhar para aceite do cliente.

Restrições:
- Não alterar produção, domínio, DNS, credenciais ou dados do cliente sem autorização específica.
- Não iniciar desenvolvimento com escopo incompleto ou pedido não autorizado.
- Não declarar entrega concluída sem testes e evidências.

## Arquitetura proposta

1. Introduzir entidade de agente especializada, separada do AiAgentConfig legado:
   - id, company_id, slug, display_name, role, description, system_instructions, enabled, autonomy_mode, allowed_tools, denied_actions, created_at, updated_at.
2. Relacionar execuções, tarefas, logs e handoffs ao agent_id, mantendo worker_name para compatibilidade.
3. Adicionar configurações da operação: estados, cidades prioritárias, produtos, meta diária, timezone, horário comercial e política de aprovação.
4. Reaproveitar workers e serviços atuais sempre que possível:
   - Jorge: prospecting + qualification + import.
   - Jorge Silva: sales_whatsapp + follow_ups + proposals.
   - Jorge Cardoso: novo fluxo de projetos de desenvolvimento/entrega, integrado a orders, hosting e tickets.
5. Criar orquestrador com transições explícitas:
   lead_qualificado -> aguardando_abordagem -> em_negociacao -> proposta_pendente_aprovacao -> venda_confirmada -> aguardando_briefing -> em_desenvolvimento -> em_testes -> aguardando_aceite -> entregue.
6. Criar UI "Equipe de Agentes" com cartões de status, instruções, permissões, metas, tarefas, logs e botão de pausar/retomar.
7. Expor endpoints autenticados e validados por Zod para listar/editar agentes, configurar operação, enfileirar tarefas, aprovar handoff/proposta e consultar execução.
8. Implementar migração Supabase incremental com RLS por company_id e adaptação do store local. Não alterar migrações anteriores.

## Cobertura geográfica

A lista atual do motor de municípios no código/ERP não cobre todo o Nordeste: há MA, PI, CE, BA, PB e PE, mas faltam AL, RN e SE. Também existem estados fora do Nordeste na lista atual. A implementação deve substituir a seleção aleatória atual por uma lista oficial IBGE para os nove estados nordestinos, com validação de UF e município. Não iniciar campanha ampla antes da atualização dessa cobertura.

## Agendamento e meta diária

- Meta global: 30 leads qualificados por dia, timezone America/Sao_Paulo.
- Distribuição por estado/cidade configurável e rotativa, com prioridade para Teresina, Timon, Caxias e São Luís.
- Execução em lotes pequenos, contabilizando importados válidos e excluindo duplicados.
- Limite global transacional por dia para evitar concorrência entre jobs.
- Se a meta não for atingida, registrar déficit e continuar conforme agenda; nunca relaxar critérios de qualidade para atingir volume.
- Prospecção pode ser agendada; contatos comerciais devem obedecer a janela de contato e às regras de consentimento.
- A configuração inicial deve permanecer pausada até testes e aprovação humana.

## Segurança e conformidade

- Isolamento obrigatório por company_id em toda leitura/escrita.
- Lista de ferramentas permitidas por agente (allowlist); negação por padrão.
- Auditoria de cada chamada, alteração, mensagem e aprovação.
- Idempotência em importações, handoffs, pagamentos e criação de projeto.
- Nenhum segredo ou token no frontend/logs.
- Respeito ao consentimento, opt-out, lista de supressão e limites existentes.
- Jorge Silva inicia em modo de aprovação humana; não habilitar disparo autônomo.
- Jorge Cardoso não recebe credenciais de produção por padrão.

## Fases e critérios de aceite

### Fase 0 — Preparação (este documento)
- Especificação funcional registrada em branch própria.
- Nenhuma alteração em produção, nenhum contato enviado e nenhum job iniciado.

### Fase 1 — Dados e API
- Migração aditiva, tipos, store local/Supabase, endpoints, RBAC e testes de isolamento.
- Seed idempotente dos três agentes por empresa.
- Testes de regressão do AiAgentConfig legado e dos seis workers.

### Fase 2 — UI e configuração
- Tela de equipe, edição de instruções, permissões, regiões, produtos, meta e aprovação.
- Visualização de tarefas, execuções, erros e handoffs.

### Fase 3 — Fluxo operacional
- Prospecção com meta diária global de 30 leads qualificados.
- Abordagem comercial com aprovação humana e WhatsApp somente quando conectado e permitido.
- Pipeline de projetos com briefing, tarefas, QA e aceite.

### Fase 4 — Ativação controlada
- Teste em modo simulado.
- Teste com pequeno lote revisado manualmente.
- Ativação de agendamento somente após validação do administrador.
- Monitoramento de erros, custo, qualidade e opt-outs.

## Critérios finais de aceite

- Os três agentes aparecem separadamente na Central de IA.
- Cada agente executa apenas ferramentas autorizadas.
- A meta de 30 é aplicada globalmente por dia, sem duplicidades.
- A cobertura contempla os nove estados do Nordeste.
- Nenhuma mensagem comercial é enviada sem as salvaguardas e aprovação previstas.
- O programador só recebe pedidos válidos e registra testes/entrega.
- Logs e tarefas podem ser auditados por empresa.
- Build, lint, testes e migrações são validados antes do merge/deploy.

## Observação de implantação

Este documento registra o escopo. Ele não cria agentes ativos nem altera configurações de produção. A ativação dependerá da implementação das fases acima, execução das migrações no ambiente correto, testes e aprovação do administrador.
