import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { erpClient } from '../clients/erp-client.js';
import { okContent, errContent } from '../server.js';

export function registerCommercialIntelligenceTools(server: McpServer): void {
  server.tool(
    'erp_health',
    'Verifica se o backend principal do ERP está saudável e acessível.',
    {},
    async () => {
      try {
        return okContent(await erpClient.getHealth());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'dashboard_overview',
    'Retorna KPIs executivos e resumo geral da operação da Agência Digital IA.',
    {},
    async () => {
      try {
        return okContent(await erpClient.getDashboard());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'reports_summary',
    'Retorna relatórios consolidados de prospecção, vendas, demos e hospedagem.',
    {},
    async () => {
      try {
        return okContent(await erpClient.getReports());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'ai_dashboard',
    'Consulta o painel da central de IA (uso, filas e status de agentes).',
    {},
    async () => {
      try {
        return okContent(await erpClient.getAiDashboard());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'automation_status',
    'Retorna o estado do agendador e tarefas de automação do ERP.',
    {},
    async () => {
      try {
        return okContent(await erpClient.getAutomation());
      } catch (err) {
        return errContent(err);
      }
    },
  );

  server.tool(
    'automation_run_task',
    'Dispara manualmente a execução de uma tarefa de automação pelo ID.',
    {
      task_id: z.string().min(1),
    },
    async ({ task_id }) => {
      try {
        return okContent(await erpClient.runAutomationTask(task_id));
      } catch (err) {
        return errContent(err);
      }
    },
  );
}