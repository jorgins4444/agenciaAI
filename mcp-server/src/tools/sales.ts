import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerSalesTools(server: McpServer): void {
  server.tool(
    'media_upload',
    'Envia uma imagem ou documento para a Biblioteca de Mídia do ERP e retorna URL hospedada para reutilização e WhatsApp (até 3 MB). Base64 sem prefixo data URI.',
    {
      file_name: z.string().min(1).max(180),
      mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'video/mp4']),
      file_base64: z.string().min(16).max(4_200_000),
      title: z.string().max(180).optional(),
      category: z.string().max(60).optional(),
      tags: z.array(z.string().max(40)).max(20).optional(),
      lead_id: z.string().optional(),
      demo_id: z.string().optional(),
      template_id: z.string().optional(),
    },
    async (args) => {
      try { return okContent(await erpClient.uploadMedia(args)); }
      catch (err) { return errContent(err); }
    },
  );

  server.tool(
    'media_list',
    'Pesquisa arquivos disponíveis na Biblioteca de Mídia do ERP.',
    { q: z.string().optional(), category: z.string().optional(), limit: z.number().int().min(1).max(100).optional() },
    async (args) => {
      try { return okContent(await erpClient.listMedia(args)); }
      catch (err) { return errContent(err); }
    },
  );

  server.tool(
    'media_get',
    'Obtém metadados e URL hospedada de uma mídia da biblioteca.',
    { media_id: z.string().uuid() },
    async ({ media_id }) => {
      try { return okContent(await erpClient.getMedia(media_id)); }
      catch (err) { return errContent(err); }
    },
  );

  server.tool(
    'media_attach_to_demo',
    'Vincula uma mídia da biblioteca a um lead, demonstração ou template.',
    {
      media_id: z.string().uuid(),
      lead_id: z.string().nullable().optional(),
      demo_id: z.string().nullable().optional(),
      template_id: z.string().nullable().optional(),
    },
    async ({ media_id, ...links }) => {
      try { return okContent(await erpClient.attachMedia(media_id, links)); }
      catch (err) { return errContent(err); }
    },
  );

  server.tool(
    'media_delete',
    'Remove um arquivo da Biblioteca de Mídia (somente administradores).',
    { media_id: z.string().uuid() },
    async ({ media_id }) => {
      try { return okContent(await erpClient.deleteMedia(media_id)); }
      catch (err) { return errContent(err); }
    },
  );

  server.tool(
    'whatsapp_send_media',
    'Envia uma mídia hospedada pela Biblioteca do ERP em uma conversa WhatsApp existente. Respeita os bloqueios de consentimento e opt-out do ERP.',
    {
      conversation_id: z.string().min(1),
      media_url: z.string().url().refine((url) => url.startsWith('https://'), 'A URL precisa usar HTTPS.'),
      media_kind: z.enum(['image', 'document']).default('image'),
      caption: z.string().max(1000).optional(),
      sender_type: z.enum(['human', 'ai_agent']).default('human'),
    },
    async ({ conversation_id, media_url, media_kind, caption, sender_type }) => {
      try {
        return okContent(await erpClient.sendConversationMessage(conversation_id, {
          body: caption?.trim() || 'Confira este material.',
          sender_type,
          message_type: media_kind,
          media_url,
        }));
      } catch (err) { return errContent(err); }
    },
  );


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