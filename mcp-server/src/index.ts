import { config } from './config.js';
import { initializeAuditLogger } from './security/audit-logger.js';
import { startStdioTransport } from './transports/stdio.js';
import { startHttpTransport } from './transports/streamable-http.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const useHttp = args.includes('--http') || (!args.includes('--stdio') && config.MCP_TRANSPORT === 'http');

  if (useHttp) {
    process.env.MCP_TRANSPORT = 'http';
    config.MCP_TRANSPORT = 'http';
    await startHttpTransport();
  } else {
    process.env.MCP_TRANSPORT = 'stdio';
    config.MCP_TRANSPORT = 'stdio';
    await startStdioTransport();
  }
}

main().catch((error) => {
  const logger = initializeAuditLogger();
  logger.error('Fatal error starting MCP server', {
    err: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
