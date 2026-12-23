import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerSalesTools(server: McpServer): void {
  server.tool(
    'conversations_list',
    'Lista conversas comerciais e atendimentos de WhatsApp.',
    {
      filter: z.string().optional(),
    },
    async ({ filter }) => {
      try {
        return okContent(await erpClient.listConversations(filter));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'conversations_get_messages',
    'Obtém o histórico de mensagens de uma conversa específica.',
    {
      conversation_id: z.string().min(1),
    },
    async ({ conversation_id }) => {
      try {
        return okContent(await erpClient.getConversationMessages(conversation_id));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'conversations_send_message',
    'Envia uma mensagem em uma conversa existente (respeitando bloqueios de consentimento do ERP).',
    {
      conversation_id: z.string().min(1),
      body: z.string().min(1).max(2000),
      sender_type: z.enum(['human', 'ai_agent']).default('human'),
      message_type: z.enum(['text', 'image', 'document', 'link', 'template']).default('text'),
      media_url: z.string().url().optional(),
      template_name: z.string().max(80).optional(),
    },
    async ({ conversation_id, ...payload }) => {
      try {
        return okContent(await erpClient.sendConversationMessage(conversation_id, payload));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'conversations_update_status',
    'Atualiza o status, estágio comercial ou pausa de automação de uma conversa.',
    {
      conversation_id: z.string().min(1),
      status: z
        .enum(['aguardando_autorizacao', 'ia_ativa', 'humano', 'pausada', 'encerrada', 'opt_out'])
        .optional(),
      sales_stage: z.string().max(80).optional(),
      agent_enabled: z.boolean().optional(),
      auto_messages_paused: z.boolean().optional(),
    },
    async ({ conversation_id, ...payload }) => {
      try {
        return okContent(await erpClient.updateConversationStatus(conversation_id, payload));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'whatsapp_connections_list',
    'Lista conexões WhatsApp configuradas (Evolution API e Baileys) e seus status.',
    {},
    async () => {
      try {
        return okContent(await erpClient.listWhatsAppConnections());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'followups_list',
    'Lista acompanhamentos comerciais (follow-ups) agendados ou bloqueados por conformidade.',
    {},
    async () => {
      try {
        return okContent(await erpClient.listFollowUps());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'followups_create',
    'Agenda um novo follow-up comercial para um lead.',
    {
      lead_id: z.string().min(1),
      conversation_id: z.string().nullable().optional(),
      follow_up_type: z.enum([
        'lembrete_retorno',
        'continuacao_negociacao',
        'reenvio_proposta',
        'confirmacao_interesse',
        'encerramento',
      ]),
      scheduled_for: z.string().min(10),
      message_hint: z.string().max(400).default(''),
      template_name: z.string().max(80).optional(),
    },
    async (args) => {
      try {
        return okContent(await erpClient.createFollowUp(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'handoffs_list',
    'Lista transferências de atendimento da IA para equipe humana.',
    {},
    async () => {
      try {
        return okContent(await erpClient.listHandoffs());
      } catch (err) {
        return errContent(err);
      }
    },
  );
}