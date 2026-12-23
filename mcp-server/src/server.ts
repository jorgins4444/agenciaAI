/**
 * Main MCP Server Entry Point
 * Creates the MCP server instance and registers all tools
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from './config.js';

// Tool modules (will be imported as we create them)
import { registerLeadsCrmTools } from './tools/leads-crm.js';
import { registerClientsTools } from './tools/clients.js';
import { registerProductsServicesTools } from './tools/products-services.js';
import { registerProposalsTools } from './tools/proposals.js';
import { registerSalesTools } from './tools/sales.js';
import { registerFinancialsTools } from './tools/financials.js';
import { registerCommercialIntelligenceTools } from './tools/commercial-intelligence.js';

/**
 * Create the MCP Server instance with metadata
 */
export function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: 'agencia-digital-ia-mcp',
      version: config.npm_package_version || '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    }
  );

  return server;
}

/**
 * Register all tool categories
 */
export function registerAllTools(server: McpServer): void {
  registerLeadsCrmTools(server);
  registerClientsTools(server);
  registerProductsServicesTools(server);
  registerProposalsTools(server);
  registerSalesTools(server);
  registerFinancialsTools(server);
  registerCommercialIntelligenceTools(server);
}

/**
 * Helper to create tool parameter schemas with Zod
 */
export const ToolSchemas = {
  // Pagination
  pagination: z.object({
    page: z.number().int().positive().default(1).describe('Page number (1-based)'),
    pageSize: z.number().int().positive().max(100).default(20).describe('Items per page (max 100)'),
  }),

  // Date range
  dateRange: z.object({
    from: z.string().datetime().optional().describe('Start date (ISO 8601)'),
    to: z.string().datetime().optional().describe('End date (ISO 8601)'),
  }),

  // Lead filters
  leadFilters: z.object({
    status: z.enum(['new', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost']).optional(),
    source: z.string().optional(),
    assignedTo: z.string().uuid().optional(),
    tags: z.array(z.string()).optional(),
    search: z.string().optional(),
  }),

  // Client filters
  clientFilters: z.object({
    status: z.enum(['active', 'inactive', 'churned']).optional(),
    segment: z.string().optional(),
    assignedTo: z.string().uuid().optional(),
    search: z.string().optional(),
  }),

  // Product/Service filters
  productFilters: z.object({
    type: z.enum(['product', 'service', 'subscription']).optional(),
    category: z.string().optional(),
    active: z.boolean().optional(),
    search: z.string().optional(),
  }),

  // Proposal filters
  proposalFilters: z.object({
    status: z.enum(['draft', 'sent', 'viewed', 'accepted', 'rejected', 'expired']).optional(),
    clientId: z.string().uuid().optional(),
    assignedTo: z.string().uuid().optional(),
  }),

  // Sale filters
  saleFilters: z.object({
    stage: z.enum(['prospecting', 'qualification', 'proposal', 'negotiation', 'closed_won', 'closed_lost']).optional(),
    clientId: z.string().uuid().optional(),
    assignedTo: z.string().uuid().optional(),
    minValue: z.number().positive().optional(),
    maxValue: z.number().positive().optional(),
  }),

  // Financial filters
  financialFilters: z.object({
    type: z.enum(['invoice', 'payment', 'expense', 'receivable']).optional(),
    status: z.enum(['pending', 'paid', 'overdue', 'cancelled', 'refunded']).optional(),
    clientId: z.string().uuid().optional(),
    fromDate: z.string().datetime().optional(),
    toDate: z.string().datetime().optional(),
  }),

  // UUID validation
  uuid: z.string().uuid().describe('UUID identifier'),

  // Email validation
  email: z.string().email().describe('Email address'),

  // Phone validation (E.164)
  phone: z.string().regex(/^\+?[1-9]\d{1,14}$/).describe('Phone number in E.164 format'),

  // Currency amount (in cents)
  amountCents: z.number().int().describe('Amount in cents'),

  // Positive integer
  positiveInt: z.number().int().positive(),
};

/**
 * Helper to format tool responses consistently
 */
export function formatToolResponse<T>(data: T, meta?: Record<string, unknown>): any {
  return {
    success: true,
    data,
    meta: meta || {},
    timestamp: new Date().toISOString(),
  };
}

/**
 * Helper to format error responses
 */
export function formatToolError(error: Error, code?: string): any {
  return {
    success: false,
    error: {
      code: code || 'TOOL_ERROR',
      message: error.message,
    },
    timestamp: new Date().toISOString(),
  };
}

/**
 * Validate required scopes for tool execution
 */
export function validateScopes(userScopes: string[] | undefined, requiredScopes: string | string[]): boolean {
  if (!userScopes) return false;

  const required = Array.isArray(requiredScopes) ? requiredScopes : [requiredScopes];
  return required.some(scope => userScopes.includes(scope) || userScopes.includes('admin:all'));
}