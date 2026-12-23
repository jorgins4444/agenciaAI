import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { config, MCP_SERVER_VERSION } from '../config.js';
import { createMcpServer, registerAllTools } from '../server.js';
import { initializeAuditLogger } from '../security/audit-logger.js';

export async function startStdioTransport(): Promise<void> {
  const logger = initializeAuditLogger();
  const server = createMcpServer();
  registerAllTools(server);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  logger.info('MCP Server connected over stdio', {
    version: MCP_SERVER_VERSION,
    erpUrl: config.ERP_API_URL,
  });

  const shutdown = async () => {
    logger.info('Shutting down MCP stdio server');
    try {
      await server.close();
    } catch {
      // ignore close errors during shutdown
    }
    process.exit(0);
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}