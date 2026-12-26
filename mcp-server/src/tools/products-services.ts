import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerProductsServicesTools(server: McpServer): void {
  server.tool(
    'templates_list',
    'Lista templates multipágina de sites disponíveis por nicho.',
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
    'templates_create',
    'Cria um novo template de site multipágina herdando automaticamente páginas, ofertas e função interativa do nicho informado.',
    {
      name: z.string().min(2),
      niche: z.string().min(2),
      segment: z.enum(['food', 'servicos']),
      style_preset: z
        .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
        .optional(),
      accent_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
      headline: z.string().min(4),
      subheadline: z.string().min(4),
      sections: z.array(z.string()).optional(),
      offerings: z
        .array(
          z.object({
            name: z.string().min(1),
            description: z.string().optional(),
            priceLabel: z.string().optional(),
            category: z.string().optional(),
            badge: z.string().optional(),
          }),
        )
        .optional(),
      niche_blueprint: z.record(z.string(), z.unknown()).optional(),
      is_default: z.boolean().optional(),
    },
    async (args) => {
      try {
        return okContent(await erpClient.createTemplate(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'templates_update',
    'Atualiza título, estilo visual, páginas, catálogo de ofertas ou blueprint interativo de um template.',
    {
      id: z.string().min(1),
      name: z.string().optional(),
      style_preset: z
        .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
        .optional(),
      accent_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
      headline: z.string().optional(),
      subheadline: z.string().optional(),
      sections: z.array(z.string()).optional(),
      offerings: z
        .array(
          z.object({
            name: z.string().min(1),
            description: z.string().optional(),
            priceLabel: z.string().optional(),
            category: z.string().optional(),
            badge: z.string().optional(),
          }),
        )
        .optional(),
      niche_blueprint: z.record(z.string(), z.unknown()).optional(),
      is_default: z.boolean().optional(),
      is_active: z.boolean().optional(),
    },
    async ({ id, ...patch }) => {
      try {
        return okContent(await erpClient.updateTemplate(id, patch));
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
    'Gera um novo site demonstrativo multipágina para um lead usando um template e a função interativa do nicho.',
    {
      lead_id: z.string().min(1),
      template_id: z.string().optional(),
      valid_days: z.number().int().min(1).max(90).optional(),
      custom_headline: z.string().optional(),
      custom_subheadline: z.string().optional(),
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
    'Atualiza campos de uma demonstração ou Catálogo Digital (estilo visual, tagline, categorias, itens com fotos e badges, blueprint interativo, paleta, horários ou status).',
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
      niche_blueprint: z.record(z.string(), z.unknown()).optional(),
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