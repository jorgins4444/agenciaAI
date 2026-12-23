import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerFinancialTools(server: McpServer): void {
  server.tool(
    'commerce_summary',
    'Retorna o resumo comercial e financeiro consolidado (propostas, pedidos, pagamentos, clientes e planos).',
    {},
    async () => {
      try {
        return okContent(await erpClient.getCommerce());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'reports_get_revenue',
    'Obtém indicadores de receita, conversão e desempenho financeiro a partir dos relatórios do ERP.',
    {},
    async () => {
      try {
        return okContent(await erpClient.getReports());
      } catch (err) {
        return errContent(err);
      }
    },
  );
}