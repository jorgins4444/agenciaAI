import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerClientsTools(server: McpServer): void {
  server.tool(
    'clients_list',
    'Lista clientes ativos e seus dados vindos do módulo comercial.',
    {},
    async () => {
      try {
        const data = (await erpClient.getCommerce()) as { clients?: unknown[] };
        return okContent({ clients: data.clients || [] });
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'hosting_list',
    'Lista sites hospedados, status de publicação e backups.',
    {},
    async () => {
      try {
        return okContent(await erpClient.listHosting());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'tickets_create',
    'Abre um novo chamado de suporte ou solicitação de manutenção.',
    {
      subject: z.string().min(4),
      priority: z.enum(['baixa', 'media', 'alta']).default('media'),
    },
    async (args) => {
      try {
        return okContent(await erpClient.createTicket(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );
}