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
    'Cria um novo lead empresarial no CRM (suporta site, Instagram e pesquisa digital automática).',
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
      instagram: z.string().optional(),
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
    'Atualiza dados, site, Instagram ou status de um lead existente no CRM.',
    {
      id: z.string().min(1),
      company_name: z.string().optional(),
      contact_name: z.string().optional(),
      phone: z.string().optional(),
      whatsapp: z.string().optional(),
      email: z.string().optional(),
      current_website: z.string().optional(),
      website_status: z
        .enum(['confirmado_ativo', 'confirmado_inexistente', 'nao_verificado', 'em_analise'])
        .optional(),
      instagram: z.string().optional(),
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
    'lead_enrich_digital_presence',
    'Pesquisa anonimamente se um lead possui site oficial ou Instagram público, extraindo fotos, banners, paleta de cores, bio, tagline e sugestão de estilo visual.',
    {
      lead_id: z.string().min(1),
      website_url: z.string().optional(),
      instagram_url: z.string().optional(),
    },
    async ({ lead_id, ...body }) => {
      try {
        return okContent(await erpClient.enrichLeadBrand(lead_id, body));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'brand_inspect_site_or_instagram',
    'Pesquisa anonimamente dados públicos de uma empresa na internet (site oficial e Instagram sem login) antes mesmo de cadastrar lead, retornando fotos e estilo sugerido.',
    {
      company_name: z.string().min(2),
      city: z.string().optional(),
      state: z.string().optional(),
      niche: z.string().min(2),
      segment: z.enum(['food', 'servicos']).default('servicos'),
      website_url: z.string().optional(),
      instagram_url: z.string().optional(),
    },
    async (args) => {
      try {
        return okContent(await erpClient.inspectBrandPublic(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'prospecting_start_job',
    'Inicia prospecção real de empresas com leitura opcional de presença digital (site, Instagram e fotos para Catálogo IA).',
    {
      state: z.string().min(2),
      city: z.string().optional(),
      niche: z.string().min(2),
      subcategory: z.string().optional(),
      keywords: z.string().optional(),
      segment: z.enum(['food', 'servicos']).default('servicos'),
      max_results: z.number().int().min(0).default(30),
      search_depth: z.enum(['basic', 'advanced']).default('advanced'),
      engine: z.enum(['keenable', 'parallel', 'hybrid', 'zai']).optional(),
      require_phone: z.boolean().optional(),
      require_website: z.boolean().optional(),
      require_instagram: z.boolean().optional(),
      enrich_digital_presence: z.boolean().optional(),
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
    'prospecting_import_candidates',
    'Importa candidatos de um job de prospecção (incluindo brand_profile extraído) para o CRM.',
    {
      job_id: z.string().min(1),
      candidates: z.array(z.record(z.unknown())).optional(),
    },
    async (args) => {
      try {
        return okContent(await erpClient.importProspectingCandidates(args));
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