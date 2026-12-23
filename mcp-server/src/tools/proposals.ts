import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerProposalsTools(server: McpServer): void {
  server.tool(
    'proposals_list',
    'Lista propostas comerciais registradas na plataforma.',
    {},
    async () => {
      try {
        const data = (await erpClient.getCommerce()) as { proposals?: unknown[] };
        return okContent({ proposals: data.proposals || [] });
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'proposals_create',
    'Cria uma nova proposta comercial vinculada a um lead.',
    {
      lead_id: z.string().min(1),
      demonstration_id: z.string().optional(),
      title: z.string().min(3),
      setup_fee: z.number().min(0),
      hosting_fee: z.number().min(0).default(0),
      domain_fee: z.number().min(0).default(0),
      maintenance_fee: z.number().min(0).default(0),
    },
    async (args) => {
      try {
        return okContent(await erpClient.createProposal(args));
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'orders_create_from_proposal',
    'Converte uma proposta comercial existente em pedido.',
    {
      proposal_id: z.string().min(1),
    },
    async ({ proposal_id }) => {
      try {
        return okContent(await erpClient.createOrderFromProposal(proposal_id));
      } catch (err) {
        return errContent(err);
      }
    },
  );
}