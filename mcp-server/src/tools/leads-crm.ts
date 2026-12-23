/**
 * Leads & CRM Tools
 * 8 tools for lead management: list, get, create, update, convert, score, activities, bulk operations
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { erpClient } from '../clients/erp-client.js';
import { supabaseClient } from '../clients/supabase-client.js';
import { validateScopes, formatToolResponse, formatToolError, ToolSchemas } from '../server.js';
import { AuthenticationError, ValidationError, ErpError, SupabaseError } from '../utils/errors.js';

/**
 * Register all Leads & CRM tools
 */
export function registerLeadsCrmTools(server: McpServer): void {
  // ============================================
  // 1. LIST LEADS
  // ============================================
  server.registerTool(
    'leads_list',
    {
      title: 'List Leads',
      description: 'List leads with pagination, filtering, and search. Supports filtering by status, source, assigned user, tags, and free-text search.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        filters: ToolSchemas.leadFilters.shape,
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase (default: Supabase)'),
      },
    },
    async (args, extra) => {
      // Validate scopes
      if (!validateScopes(extra?.scopes, ['leads:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: leads:read');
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
          // Use ERP REST API
          const params = {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            source: filters?.source,
            assignedTo: filters?.assignedTo,
            tags: filters?.tags,
            search: filters?.search,
          };
          result = await erpClient.getLeads(params);
        } else {
          // Use Supabase (with RLS)
          result = await supabaseClient.getLeads(companyId, {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            search: filters?.search,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to list leads');
      }
    }
  );

  // ============================================
  // 2. GET LEAD BY ID
  // ============================================
  server.registerTool(
    'leads_get',
    {
      title: 'Get Lead by ID',
      description: 'Get a single lead by ID with full details including activities, score breakdown, and conversion history.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Lead UUID'),
        includeDetails: z.boolean().default(true).describe('Include activities, score details, and related data'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['leads:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: leads:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, includeDetails, useErp } = args as { id: string; includeDetails?: boolean; useErp?: boolean };

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.getLeadById(id);
          if (includeDetails) {
            const [activities, scoreDetails] = await Promise.all([
              erpClient.getLeadActivities(id).catch(() => []),
              erpClient.getLeadScore(id).catch(() => null),
            ]);
            result = { ...result, activities, scoreDetails };
          }
        } else {
          if (includeDetails) {
            result = await supabaseClient.getLeadWithDetails(id, companyId);
          } else {
            result = await supabaseClient.getLeadById(id, companyId);
          }
        }

        if (!result) {
          throw new ValidationError(`Lead not found: ${id}`);
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to get lead');
      }
    }
  );

  // ============================================
  // 3. CREATE LEAD
  // ============================================
  server.registerTool(
    'leads_create',
    {
      title: 'Create Lead',
      description: 'Create a new lead with automatic scoring. Supports both ERP and Supabase backends.',
      inputSchema: {
        name: z.string().min(1).max(200).describe('Lead full name'),
        email: ToolSchemas.email.describe('Lead email address'),
        phone: ToolSchemas.phone.optional().describe('Phone in E.164 format'),
        companyName: z.string().max(200).optional().describe('Company name'),
        source: z.string().max(100).default('mcp').describe('Lead source (e.g., website, referral, mcp)'),
        tags: z.array(z.string()).default([]).describe('Tags for categorization'),
        notes: z.string().optional().describe('Initial notes'),
        metadata: z.record(z.unknown()).default({}).describe('Additional metadata'),
        assignedTo: ToolSchemas.uuid.optional().describe('User ID to assign'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['leads:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: leads:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;

      const {
        name,
        email,
        phone,
        companyName,
        source,
        tags,
        notes,
        metadata,
        assignedTo,
        useErp,
      } = args as any;

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.createLead({
            name,
            email,
            phone,
            company_name: companyName,
            source,
            tags,
            notes,
            metadata,
            assigned_to: assignedTo,
          });
        } else {
          result = await supabaseClient.createLeadWithScoring({
            company_id: companyId,
            name,
            email,
            phone,
            company_name: companyName,
            source,
            tags,
            notes,
            metadata,
            assigned_to: assignedTo || userId,
            status: 'new',
            score: 0,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'created' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to create lead');
      }
    }
  );

  // ============================================
  // 4. UPDATE LEAD
  // ============================================
  server.registerTool(
    'leads_update',
    {
      title: 'Update Lead',
      description: 'Update lead fields including status, assignment, tags, score, and custom fields.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Lead UUID'),
        name: z.string().min(1).max(200).optional(),
        email: ToolSchemas.email.optional(),
        phone: ToolSchemas.phone.optional(),
        companyName: z.string().max(200).optional(),
        status: z.enum(['new', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost']).optional(),
        source: z.string().max(100).optional(),
        tags: z.array(z.string()).optional(),
        score: z.number().int().min(0).max(100).optional(),
        notes: z.string().optional(),
        metadata: z.record(z.unknown()).optional(),
        assignedTo: ToolSchemas.uuid.optional(),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['leads:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: leads:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, useErp, ...updates } = args as any;

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.updateLead(id, updates);
        } else {
          result = await supabaseClient.updateLead(id, companyId, updates);
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'updated' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to update lead');
      }
    }
  );

  // ============================================
  // 5. CONVERT LEAD TO CLIENT
  // ============================================
  server.registerTool(
    'leads_convert',
    {
      title: 'Convert Lead to Client',
      description: 'Convert a qualified lead into a client. Creates client record, transfers data, and optionally creates initial proposal/sale.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Lead UUID to convert'),
        clientData: z.object({
          name: z.string().min(1).max(200).optional().describe('Override client name'),
          email: ToolSchemas.email.optional().describe('Override client email'),
          phone: ToolSchemas.phone.optional().describe('Override client phone'),
          document: z.string().max(20).optional().describe('CPF/CNPJ document'),
          companyName: z.string().max(200).optional().describe('Override company name'),
          segment: z.string().optional().describe('Client segment'),
          tags: z.array(z.string()).default([]).describe('Client tags'),
          status: z.enum(['active', 'inactive']).default('active').describe('Initial client status'),
          address: z.object({
            street: z.string(),
            number: z.string(),
            complement: z.string().optional(),
            neighborhood: z.string(),
            city: z.string(),
            state: z.string().length(2),
            zipCode: z.string().regex(/^\d{5}-?\d{3}$/),
            country: z.string().default('BR'),
          }).optional().describe('Client address'),
        }).optional().describe('Optional client data overrides'),
        createProposal: z.boolean().default(false).describe('Create initial proposal from template'),
        proposalTemplateId: ToolSchemas.uuid.optional().describe('Template ID for proposal'),
        createSale: z.boolean().default(true).describe('Create initial sale opportunity'),
        saleData: z.object({
          title: z.string().min(1).max(200),
          valueCents: z.number().int().positive(),
          stage: z.enum(['prospecting', 'qualification', 'proposal', 'negotiation']).default('proposal'),
          expectedCloseDate: z.string().datetime().optional(),
          probability: z.number().min(0).max(100).default(50),
        }).optional().describe('Sale data if creating sale'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['leads:write', 'clients:write', 'admin:all'])) {
        throw new AuthenticationError('Required scopes: leads:write, clients:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { id, clientData, createProposal, proposalTemplateId, createSale, saleData, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          // ERP conversion (may need multiple calls)
          const lead = await erpClient.getLeadById(id);
          const clientPayload = {
            name: clientData?.name || lead.name,
            email: clientData?.email || lead.email,
            phone: clientData?.phone || lead.phone,
            document: clientData?.document,
            company_name: clientData?.companyName || lead.company_name,
            segment: clientData?.segment,
            tags: clientData?.tags || [],
            status: clientData?.status || 'active',
            address: clientData?.address,
          };
          const client = await erpClient.createClient(clientPayload);

          // Update lead status
          await erpClient.updateLead(id, { status: 'won', client_id: client.id });

          result = { lead: { ...lead, status: 'won', client_id: client.id }, client };
        } else {
          // Supabase conversion (transactional via stored procedure)
          result = await supabaseClient.convertLeadToClient(id, companyId, userId);
        }

        // Create proposal if requested
        if (createProposal && proposalTemplateId) {
          try {
            const proposal = await supabaseClient.createProposalFromTemplate(
              proposalTemplateId,
              result.client.id,
              companyId,
              userId
            );
            result.proposal = proposal;
          } catch (error) {
            console.warn('Failed to create proposal:', error);
          }
        }

        // Create sale if requested
        if (createSale && saleData) {
          try {
            const sale = await supabaseClient.createSale({
              company_id: companyId,
              client_id: result.client.id,
              title: saleData.title,
              stage: saleData.stage,
              value_cents: saleData.valueCents,
              currency: 'BRL',
              probability: saleData.probability,
              expected_close_date: saleData.expectedCloseDate,
              assigned_to: userId,
              tags: [],
              notes: `Created from lead conversion: ${id}`,
            });
            result.sale = sale;
          } catch (error) {
            console.warn('Failed to create sale:', error);
          }
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'converted' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to convert lead');
      }
    }
  );

  // ============================================
  // 6. GET LEAD SCORE
  // ============================================
  server.registerTool(
    'leads_score',
    {
      title: 'Get Lead Score',
      description: 'Get detailed lead scoring breakdown including factors, history, and recommendations.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Lead UUID'),
        recalculate: z.boolean().default(false).describe('Force recalculation of score'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['leads:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: leads:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, recalculate, useErp } = args as { id: string; recalculate?: boolean; useErp?: boolean };

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.getLeadScore(id);
          if (recalculate) {
            result = await erpClient.recalculateLeadScore(id);
          }
        } else {
          const leadDetails = await supabaseClient.getLeadWithDetails(id, companyId);
          result = {
            score: leadDetails.score,
            score_details: leadDetails.score_details,
            factors: leadDetails.score_details?.factors || [],
            recommendations: leadDetails.score_details?.recommendations || [],
            last_calculated: leadDetails.score_details?.last_calculated,
          };
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get lead score');
      }
    }
  );

  // ============================================
  // 7. GET LEAD ACTIVITIES
  // ============================================
  server.registerTool(
    'leads_activities',
    {
      title: 'Get Lead Activities',
      description: 'Get all activities for a lead (emails, calls, meetings, notes, tasks) with pagination.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Lead UUID'),
        pagination: ToolSchemas.pagination.shape,
        type: z.enum(['email', 'call', 'meeting', 'note', 'task', 'all']).default('all').describe('Filter by activity type'),
        fromDate: z.string().datetime().optional().describe('Filter from date'),
        toDate: z.string().datetime().optional().describe('Filter to date'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['leads:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: leads:read');
      }

      const { id, pagination, type, fromDate, toDate, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const activities = await erpClient.getLeadActivities(id);
          // Filter in memory (ERP may not support server-side filtering)
          let filtered = activities;
          if (type !== 'all') filtered = filtered.filter((a: any) => a.type === type);
          if (fromDate) filtered = filtered.filter((a: any) => new Date(a.created_at) >= new Date(fromDate));
          if (toDate) filtered = filtered.filter((a: any) => new Date(a.created_at) <= new Date(toDate));

          // Paginate
          const page = pagination?.page || 1;
          const pageSize = pagination?.pageSize || 20;
          const start = (page - 1) * pageSize;
          result = {
            data: filtered.slice(start, start + pageSize),
            total: filtered.length,
            page,
            pageSize,
          };
        } else {
          // Supabase would need a separate activities table query
          // For now, return from lead details
          const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
          const leadDetails = await supabaseClient.getLeadWithDetails(id, companyId);
          let activities = leadDetails.activities || [];

          if (type !== 'all') activities = activities.filter((a: any) => a.type === type);
          if (fromDate) activities = activities.filter((a: any) => new Date(a.created_at) >= new Date(fromDate));
          if (toDate) activities = activities.filter((a: any) => new Date(a.created_at) <= new Date(toDate));

          const page = pagination?.page || 1;
          const pageSize = pagination?.pageSize || 20;
          const start = (page - 1) * pageSize;
          result = {
            data: activities.slice(start, start + pageSize),
            total: activities.length,
            page,
            pageSize,
          };
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get lead activities');
      }
    }
  );

  // ============================================
  // 8. BULK OPERATIONS ON LEADS
  // ============================================
  server.registerTool(
    'leads_bulk',
    {
      title: 'Bulk Lead Operations',
      description: 'Perform bulk operations on multiple leads: create, update, delete, or change status.',
      inputSchema: {
        operation: z.enum(['create', 'update', 'delete', 'change_status', 'assign', 'tag']).describe('Operation to perform'),
        leads: z.array(z.object({
          id: ToolSchemas.uuid.optional().describe('Required for update/delete/assign/tag'),
          name: z.string().min(1).max(200).optional(),
          email: ToolSchemas.email.optional(),
          phone: ToolSchemas.phone.optional(),
          companyName: z.string().max(200).optional(),
          source: z.string().max(100).optional(),
          status: z.enum(['new', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost']).optional(),
          tags: z.array(z.string()).optional(),
          score: z.number().int().min(0).max(100).optional(),
          notes: z.string().optional(),
          metadata: z.record(z.unknown()).optional(),
          assignedTo: ToolSchemas.uuid.optional(),
        })).min(1).max(100).describe('Array of lead operations (max 100)'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['leads:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: leads:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { operation, leads, useErp } = args as any;

      try {
        let result: any = { success: [], errors: [] };

        if (useErp) {
          // ERP bulk operations - process sequentially
          for (const leadOp of leads) {
            try {
              let leadResult: any;
              switch (operation) {
                case 'create':
                  leadResult = await erpClient.createLead({
                    ...leadOp,
                    company_id: companyId,
                  });
                  break;
                case 'update':
                  if (!leadOp.id) throw new ValidationError('ID required for update');
                  leadResult = await erpClient.updateLead(leadOp.id, leadOp);
                  break;
                case 'delete':
                  if (!leadOp.id) throw new ValidationError('ID required for delete');
                  await erpClient.deleteLead(leadOp.id);
                  leadResult = { id: leadOp.id, deleted: true };
                  break;
                case 'change_status':
                  if (!leadOp.id || !leadOp.status) throw new ValidationError('ID and status required');
                  leadResult = await erpClient.updateLead(leadOp.id, { status: leadOp.status });
                  break;
                case 'assign':
                  if (!leadOp.id || !leadOp.assignedTo) throw new ValidationError('ID and assignedTo required');
                  leadResult = await erpClient.updateLead(leadOp.id, { assigned_to: leadOp.assignedTo });
                  break;
                case 'tag':
                  if (!leadOp.id || !leadOp.tags) throw new ValidationError('ID and tags required');
                  leadResult = await erpClient.updateLead(leadOp.id, { tags: leadOp.tags });
                  break;
              }
              result.success.push(leadResult);
            } catch (error) {
              result.errors.push({ lead: leadOp, error: error instanceof Error ? error.message : 'Unknown error' });
            }
          }
        } else {
          // Supabase bulk operations
          if (operation === 'create') {
            const leadsToCreate = leads.map((l: any) => ({
              ...l,
              company_id: companyId,
              status: l.status || 'new',
              score: l.score || 0,
              tags: l.tags || [],
              metadata: l.metadata || {},
              assigned_to: l.assignedTo || userId,
            }));
            result = await supabaseClient.bulkUpsertLeads(leadsToCreate, companyId);
          } else {
            // For other operations, process individually
            for (const leadOp of leads) {
              try {
                let leadResult: any;
                switch (operation) {
                  case 'update':
                    if (!leadOp.id) throw new ValidationError('ID required for update');
                    leadResult = await supabaseClient.updateLead(leadOp.id, companyId, leadOp);
                    break;
                  case 'delete':
                    if (!leadOp.id) throw new ValidationError('ID required for delete');
                    await supabaseClient.deleteLead(leadOp.id, companyId);
                    leadResult = { id: leadOp.id, deleted: true };
                    break;
                  case 'change_status':
                    if (!leadOp.id || !leadOp.status) throw new ValidationError('ID and status required');
                    leadResult = await supabaseClient.updateLead(leadOp.id, companyId, { status: leadOp.status });
                    break;
                  case 'assign':
                    if (!leadOp.id || !leadOp.assignedTo) throw new ValidationError('ID and assignedTo required');
                    leadResult = await supabaseClient.updateLead(leadOp.id, companyId, { assigned_to: leadOp.assignedTo });
                    break;
                  case 'tag':
                    if (!leadOp.id || !leadOp.tags) throw new ValidationError('ID and tags required');
                    leadResult = await supabaseClient.updateLead(leadOp.id, companyId, { tags: leadOp.tags });
                    break;
                }
                result.success.push(leadResult);
              } catch (error) {
                result.errors.push({ lead: leadOp, error: error instanceof Error ? error.message : 'Unknown error' });
              }
            }
          }
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', operation });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to perform bulk operation');
      }
    }
  );
}