/**
 * STDIO Transport for MCP Server
 * Used for local development with Claude Code
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { initializeAuditLogger, AuditLogger, createAuditEntry } from '../security/audit-logger.js';
import { config } from '../config.js';
import { createMcpServer, registerAllTools } from '../server.js';
import { validateObjectSqlSafe } from '../security/sql-guard.js';
import { maskPiiInObject } from '../security/pii-masker.js';

export interface StdioTransportOptions {
  server: McpServer;
  logger: AuditLogger;
}

/**
 * Initialize and start STDIO transport
 * This is the main entry point for local development
 */
export async function startStdioTransport(): Promise<void> {
  const logger = initializeAuditLogger();
  logger.info('Starting MCP Server with STDIO transport');

  // Create the MCP server instance
  const server = createMcpServer();

  // Register all tools
  registerAllTools(server);

  // Create STDIO transport
  const transport = new StdioServerTransport();

  // Wrap tool execution with audit logging
  wrapToolExecution(server, logger);

  // Connect and start listening
  await server.connect(transport);

  logger.info('MCP Server connected via STDIO');
}

/**
 * Wrap tool execution to add audit logging and validation
 */
function wrapToolExecution(server: McpServer, logger: AuditLogger): void {
  // Store original tool handler registration
  const originalRegisterTool = server.registerTool.bind(server);

  // Override registerTool to wrap execution
  server.registerTool = function(name: string, schema: any, handler: any) {
    const wrappedHandler = async (args: Record<string, unknown>, extra: any) => {
      const startTime = Date.now();
      const transport = 'stdio';

      // Extract MCP key ID and company ID from context (if available)
      const mcpKeyId = extra?.mcpKeyId || 'unknown';
      const companyId = extra?.companyId || 'unknown';

      // Validate arguments for SQL injection
      try {
        validateObjectSqlSafe(args, name);
      } catch (error) {
        logger.error({ err: error, tool: name, args: maskPiiInObject(args) }, 'SQL injection attempt blocked');
        throw error;
      }

      let result: any;
      let error: Error | null = null;

      try {
        result = await handler(args, extra);
      } catch (err) {
        error = err as Error;
        throw err;
      } finally {
        const durationMs = Date.now() - startTime;

        // Create and log audit entry
        const auditEntry = createAuditEntry({
          mcpKeyId,
          companyId,
          toolName: name,
          toolArgs: args,
          result: error ? 'error' : 'success',
          error: error || undefined,
          durationMs,
          transport,
        });

        await logger.log(auditEntry);
      }

      return result;
    };

    return originalRegisterTool(name, schema, wrappedHandler);
  };
}

/**
 * Create a standalone STDIO server runner
 * Can be used as the main entry point
 */
export async function runStdioServer(): Promise<void> {
  try {
    await startStdioTransport();
  } catch (error) {
    const logger = initializeAuditLogger();
    logger.error({ err: error }, 'Failed to start STDIO server');
    process.exit(1);
  }
}

// Auto-run if this is the main module
if (import.meta.url === `file://${process.argv[1]}`) {
  runStdioServer().catch(console.error);
}