/**
 * Sales Tools
 * 6 tools for sales pipeline management: pipeline, create, update, stage change, forecast, metrics
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { erpClient } from '../clients/erp-client.js';
import { supabaseClient } from '../clients/supabase-client.js';
import { validateScopes, formatToolResponse, ToolSchemas } from '../server.js';
import { AuthenticationError, ValidationError, ErpError, SupabaseError } from '../utils/errors.js';

/**
 * Sale item schema
 */
const SaleItemSchema = z.object({
  productId: ToolSchemas.uuid.optional().describe('Product/Service UUID (optional for custom items)'),
  name: z.string().min(1).max(200).describe('Item name'),
  description: z.string().max(2000).optional().describe('Item description'),
  quantity: z.number().int().positive().default(1).describe('Quantity'),
  unitPriceCents: z.number().int().min(0).describe('Unit price in cents'),
  discountCents: z.number().int().min(0).default(0).describe('Discount in cents'),
  recurring: z.boolean().default(false).describe('Whether this is a recurring item'),
  billingCycle: z.enum(['monthly', 'quarterly', 'yearly']).optional().describe('Billing cycle if recurring'),
});

/**
 * Register all Sales tools
 */
export function registerSalesTools(server: McpServer): void {
  // ============================================
  // 1. GET SALES PIPELINE
  // ============================================
  server.registerTool(
    'sales_pipeline',
    {
      title: 'Get Sales Pipeline',
      description: 'Get sales pipeline grouped by stage with deal counts, values, conversion rates, and average time in stage.',
      inputSchema: {
        filters: ToolSchemas.saleFilters.shape,
        includeMetrics: z.boolean().default(true).describe('Include conversion metrics and velocity'),
        groupBy: z.enum(['stage', 'assigned_to', 'source']).default('stage').describe('Group pipeline by'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['sales:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: sales:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { filters, includeMetrics, groupBy, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const params = {
            pageSize: 1000,
            stage: filters?.stage,
            assignedTo: filters?.assignedTo,
            clientId: filters?.clientId,
            source: filters?.source,
            dateFrom: filters?.dateFrom,
            dateTo: filters?.dateTo,
          };
          const sales = await erpClient.getSales(params);

          // Group by stage
          const stages = [
            'prospecting',
            'qualification',
            'proposal',
            'negotiation',
            'closed_won',
            'closed_lost',
          ];

          result = {
            groups: stages.map(stage => {
              const deals = sales.data.filter((s: any) => s.stage === stage);
              const totalValue = deals.reduce((sum: number, d: any) => sum + (d.value_cents || 0), 0);
              return {
                stage,
                count: deals.length,
                total_value_cents: totalValue,
                avg_value_cents: deals.length > 0 ? totalValue / deals.length : 0,
                deals: deals.map((d: any) => ({
                  id: d.id,
                  title: d.title,
                  client: d.client,
                  value_cents: d.value_cents,
                  probability: d.probability,
                  expected_close_date: d.expected_close_date,
                  days_in_stage: d.expected_close_date
                    ? Math.ceil((new Date(d.expected_close_date).getTime() - new Date(d.updated_at || d.created_at).getTime()) / (1000 * 60 * 60 * 24))
                    : 0,
                })),
              };
            }),
            summary: {
              total_deals: sales.total,
              total_value_cents: sales.data.reduce((sum: number, d: any) => sum + (d.value_cents || 0), 0),
              weighted_value_cents: sales.data.reduce((sum: number, d: any) => sum + (d.value_cents || 0) * (d.probability || 0) / 100, 0),
            },
          };

          if (includeMetrics) {
            // Calculate conversion rates between stages
            const stageOrder = stages;
            const conversionRates: any[] = [];
            for (let i = 0; i < stageOrder.length - 1; i++) {
              const fromStage = stageOrder[i];
              const toStage = stageOrder[i + 1];
              const fromCount = sales.data.filter((s: any) => s.stage === fromStage).length;
              const toCount = sales.data.filter((s: any) => s.stage === toStage).length;
              conversionRates.push({
                from: fromStage,
                to: toStage,
                rate: fromCount > 0 ? toCount / fromCount : 0,
                from_count: fromCount,
                to_count: toCount,
              });
            }

            // Average velocity
            const closedWon = sales.data.filter((s: any) => s.stage === 'closed_won');
            const avgVelocity = closedWon.length > 0
              ? closedWon.reduce((sum: number, d: any) => {
                  const created = new Date(d.created_at).getTime();
                  const closed = new Date(d.closed_at || d.updated_at).getTime();
                  return sum + (closed - created) / (1000 * 60 * 60 * 24);
                }, 0) / closedWon.length
              : 0;

            result.metrics = {
              conversion_rates: conversionRates,
              avg_velocity_days: Math.round(avgVelocity * 100) / 100,
              win_rate: closedWon.length / Math.max(1, sales.data.filter((s: any) => ['closed_won', 'closed_lost'].includes(s.stage)).length),
            };
          }
        } else {
          // Use Supabase RPC for pipeline
          const { data, error } = await supabaseClient.getClient().getClient().rpc('get_sales_pipeline', {
            p_company_id: companyId,
            p_stage: filters?.stage,
            p_assigned_to: filters?.assignedTo,
            p_client_id: filters?.clientId,
            p_source: filters?.source,
            p_date_from: filters?.dateFrom,
            p_date_to: filters?.dateTo,
            p_include_metrics: includeMetrics,
          });
          if (error) throw new SupabaseError(error.message);
          result = data;
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get sales pipeline');
      }
    }
  );

  // ============================================
  // 2. LIST SALES
  // ============================================
  server.registerTool(
    'sales_list',
    {
      title: 'List Sales',
      description: 'List sales deals with pagination, filtering by stage, client, assigned user, source, value range, and date range.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        filters: ToolSchemas.saleFilters.shape,
        sortBy: z.enum(['created_at', 'updated_at', 'value_cents', 'expected_close_date', 'probability']).default('updated_at'),
        sortOrder: z.enum(['asc', 'desc']).default('desc'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['sales:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: sales:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { page, pageSize, filters, sortBy, sortOrder, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const params = {
            page: page || 1,
            pageSize: pageSize || 20,
            stage: filters?.stage,
            clientId: filters?.clientId,
            assignedTo: filters?.assignedTo,
            source: filters?.source,
            minValue: filters?.minValue,
            maxValue: filters?.maxValue,
            dateFrom: filters?.dateFrom,
            dateTo: filters?.dateTo,
          };
          result = await erpClient.getSales(params);
        } else {
          result = await supabaseClient.getSales(companyId, {
            page: page || 1,
            pageSize: pageSize || 20,
            stage: filters?.stage,
            clientId: filters?.clientId,
            assignedTo: filters?.assignedTo,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to list sales');
      }
    }
  );

  // ============================================
  // 3. GET SALE BY ID
  // ============================================
  server.registerTool(
    'sales_get',
    {
      title: 'Get Sale by ID',
      description: 'Get a single sale deal by ID with full details including items, client, activities, and timeline.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Sale UUID'),
        includeClient: z.boolean().default(true).describe('Include client details'),
        includeActivities: z.boolean().default(true).describe('Include activity timeline'),
        includeProposal: z.boolean().default(false).describe('Include originating proposal'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['sales:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: sales:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, includeClient, includeActivities, includeProposal, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.getSaleById(id);
          if (includeClient && result.client_id) {
            result.client = await erpClient.getClientById(result.client_id).catch(() => null);
          }
          if (includeActivities) {
            result.activities = await erpClient.getSaleActivities(id).catch(() => []);
          }
          if (includeProposal && result.proposal_id) {
            result.proposal = await erpClient.getProposalById(result.proposal_id).catch(() => null);
          }
        } else {
          const { data, error } = await supabaseClient.getClient().getClient()
            .from('sales')
            .select('*')
            .eq('id', id)
            .eq('company_id', companyId)
            .single();

          if (error) {
            if (error.code === 'PGRST116') throw new ValidationError(`Sale not found: ${id}`);
            throw new SupabaseError(error.message);
          }
          result = data;

          if (includeClient && result.client_id) {
            result.client = await supabaseClient.getClientById(result.client_id, companyId);
          }
          if (includeActivities) {
            const { data: activities } = await supabaseClient.getClient().getClient()
              .from('sale_activities')
              .select('*')
              .eq('sale_id', id)
              .eq('company_id', companyId)
              .order('created_at', { ascending: false });
            result.activities = activities || [];
          }
          if (includeProposal && result.proposal_id) {
            result.proposal = await supabaseClient.getClient().getClient()
              .from('proposals')
              .select('*')
              .eq('id', result.proposal_id)
              .eq('company_id', companyId)
              .single()
              .then(({ data }) => data);
          }
        }

        if (!result) {
          throw new ValidationError(`Sale not found: ${id}`);
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to get sale');
      }
    }
  );

  // ============================================
  // 4. CREATE SALE
  // ============================================
  server.registerTool(
    'sales_create',
    {
      title: 'Create Sale',
      description: 'Create a new sale deal from a proposal or manually with items, value, stage, and assignment.',
      inputSchema: {
        clientId: ToolSchemas.uuid.describe('Client UUID'),
        title: z.string().min(1).max(200).describe('Sale title'),
        description: z.string().max(5000).optional().describe('Sale description'),
        items: z.array(SaleItemSchema).min(1).describe('Sale items (at least one)'),
        stage: z.enum(['prospecting', 'qualification', 'proposal', 'negotiation', 'closed_won', 'closed_lost']).default('prospecting'),
        probability: z.number().int().min(0).max(100).default(10).describe('Win probability percentage'),
        expectedCloseDate: z.string().datetime().optional().describe('Expected close date'),
        source: z.enum(['inbound', 'outbound', 'referral', 'partner', 'existing_client', 'marketing']).default('inbound'),
        assignedTo: ToolSchemas.uuid.optional().describe('User ID to assign'),
        proposalId: ToolSchemas.uuid.optional().describe('Originating proposal ID'),
        notes: z.string().optional().describe('Internal notes'),
        tags: z.array(z.string()).default([]).describe('Tags for categorization'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['sales:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: sales:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const {
        clientId,
        title,
        description,
        items,
        stage,
        probability,
        expectedCloseDate,
        source,
        assignedTo,
        proposalId,
        notes,
        tags,
        useErp,
      } = args as any;

      try {
        // Calculate totals
        const valueCents = items.reduce((sum: number, item: any) =>
          sum + item.unitPriceCents * item.quantity - item.discountCents, 0);
        const recurringValueCents = items
          .filter((item: any) => item.recurring)
          .reduce((sum: number, item: any) => sum + item.unitPriceCents * item.quantity - item.discountCents, 0);

        let result: any;

        if (useErp) {
          // If from proposal, get proposal data
          let proposalData: any = null;
          if (proposalId) {
            proposalData = await erpClient.getProposalById(proposalId);
          }

          result = await erpClient.createSale({
            client_id: clientId,
            proposal_id: proposalId,
            title,
            description: description || proposalData?.description,
            items: items.map((item: any) => ({
              product_id: item.productId,
              name: item.name,
              description: item.description,
              quantity: item.quantity,
              unit_price_cents: item.unitPriceCents,
              discount_cents: item.discountCents,
              total_cents: item.unitPriceCents * item.quantity - item.discountCents,
              recurring: item.recurring,
              billing_cycle: item.billingCycle,
            })),
            value_cents: valueCents,
            recurring_value_cents: recurringValueCents,
            currency: 'BRL',
            stage,
            probability,
            expected_close_date: expectedCloseDate,
            source,
            assigned_to: assignedTo || userId,
            notes,
            tags,
          });

          // If from proposal, update proposal status
          if (proposalId && proposalData && proposalData.status !== 'accepted') {
            await erpClient.updateProposal(proposalId, { status: 'accepted', accepted_at: new Date().toISOString() });
          }
        } else {
          // Check if proposal exists and get its data
          let proposalData: any = null;
          if (proposalId) {
            const { data } = await supabaseClient.getClient().getClient()
              .from('proposals')
              .select('*')
              .eq('id', proposalId)
              .eq('company_id', companyId)
              .single();
            proposalData = data;
          }

          result = await supabaseClient.getClient().getClient()
            .from('sales')
            .insert({
              company_id: companyId,
              client_id: clientId,
              proposal_id: proposalId,
              title,
              description: description || proposalData?.description,
              items: items.map((item: any) => ({
                product_id: item.productId,
                name: item.name,
                description: item.description,
                quantity: item.quantity,
                unit_price_cents: item.unitPriceCents,
                discount_cents: item.discountCents,
                total_cents: item.unitPriceCents * item.quantity - item.discountCents,
                recurring: item.recurring,
                billing_cycle: item.billingCycle,
              })),
              value_cents: valueCents,
              recurring_value_cents: recurringValueCents,
              currency: 'BRL',
              stage,
              probability,
              expected_close_date: expectedCloseDate,
              source,
              assigned_to: assignedTo || userId,
              notes,
              tags,
            })
            .select()
            .single();

          // If from proposal, update proposal status
          if (proposalId && proposalData && proposalData.status !== 'accepted') {
            await supabaseClient.getClient().getClient()
              .from('proposals')
              .update({ status: 'accepted', accepted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
              .eq('id', proposalId)
              .eq('company_id', companyId);
          }

          // Log creation activity
          await supabaseClient.getClient().getClient()
            .from('sale_activities')
            .insert({
              sale_id: result.id,
              company_id: companyId,
              type: 'created',
              user_id: userId,
              message: `Sale created: ${title}`,
              metadata: { source, stage, value_cents: valueCents },
            });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'created' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to create sale');
      }
    }
  );

  // ============================================
  // 5. UPDATE SALE
  // ============================================
  server.registerTool(
    'sales_update',
    {
      title: 'Update Sale',
      description: 'Update sale fields including items, value, probability, dates, and assignment.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Sale UUID'),
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(5000).optional(),
        items: z.array(SaleItemSchema).optional(),
        probability: z.number().int().min(0).max(100).optional(),
        expectedCloseDate: z.string().datetime().optional(),
        assignedTo: ToolSchemas.uuid.optional(),
        notes: z.string().optional(),
        tags: z.array(z.string()).optional(),
        recalculate: z.boolean().default(true).describe('Recalculate totals when items change'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['sales:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: sales:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { id, useErp, recalculate, items, ...updates } = args as any;

      try {
        let currentSale: any;
        let result: any;

        if (useErp) {
          currentSale = await erpClient.getSaleById(id);

          // Recalculate totals if items changed
          if (recalculate && items) {
            const allItems = items;
            const valueCents = allItems.reduce((sum: number, item: any) =>
              sum + item.unitPriceCents * item.quantity - item.discountCents, 0);
            const recurringValueCents = allItems
              .filter((item: any) => item.recurring)
              .reduce((sum: number, item: any) => sum + item.unitPriceCents * item.quantity - item.discountCents, 0);

            updates.items = allItems.map((item: any) => ({
              product_id: item.productId,
              name: item.name,
              description: item.description,
              quantity: item.quantity,
              unit_price_cents: item.unitPriceCents,
              discount_cents: item.discountCents,
              total_cents: item.unitPriceCents * item.quantity - item.discountCents,
              recurring: item.recurring,
              billing_cycle: item.billingCycle,
            }));
            updates.value_cents = valueCents;
            updates.recurring_value_cents = recurringValueCents;
          }

          // Convert camelCase to snake_case
          const erpUpdates: any = {};
          if (updates.expectedCloseDate) erpUpdates.expected_close_date = updates.expectedCloseDate;
          if (updates.assignedTo) erpUpdates.assigned_to = updates.assignedTo;
          Object.assign(erpUpdates, updates);
          delete erpUpdates.expectedCloseDate;
          delete erpUpdates.assignedTo;
          delete erpUpdates.recalculate;

          result = await erpClient.updateSale(id, erpUpdates);
        } else {
          currentSale = await supabaseClient.getClient().getClient()
            .from('sales')
            .select('*')
            .eq('id', id)
            .eq('company_id', companyId)
            .single();

          if (!currentSale) {
            throw new ValidationError(`Sale not found: ${id}`);
          }

          // Recalculate totals if items changed
          if (recalculate && items) {
            const allItems = items;
            const valueCents = allItems.reduce((sum: number, item: any) =>
              sum + item.unitPriceCents * item.quantity - item.discountCents, 0);
            const recurringValueCents = allItems
              .filter((item: any) => item.recurring)
              .reduce((sum: number, item: any) => sum + item.unitPriceCents * item.quantity - item.discountCents, 0);

            updates.items = allItems.map((item: any) => ({
              product_id: item.productId,
              name: item.name,
              description: item.description,
              quantity: item.quantity,
              unit_price_cents: item.unitPriceCents,
              discount_cents: item.discountCents,
              total_cents: item.unitPriceCents * item.quantity - item.discountCents,
              recurring: item.recurring,
              billing_cycle: item.billingCycle,
            }));
            updates.value_cents = valueCents;
            updates.recurring_value_cents = recurringValueCents;
          }

          const dbUpdates = {
            ...updates,
            updated_at: new Date().toISOString(),
          };

          if (updates.expectedCloseDate) dbUpdates.expected_close_date = updates.expectedCloseDate;
          if (updates.assignedTo) dbUpdates.assigned_to = updates.assignedTo;

          delete dbUpdates.expectedCloseDate;
          delete dbUpdates.assignedTo;
          delete dbUpdates.recalculate;

          result = await supabaseClient.getClient().getClient()
            .from('sales')
            .update(dbUpdates)
            .eq('id', id)
            .eq('company_id', companyId)
            .select()
            .single();

          // Log update activity
          await supabaseClient.getClient().getClient()
            .from('sale_activities')
            .insert({
              sale_id: id,
              company_id: companyId,
              type: 'updated',
              user_id: userId,
              message: `Sale updated: ${Object.keys(updates).join(', ')}`,
              metadata: { changes: updates },
            });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'updated' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to update sale');
      }
    }
  );

  // ============================================
  // 6. CHANGE SALE STAGE
  // ============================================
  server.registerTool(
    'sales_stage',
    {
      title: 'Change Sale Stage',
      description: 'Move sale to a new stage with automatic probability update, required fields validation, and activity logging.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Sale UUID'),
        stage: z.enum(['prospecting', 'qualification', 'proposal', 'negotiation', 'closed_won', 'closed_lost']).describe('New stage'),
        probability: z.number().int().min(0).max(100).optional().describe('Override default probability for stage'),
        reason: z.string().max(500).optional().describe('Reason for stage change (required for closed_lost)'),
        competitor: z.string().max(100).optional().describe('Competitor name (for closed_lost)'),
        lostReason: z.enum(['price', 'features', 'timing', 'competitor', 'no_need', 'other']).optional().describe('Reason for loss (for closed_lost)'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['sales:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: sales:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { id, stage, probability, reason, competitor, lostReason, useErp } = args as any;

      // Stage default probabilities
      const stageProbabilities: Record<string, number> = {
        prospecting: 10,
        qualification: 25,
        proposal: 50,
        negotiation: 75,
        closed_won: 100,
        closed_lost: 0,
      };

      // Validate required fields for closed_lost
      if (stage === 'closed_lost' && !reason) {
        throw new ValidationError('Reason is required when moving to closed_lost');
      }

      try {
        const now = new Date().toISOString();
        let result: any;
        const finalProbability = probability ?? stageProbabilities[stage];

        if (useErp) {
          const sale = await erpClient.getSaleById(id);
          const updates: any = {
            stage,
            probability: finalProbability,
          };

          if (stage === 'closed_won') {
            updates.closed_at = now;
            updates.actual_close_date = now;
          } else if (stage === 'closed_lost') {
            updates.lost_at = now;
            updates.lost_reason = lostReason;
            updates.competitor = competitor;
            updates.notes = (sale.notes || '') + `\n\nLost: ${reason}`;
          }

          result = await erpClient.updateSale(id, updates);
        } else {
          const sale = await supabaseClient.getClient().getClient()
            .from('sales')
            .select('*')
            .eq('id', id)
            .eq('company_id', companyId)
            .single();

          if (!sale) {
            throw new ValidationError(`Sale not found: ${id}`);
          }

          const updates: any = {
            stage,
            probability: finalProbability,
            updated_at: now,
          };

          if (stage === 'closed_won') {
            updates.closed_at = now;
            updates.actual_close_date = now;
          } else if (stage === 'closed_lost') {
            updates.lost_at = now;
            updates.lost_reason = lostReason;
            updates.competitor = competitor;
            updates.notes = (sale.notes || '') + `\n\nLost: ${reason}`;
          }

          result = await supabaseClient.getClient().getClient()
            .from('sales')
            .update(updates)
            .eq('id', id)
            .eq('company_id', companyId)
            .select()
            .single();

          // Log stage change activity
          await supabaseClient.getClient().getClient()
            .from('sale_activities')
            .insert({
              sale_id: id,
              company_id: companyId,
              type: `stage_${stage}`,
              user_id: userId,
              message: `Stage changed from ${sale.stage} to ${stage}${reason ? `: ${reason}` : ''}`,
              metadata: {
                previous_stage: sale.stage,
                new_stage: stage,
                probability: finalProbability,
                reason,
                competitor,
                lost_reason: lostReason,
              },
            });
        }

        return formatToolResponse(
          { ...result, stage_changed_at: now, previous_stage: sale?.stage },
          { source: useErp ? 'erp' : 'supabase', action: 'stage_change' }
        );
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to change sale stage');
      }
    }
  );

  // ============================================
  // 7. SALES FORECAST
  // ============================================
  server.registerTool(
    'sales_forecast',
    {
      title: 'Sales Forecast',
      description: 'Get sales forecast by period (monthly/quarterly) with weighted pipeline, committed deals, best/worst case scenarios.',
      inputSchema: {
        period: z.enum(['monthly', 'quarterly']).default('monthly').describe('Forecast period'),
        periods: z.number().int().min(1).max(12).default(6).describe('Number of periods to forecast'),
        includeCommitted: z.boolean().default(true).describe('Include committed (high probability) deals'),
        includeBestCase: z.boolean().default(true).describe('Include best case (all pipeline)'),
        includeWorstCase: z.boolean().default(true).describe('Include worst case (only committed)'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['sales:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: sales:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { period, periods, includeCommitted, includeBestCase, includeWorstCase, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const sales = await erpClient.getSales({ pageSize: 2000 });
          const now = new Date();

          // Generate forecast periods
          const forecast: any[] = [];
          for (let i = 0; i < periods; i++) {
            const periodStart = new Date(now.getFullYear(), now.getMonth() + (period === 'monthly' ? i : i * 3), 1);
            const periodEnd = new Date(periodStart);
            periodEnd.setMonth(periodEnd.getMonth() + (period === 'monthly' ? 1 : 3));
            periodEnd.setDate(0);

            const periodDeals = sales.data.filter((s: any) => {
              if (!s.expected_close_date) return false;
              const closeDate = new Date(s.expected_close_date);
              return closeDate >= periodStart && closeDate <= periodEnd && !['closed_won', 'closed_lost'].includes(s.stage);
            });

            const committed = periodDeals.filter((d: any) => d.probability >= 80);
            const pipeline = periodDeals;

            const committedValue = committed.reduce((sum: number, d: any) => sum + d.value_cents, 0);
            const pipelineValue = pipeline.reduce((sum: number, d: any) => sum + d.value_cents, 0);
            const weightedValue = pipeline.reduce((sum: number, d: any) => sum + d.value_cents * d.probability / 100, 0);

            forecast.push({
              period: periodStart.toISOString().slice(0, 7),
              period_start: periodStart.toISOString(),
              period_end: periodEnd.toISOString(),
              committed: includeCommitted ? { value_cents: committedValue, count: committed.length } : null,
              weighted: { value_cents: Math.round(weightedValue), count: pipeline.length },
              best_case: includeBestCase ? { value_cents: pipelineValue, count: pipeline.length } : null,
              worst_case: includeWorstCase ? { value_cents: committedValue, count: committed.length } : null,
            });
          }

          result = { forecast, period, generated_at: now.toISOString() };
        } else {
          const { data, error } = await supabaseClient.getClient().getClient().rpc('get_sales_forecast', {
            p_company_id: companyId,
            p_period: period,
            p_periods: periods,
            p_include_committed: includeCommitted,
            p_include_best_case: includeBestCase,
            p_include_worst_case: includeWorstCase,
          });
          if (error) throw new SupabaseError(error.message);
          result = data;
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to generate sales forecast');
      }
    }
  );

  // ============================================
  // 8. SALES METRICS
  // ============================================
  server.registerTool(
    'sales_metrics',
    {
      title: 'Sales Metrics',
      description: 'Get comprehensive sales metrics: win rate, average deal size, sales cycle, conversion rates, quota attainment.',
      inputSchema: {
        dateFrom: z.string().datetime().optional().describe('Start date for metrics'),
        dateTo: z.string().datetime().optional().describe('End date for metrics'),
        groupBy: z.enum(['overall', 'by_user', 'by_source', 'by_month']).default('overall'),
        includeQuota: z.boolean().default(false).describe('Include quota attainment (requires user quotas)'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['sales:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: sales:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { dateFrom, dateTo, groupBy, includeQuota, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const sales = await erpClient.getSales({ pageSize: 5000 });

          // Filter by date
          let filtered = sales.data;
          if (dateFrom) filtered = filtered.filter((s: any) => new Date(s.created_at) >= new Date(dateFrom));
          if (dateTo) filtered = filtered.filter((s: any) => new Date(s.created_at) <= new Date(dateTo));

          const closedWon = filtered.filter((s: any) => s.stage === 'closed_won');
          const closedLost = filtered.filter((s: any) => s.stage === 'closed_lost');
          const closed = [...closedWon, ...closedLost];

          // Overall metrics
          const totalDeals = filtered.length;
          const wonDeals = closedWon.length;
          const lostDeals = closedLost.length;
          const totalValue = closedWon.reduce((sum: number, d: any) => sum + (d.value_cents || 0), 0);
          const avgDealSize = wonDeals > 0 ? totalValue / wonDeals : 0;
          const winRate = closed.length > 0 ? wonDeals / closed.length : 0;

          // Average sales cycle (days from created to closed_won)
          let avgSalesCycle = 0;
          if (wonDeals > 0) {
            const cycles = closedWon.map((d: any) => {
              const created = new Date(d.created_at).getTime();
              const closed = new Date(d.closed_at || d.updated_at).getTime();
              return (closed - created) / (1000 * 60 * 60 * 24);
            });
            avgSalesCycle = cycles.reduce((a: number, b: number) => a + b, 0) / cycles.length;
          }

          // By user if requested
          let byUser: any[] = [];
          if (groupBy === 'by_user') {
            const userMap = new Map<string, any>();
            for (const deal of filtered) {
              const userId = deal.assigned_to || 'unassigned';
              if (!userMap.has(userId)) {
                userMap.set(userId, { user_id: userId, deals: 0, won: 0, lost: 0, value_cents: 0 });
              }
              const stats = userMap.get(userId);
              stats.deals++;
              if (deal.stage === 'closed_won') {
                stats.won++;
                stats.value_cents += deal.value_cents || 0;
              } else if (deal.stage === 'closed_lost') {
                stats.lost++;
              }
            }
            byUser = Array.from(userMap.values()).map(u => ({
              ...u,
              win_rate: (u.won + u.lost) > 0 ? u.won / (u.won + u.lost) : 0,
              avg_deal_size: u.won > 0 ? u.value_cents / u.won : 0,
            }));
          }

          // By source if requested
          let bySource: any[] = [];
          if (groupBy === 'by_source') {
            const sourceMap = new Map<string, any>();
            for (const deal of filtered) {
              const source = deal.source || 'unknown';
              if (!sourceMap.has(source)) {
                sourceMap.set(source, { source, deals: 0, won: 0, lost: 0, value_cents: 0 });
              }
              const stats = sourceMap.get(source);
              stats.deals++;
              if (deal.stage === 'closed_won') {
                stats.won++;
                stats.value_cents += deal.value_cents || 0;
              } else if (deal.stage === 'closed_lost') {
                stats.lost++;
              }
            }
            bySource = Array.from(sourceMap.values()).map(s => ({
              ...s,
              win_rate: (s.won + s.lost) > 0 ? s.won / (s.won + s.lost) : 0,
            }));
          }

          result = {
            period: { from: dateFrom, to: dateTo },
            overall: {
              total_deals: totalDeals,
              open_deals: filtered.filter((d: any) => !['closed_won', 'closed_lost'].includes(d.stage)).length,
              won_deals: wonDeals,
              lost_deals: lostDeals,
              win_rate: Math.round(winRate * 10000) / 100, // percentage with 2 decimals
              total_value_cents: totalValue,
              avg_deal_size_cents: Math.round(avgDealSize),
              avg_sales_cycle_days: Math.round(avgSalesCycle * 100) / 100,
            },
            by_user: byUser,
            by_source: bySource,
          };
        } else {
          const { data, error } = await supabaseClient.getClient().getClient().rpc('get_sales_metrics', {
            p_company_id: companyId,
            p_date_from: dateFrom,
            p_date_to: dateTo,
            p_group_by: groupBy,
            p_include_quota: includeQuota,
          });
          if (error) throw new SupabaseError(error.message);
          result = data;
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get sales metrics');
      }
    }
  );
}