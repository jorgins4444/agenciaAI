import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerLeadsCrmTools(server: McpServer): void {
  server.tool(
    'leads_list',
    'Lista leads do CRM com filtros opcionais por busca, status, nicho ou cidade.',
    {
      search: z.string().optional(),
      status: z.string().optional(),
      niche: z.string().optional(),
      city: z.string().optional(),
    },
    async (args) => {
      try {
        return okContent(await erpClient.listLeads(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'leads_create',
    'Cria um novo lead empresarial no CRM.',
    {
      company_name: z.string().min(2),
      contact_name: z.string().optional(),
      phone: z.string().optional(),
      whatsapp: z.string().optional(),
      email: z.string().email().optional(),
      city: z.string().min(2),
      state: z.string().length(2),
      niche: z.string().min(2),
      segment: z.enum(['food', 'servicos']).default('servicos'),
      current_website: z.string().optional(),
      notes: z.string().optional(),
    },
    async (args) => {
      try {
        return okContent(await erpClient.createLead(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'leads_update',
    'Atualiza dados ou status de um lead existente no CRM.',
    {
      id: z.string().min(1),
      company_name: z.string().optional(),
      contact_name: z.string().optional(),
      phone: z.string().optional(),
      whatsapp: z.string().optional(),
      email: z.string().optional(),
      status: z.string().optional(),
      notes: z.string().optional(),
    },
    async ({ id, ...patch }) => {
      try {
        return okContent(await erpClient.updateLead(id, patch));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'leads_record_consent',
    'Registra autorização ou revogação (opt-out) de contato comercial para um lead.',
    {
      id: z.string().min(1),
      channel: z.enum(['whatsapp', 'email', 'telefone']),
      status: z.enum(['autorizado', 'revogado']),
      origin: z.string().min(2),
      evidence_note: z.string().optional(),
    },
    async ({ id, ...body }) => {
      try {
        return okContent(await erpClient.recordLeadConsent(id, body));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'prospecting_start_job',
    'Inicia uma pesquisa de prospecção de empresas via Tavily.',
    {
      state: z.string().min(2),
      city: z.string().min(2),
      niche: z.string().min(2),
      subcategory: z.string().optional(),
      keywords: z.string().optional(),
      max_results: z.number().int().min(1).max(20).default(10),
      search_depth: z.enum(['basic', 'advanced']).default('basic'),
    },
    async (args) => {
      try {
        return okContent(await erpClient.createProspectingJob(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'prospecting_get_history',
    'Consulta o histórico e status recente das pesquisas de prospecção.',
    {},
    async () => {
      try {
        return okContent(await erpClient.getProspectingHistory());
      } catch (err) {
        return errContent(err);
      }
    },
  );
}