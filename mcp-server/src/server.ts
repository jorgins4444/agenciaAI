import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { MCP_SERVER_VERSION } from './config.js';
import { initializeAuditLogger } from './security/audit-logger.js';
import { maskPii } from './security/pii-masker.js';
import { MCPError } from './utils/errors.js';
import { registerLeadsCrmTools } from './tools/leads-crm.js';
import { registerClientsTools } from './tools/clients.js';
import { registerProductsServicesTools } from './tools/products-services.js';
import { registerProposalsTools } from './tools/proposals.js';
import { registerSalesTools } from './tools/sales.js';
import { registerFinancialTools } from './tools/financials.js';
import { registerCommercialIntelligenceTools } from './tools/commercial-intelligence.js';

export function okContent(data: unknown): CallToolResult {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
  };
}

export function errContent(error: unknown): CallToolResult {
  const code = error instanceof MCPError ? error.code : 'TOOL_EXECUTION_ERROR';
  const rawMessage = error instanceof Error ? error.message : 'Erro interno ao executar ferramenta MCP.';
  const safeMessage = maskPii(rawMessage);
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            error: true,
            code,
            message: safeMessage,
          },
          null,
          2,
        ),
      },
    ],
  };
}

export function createMcpServer(): McpServer {
  return new McpServer(
    {
      name: 'agencia-digital-ia-erp',
      version: MCP_SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );
}

export function registerAllTools(server: McpServer): void {
  const logger = initializeAuditLogger();
  registerLeadsCrmTools(server);
  registerClientsTools(server);
  registerProductsServicesTools(server);
  registerProposalsTools(server);
  registerSalesTools(server);
  registerFinancialTools(server);
  registerCommercialIntelligenceTools(server);
  logger.debug('All MCP tool groups registered');
}