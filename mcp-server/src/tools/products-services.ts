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