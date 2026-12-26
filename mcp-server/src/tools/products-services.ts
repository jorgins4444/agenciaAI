import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerProductsServicesTools(server: McpServer): void {
  server.tool(
    'templates_list',
    'Lista templates de sites disponíveis por nicho.',
    {},
    async () => {
      try {
        return okContent(await erpClient.listTemplates());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'demos_list',
    'Lista sites demonstrativos gerados para os leads.',
    {},
    async () => {
      try {
        return okContent(await erpClient.listDemos());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'demos_generate',
    'Gera um novo site demonstrativo para um lead usando um template.',
    {
      lead_id: z.string().min(1),
      template_id: z.string().optional(),
      valid_days: z.number().int().min(1).max(90).optional(),
      custom_headline: z.string().optional(),
    },
    async (args) => {
      try {
        return okContent(await erpClient.generateDemo(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'demos_build_ai_catalog',
    'Constrói automaticamente um Catálogo Digital exclusivo com estilo visual adaptado à marca usando leitura anônima de Site + Instagram público e IA.',
    {
      lead_id: z.string().min(1),
      style_preset: z
        .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
        .optional(),
      refresh_brand: z.boolean().optional(),
      valid_days: z.number().int().min(1).max(90).optional(),
    },
    async (args) => {
      try {
        return okContent(await erpClient.generateAiCatalogDemo(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'demos_update',
    'Atualiza campos de uma demonstração ou Catálogo Digital (estilo visual, tagline, categorias, itens com fotos e badges, paleta, horários ou status).',
    {
      id: z.string().min(1),
      style_preset: z
        .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
        .optional(),
      title: z.string().optional(),
      headline: z.string().optional(),
      subheadline: z.string().optional(),
      tagline: z.string().optional(),
      instagram_handle: z.string().optional(),
      instagram_url: z.string().optional(),
      source_website: z.string().optional(),
      about: z.string().optional(),
      hours: z.string().optional(),
      address: z.string().optional(),
      whatsapp: z.string().optional(),
      cta_label: z.string().optional(),
      accent_color: z.string().optional(),
      cover_image_url: z.string().optional(),
      catalog_categories: z.array(z.string()).optional(),
      items: z
        .array(
          z.object({
            name: z.string().min(1),
            description: z.string().optional(),
            priceLabel: z.string().optional(),
            category: z.string().optional(),
            badge: z.string().optional(),
            imageUrl: z.string().optional(),
          }),
        )
        .optional(),
      status: z.enum(['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada']).optional(),
      client_feedback: z.string().optional(),
    },
    async ({ id, ...patch }) => {
      try {
        return okContent(await erpClient.updateDemo(id, patch));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'demos_update_status',
    'Atualiza o status de uma demonstração (rascunho, publicada, aprovada, expirada).',
    {
      id: z.string().min(1),
      status: z.enum(['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada']),
    },
    async ({ id, status }) => {
      try {
        return okContent(await erpClient.updateDemo(id, { status }));
      } catch (err) {
        return errContent(err);
      }
    },
  );
}