/**
 * Clients Tools
 * 7 tools for client management: list, get, create, update, 360 view, segments, lifecycle
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { erpClient } from '../clients/erp-client.js';
import { supabaseClient } from '../clients/supabase-client.js';
import { validateScopes, formatToolResponse, formatToolError, ToolSchemas } from '../server.js';
import { AuthenticationError, ValidationError, ErpError, SupabaseError } from '../utils/errors.js';

/**
 * Register all Client tools
 */
export function registerClientsTools(server: McpServer): void {
  // ============================================
  // 1. LIST CLIENTS
  // ============================================
  server.registerTool(
    'clients_list',
    {
      title: 'List Clients',
      description: 'List clients with pagination, filtering, and search. Supports filtering by status, segment, assigned user, and free-text search.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        filters: ToolSchemas.clientFilters.shape,
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase (default: Supabase)'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['clients:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: clients:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { page, pageSize, filters, useErp } = args as {
        page?: number;
        pageSize?: number;
        filters?: any;
        useErp?: boolean;
      };

      try {
        let result: any;

        if (useErp) {
          const params = {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            segment: filters?.segment,
            assignedTo: filters?.assignedTo,
            search: filters?.search,
          };
          result = await erpClient.getClients(params);
        } else {
          result = await supabaseClient.getClients(companyId, {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            search: filters?.search,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to list clients');
      }
    }
  );

  // ============================================
  // 2. GET CLIENT BY ID
  // ============================================
  server.registerTool(
    'clients_get',
    {
      title: 'Get Client by ID',
      description: 'Get a single client by ID with full details including addresses, contacts, and metadata.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Client UUID'),
        include360: z.boolean().default(false).describe('Include full 360 view (proposals, sales, invoices, payments, activities)'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['clients:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: clients:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, include360, useErp } = args as { id: string; include360?: boolean; useErp?: boolean };

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.getClientById(id);
          if (include360) {
            const [proposals, sales, invoices, payments, activities] = await Promise.all([
              erpClient.getProposals({ clientId: id, pageSize: 10 }).catch(() => ({ data: [], total: 0 })),
              erpClient.getSales({ clientId: id, pageSize: 10 }).catch(() => ({ data: [], total: 0 })),
              erpClient.getInvoices({ clientId: id, pageSize: 10 }).catch(() => ({ data: [], total: 0 })),
              erpClient.getPayments({ clientId: id, pageSize: 10 }).catch(() => ({ data: [], total: 0 })),
              erpClient.getClientActivities(id).catch(() => []),
            ]);
            result = { ...result, proposals, sales, invoices, payments, activities };
          }
        } else {
          if (include360) {
            result = await supabaseClient.getClient360(id, companyId);
          } else {
            result = await supabaseClient.getClientById(id, companyId);
          }
        }

        if (!result) {
          throw new ValidationError(`Client not found: ${id}`);
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to get client');
      }
    }
  );

  // ============================================
  // 3. CREATE CLIENT
  // ============================================
  server.registerTool(
    'clients_create',
    {
      title: 'Create Client',
      description: 'Create a new client with addresses, contacts, and custom fields.',
      inputSchema: {
        name: z.string().min(1).max(200).describe('Client full name'),
        email: ToolSchemas.email.describe('Client email address'),
        phone: ToolSchemas.phone.optional().describe('Phone in E.164 format'),
        document: z.string().max(20).optional().describe('CPF/CNPJ document (Brazilian)'),
        companyName: z.string().max(200).optional().describe('Company name (if B2B)'),
        segment: z.string().max(100).optional().describe('Client segment/category'),
        status: z.enum(['active', 'inactive', 'churned']).default('active').describe('Client status'),
        tags: z.array(z.string()).default([]).describe('Tags for categorization'),
        address: z.object({
          street: z.string().min(1),
          number: z.string().min(1),
          complement: z.string().optional(),
          neighborhood: z.string().min(1),
          city: z.string().min(1),
          state: z.string().length(2),
          zipCode: z.string().regex(/^\d{5}-?\d{3}$/),
          country: z.string().default('BR'),
        }).optional().describe('Primary address'),
        billingAddress: z.object({
          street: z.string().min(1),
          number: z.string().min(1),
          complement: z.string().optional(),
          neighborhood: z.string().min(1),
          city: z.string().min(1),
          state: z.string().length(2),
          zipCode: z.string().regex(/^\d{5}-?\d{3}$/),
          country: z.string().default('BR'),
        }).optional().describe('Billing address (if different)'),
        metadata: z.record(z.unknown()).default({}).describe('Additional metadata'),
        assignedTo: ToolSchemas.uuid.optional().describe('User ID to assign'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['clients:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: clients:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;

      const {
        name,
        email,
        phone,
        document,
        companyName,
        segment,
        status,
        tags,
        address,
        billingAddress,
        metadata,
        assignedTo,
        useErp,
      } = args as any;

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.createClient({
            name,
            email,
            phone,
            document,
            company_name: companyName,
            segment,
            status,
            tags,
            address,
            billing_address: billingAddress,
            metadata,
            assigned_to: assignedTo,
          });
        } else {
          result = await supabaseClient.createClient({
            company_id: companyId,
            name,
            email,
            phone,
            document,
            company_name: companyName,
            segment,
            status,
            tags,
            address,
            billing_address: billingAddress,
            metadata,
            assigned_to: assignedTo || userId,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'created' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to create client');
      }
    }
  );

  // ============================================
  // 4. UPDATE CLIENT
  // ============================================
  server.registerTool(
    'clients_update',
    {
      title: 'Update Client',
      description: 'Update client fields including status, segment, addresses, tags, and custom fields.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Client UUID'),
        name: z.string().min(1).max(200).optional(),
        email: ToolSchemas.email.optional(),
        phone: ToolSchemas.phone.optional(),
        document: z.string().max(20).optional(),
        companyName: z.string().max(200).optional(),
        segment: z.string().max(100).optional(),
        status: z.enum(['active', 'inactive', 'churned']).optional(),
        tags: z.array(z.string()).optional(),
        address: z.object({
          street: z.string(),
          number: z.string(),
          complement: z.string().optional(),
          neighborhood: z.string(),
          city: z.string(),
          state: z.string().length(2),
          zipCode: z.string().regex(/^\d{5}-?\d{3}$/),
          country: z.string().default('BR'),
        }).optional(),
        billingAddress: z.object({
          street: z.string(),
          number: z.string(),
          complement: z.string().optional(),
          neighborhood: z.string(),
          city: z.string(),
          state: z.string().length(2),
          zipCode: z.string().regex(/^\d{5}-?\d{3}$/),
          country: z.string().default('BR'),
        }).optional(),
        metadata: z.record(z.unknown()).optional(),
        assignedTo: ToolSchemas.uuid.optional(),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['clients:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: clients:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, useErp, ...updates } = args as any;

      try {
        let result: any;

        if (useErp) {
          // Convert camelCase to snake_case for ERP
          const erpUpdates: any = {};
          if (updates.companyName) erpUpdates.company_name = updates.companyName;
          if (updates.billingAddress) erpUpdates.billing_address = updates.billingAddress;
          if (updates.assignedTo) erpUpdates.assigned_to = updates.assignedTo;
          Object.assign(erpUpdates, updates);
          delete erpUpdates.companyName;
          delete erpUpdates.billingAddress;
          delete erpUpdates.assignedTo;

          result = await erpClient.updateClient(id, erpUpdates);
        } else {
          result = await supabaseClient.updateClient(id, companyId, updates);
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'updated' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to update client');
      }
    }
  );

  // ============================================
  // 5. GET CLIENT 360 VIEW
  // ============================================
  server.registerTool(
    'clients_360',
    {
      title: 'Get Client 360 View',
      description: 'Get comprehensive client view including all related proposals, sales, invoices, payments, activities, and health metrics.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Client UUID'),
        includeHistory: z.boolean().default(true).describe('Include full interaction history'),
        includeFinancials: z.boolean().default(true).describe('Include financial summary'),
        includeHealth: z.boolean().default(true).describe('Include client health score'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['clients:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: clients:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, includeHistory, includeFinancials, includeHealth, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const client = await erpClient.getClientById(id);
          const [proposals, sales, invoices, payments, activities] = await Promise.all([
            erpClient.getProposals({ clientId: id, pageSize: 50 }).catch(() => ({ data: [], total: 0 })),
            erpClient.getSales({ clientId: id, pageSize: 50 }).catch(() => ({ data: [], total: 0 })),
            erpClient.getInvoices({ clientId: id, pageSize: 50 }).catch(() => ({ data: [], total: 0 })),
            erpClient.getPayments({ clientId: id, pageSize: 50 }).catch(() => ({ data: [], total: 0 })),
            erpClient.getClientActivities(id).catch(() => []),
          ]);

          // Calculate financial summary
          let financialSummary = null;
          if (includeFinancials) {
            const totalInvoiced = invoices.data.reduce((sum: number, inv: any) => sum + (inv.total_cents || 0), 0);
            const totalPaid = payments.data.reduce((sum: number, pay: any) => sum + (pay.amount_cents || 0), 0);
            const overdueInvoices = invoices.data.filter((inv: any) => inv.status === 'overdue');
            const overdueAmount = overdueInvoices.reduce((sum: number, inv: any) => sum + (inv.total_cents || 0), 0);

            financialSummary = {
              total_invoiced_cents: totalInvoiced,
              total_paid_cents: totalPaid,
              outstanding_cents: totalInvoiced - totalPaid,
              overdue_count: overdueInvoices.length,
              overdue_amount_cents: overdueAmount,
              average_invoice_value_cents: invoices.data.length > 0 ? totalInvoiced / invoices.data.length : 0,
            };
          }

          // Calculate health score
          let healthScore = null;
          if (includeHealth) {
            const lastActivity = activities.length > 0 ? activities[0].created_at : null;
            const daysSinceActivity = lastActivity ? Math.floor((Date.now() - new Date(lastActivity).getTime()) / (1000 * 60 * 60 * 24)) : 999;

            let score = 100;
            if (daysSinceActivity > 90) score -= 30;
            else if (daysSinceActivity > 30) score -= 15;
            else if (daysSinceActivity > 14) score -= 5;

            if (financialSummary && financialSummary.overdue_amount_cents > 0) score -= 20;
            if (sales.data.some((s: any) => s.stage === 'closed_lost')) score -= 10;

            healthScore = {
              score: Math.max(0, score),
              factors: {
                days_since_last_activity: daysSinceActivity,
                has_overdue_invoices: financialSummary?.overdue_amount_cents > 0 || false,
                recent_lost_sales: sales.data.some((s: any) => s.stage === 'closed_lost'),
                engagement_level: daysSinceActivity < 7 ? 'high' : daysSinceActivity < 30 ? 'medium' : 'low',
              },
              last_activity_at: lastActivity,
            };
          }

          result = {
            client,
            proposals: proposals.data,
            sales: sales.data,
            invoices: invoices.data,
            payments: payments.data,
            activities: includeHistory ? activities : activities.slice(0, 20),
            financial_summary: financialSummary,
            health_score: healthScore,
          };
        } else {
          result = await supabaseClient.getClient360(id, companyId);
        }

        if (!result?.client) {
          throw new ValidationError(`Client not found: ${id}`);
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to get client 360 view');
      }
    }
  );

  // ============================================
  // 6. GET CLIENT SEGMENTS
  // ============================================
  server.registerTool(
    'clients_segments',
    {
      title: 'Get Client Segments',
      description: 'Get client segmentation analysis with counts, metrics, and segment definitions.',
      inputSchema: {
        includeMetrics: z.boolean().default(true).describe('Include revenue and count metrics per segment'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['clients:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: clients:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { includeMetrics, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const clients = await erpClient.getClients({ pageSize: 1000 });
          const segmentMap = new Map<string, { count: number; clients: any[] }>();

          for (const client of clients.data) {
            const segment = client.segment || 'unsegmented';
            if (!segmentMap.has(segment)) {
              segmentMap.set(segment, { count: 0, clients: [] });
            }
            segmentMap.get(segment)!.count++;
            segmentMap.get(segment)!.clients.push(client);
          }

          const segments = Array.from(segmentMap.entries()).map(([name, data]) => {
            let metrics: any = { count: data.count };
            if (includeMetrics) {
              // Would need invoices/payments for revenue metrics
              metrics.avg_lifetime_value_cents = 0;
              metrics.total_revenue_cents = 0;
            }
            return { name, ...metrics };
          });

          result = { segments, total_clients: clients.total };
        } else {
          // Use Supabase query
          const { data, error } = await supabaseClient.getClient().getClient().rpc('get_client_segments', {
            p_company_id: companyId,
            p_include_metrics: includeMetrics,
          });
          if (error) throw new SupabaseError(error.message);
          result = data;
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get client segments');
      }
    }
  );

  // ============================================
  // 7. CLIENT LIFECYCLE MANAGEMENT
  // ============================================
  server.registerTool(
    'clients_lifecycle',
    {
      title: 'Manage Client Lifecycle',
      description: 'Perform lifecycle actions on clients: activate, deactivate, churn, reactivate, or archive.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Client UUID'),
        action: z.enum(['activate', 'deactivate', 'churn', 'reactivate', 'archive']).describe('Lifecycle action'),
        reason: z.string().max(500).optional().describe('Reason for lifecycle change'),
        metadata: z.record(z.unknown()).optional().describe('Additional metadata for the action'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['clients:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: clients:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { id, action, reason, metadata, useErp } = args as any;

      try {
        let result: any;
        let newStatus: string;

        switch (action) {
          case 'activate':
          case 'reactivate':
            newStatus = 'active';
            break;
          case 'deactivate':
            newStatus = 'inactive';
            break;
          case 'churn':
            newStatus = 'churned';
            break;
          case 'archive':
            newStatus = 'archived';
            break;
          default:
            throw new ValidationError(`Unknown action: ${action}`);
        }

        const updates = {
          status: newStatus,
          metadata: {
            ...metadata,
            lifecycle_action: action,
            lifecycle_reason: reason,
            lifecycle_at: new Date().toISOString(),
            lifecycle_by: userId,
          },
        };

        if (useErp) {
          result = await erpClient.updateClient(id, { status: newStatus });
        } else {
          result = await supabaseClient.updateClient(id, companyId, updates);
        }

        // Log lifecycle event (could be an activity)
        return formatToolResponse(
          { ...result, lifecycle_action: action, lifecycle_reason: reason },
          { source: useErp ? 'erp' : 'supabase', action }
        );
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to manage client lifecycle');
      }
    }
  );
}