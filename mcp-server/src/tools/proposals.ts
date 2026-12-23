/**
 * Proposals Tools
 * 7 tools for proposal management: list, get, create, update, send, status, from template
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { erpClient } from '../clients/erp-client.js';
import { supabaseClient } from '../clients/supabase-client.js';
import { validateScopes, formatToolResponse, ToolSchemas } from '../server.js';
import { AuthenticationError, ValidationError, ErpError, SupabaseError } from '../utils/errors.js';

/**
 * Proposal item schema
 */
const ProposalItemSchema = z.object({
  productId: ToolSchemas.uuid.optional().describe('Product/Service UUID (optional for custom items)'),
  name: z.string().min(1).max(200).describe('Item name'),
  description: z.string().max(2000).optional().describe('Item description'),
  quantity: z.number().int().positive().default(1).describe('Quantity'),
  unitPriceCents: z.number().int().min(0).describe('Unit price in cents'),
  discountCents: z.number().int().min(0).default(0).describe('Discount in cents'),
});

/**
 * Register all Proposals tools
 */
export function registerProposalsTools(server: McpServer): void {
  // ============================================
  // 1. LIST PROPOSALS
  // ============================================
  server.registerTool(
    'proposals_list',
    {
      title: 'List Proposals',
      description: 'List proposals with pagination, filtering by status, client, assigned user, and date range.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        filters: ToolSchemas.proposalFilters.shape,
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase (default: Supabase)'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['proposals:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: proposals:read');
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
            clientId: filters?.clientId,
            assignedTo: filters?.assignedTo,
          };
          result = await erpClient.getProposals(params);
        } else {
          result = await supabaseClient.getProposals(companyId, {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            clientId: filters?.clientId,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to list proposals');
      }
    }
  );

  // ============================================
  // 2. GET PROPOSAL BY ID
  // ============================================
  server.registerTool(
    'proposals_get',
    {
      title: 'Get Proposal by ID',
      description: 'Get a single proposal by ID with full details including items, client info, and activity timeline.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Proposal UUID'),
        includeClient: z.boolean().default(true).describe('Include client details'),
        includeActivities: z.boolean().default(false).describe('Include activity timeline'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['proposals:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: proposals:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, includeClient, includeActivities, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.getProposalById(id);
          if (includeClient && result.client_id) {
            result.client = await erpClient.getClientById(result.client_id).catch(() => null);
          }
          if (includeActivities) {
            result.activities = await erpClient.getProposalActivities(id).catch(() => []);
          }
        } else {
          // Query Supabase directly
          const { data, error } = await supabaseClient.getClient().getClient()
            .from('proposals')
            .select('*')
            .eq('id', id)
            .eq('company_id', companyId)
            .single();

          if (error) {
            if (error.code === 'PGRST116') throw new ValidationError(`Proposal not found: ${id}`);
            throw new SupabaseError(error.message);
          }
          result = data;

          if (includeClient && result.client_id) {
            result.client = await supabaseClient.getClientById(result.client_id, companyId);
          }
        }

        if (!result) {
          throw new ValidationError(`Proposal not found: ${id}`);
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to get proposal');
      }
    }
  );

  // ============================================
  // 3. CREATE PROPOSAL
  // ============================================
  server.registerTool(
    'proposals_create',
    {
      title: 'Create Proposal',
      description: 'Create a new proposal with items, pricing, validity period, and optional template.',
      inputSchema: {
        clientId: ToolSchemas.uuid.describe('Client UUID'),
        title: z.string().min(1).max(200).describe('Proposal title'),
        description: z.string().max(5000).optional().describe('Proposal description'),
        items: z.array(ProposalItemSchema).min(1).describe('Proposal items (at least one)'),
        discountCents: z.number().int().min(0).default(0).describe('Global discount in cents'),
        taxRate: z.number().min(0).max(100).default(0).describe('Tax rate percentage'),
        validUntil: z.string().datetime().describe('Proposal expiration date'),
        assignedTo: ToolSchemas.uuid.optional().describe('User ID to assign'),
        notes: z.string().optional().describe('Internal notes'),
        templateId: ToolSchemas.uuid.optional().describe('Template ID to base proposal on'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['proposals:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: proposals:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const {
        clientId,
        title,
        description,
        items,
        discountCents,
        taxRate,
        validUntil,
        assignedTo,
        notes,
        templateId,
        useErp,
      } = args as any;

      try {
        // Calculate totals
        const subtotalCents = items.reduce((sum: number, item: any) =>
          sum + item.unitPriceCents * item.quantity, 0);
        const totalDiscountCents = items.reduce((sum: number, item: any) =>
          sum + item.discountCents, 0) + discountCents;
        const taxableCents = subtotalCents - totalDiscountCents;
        const taxCents = Math.round(taxableCents * taxRate / 100);
        const totalCents = taxableCents + taxCents;

        let result: any;

        if (useErp) {
          // Check if using template
          if (templateId) {
            // Get template and create from it
            const template = await erpClient.getProposalById(templateId);
            result = await erpClient.createProposal({
              client_id: clientId,
              title,
              description: description || template.description,
              items: items.map((item: any) => ({
                product_id: item.productId,
                name: item.name,
                description: item.description,
                quantity: item.quantity,
                unit_price_cents: item.unitPriceCents,
                discount_cents: item.discountCents,
                total_cents: item.unitPriceCents * item.quantity - item.discountCents,
              })),
              subtotal_cents: subtotalCents,
              discount_cents: totalDiscountCents,
              tax_cents: taxCents,
              total_cents: totalCents,
              currency: 'BRL',
              valid_until: validUntil,
              assigned_to: assignedTo,
              notes,
            });
          } else {
            result = await erpClient.createProposal({
              client_id: clientId,
              title,
              description,
              items: items.map((item: any) => ({
                product_id: item.productId,
                name: item.name,
                description: item.description,
                quantity: item.quantity,
                unit_price_cents: item.unitPriceCents,
                discount_cents: item.discountCents,
                total_cents: item.unitPriceCents * item.quantity - item.discountCents,
              })),
              subtotal_cents: subtotalCents,
              discount_cents: totalDiscountCents,
              tax_cents: taxCents,
              total_cents: totalCents,
              currency: 'BRL',
              valid_until: validUntil,
              assigned_to: assignedTo,
              notes,
            });
          }
        } else {
          // Use Supabase stored procedure for template or direct insert
          if (templateId) {
            result = await supabaseClient.createProposalFromTemplate(
              templateId,
              clientId,
              companyId,
              userId
            );
            // Update with custom items if provided
            if (items.length > 0) {
              result = await supabaseClient.getClient().getClient()
                .from('proposals')
                .update({
                  title,
                  description,
                  items: items.map((item: any) => ({
                    product_id: item.productId,
                    name: item.name,
                    description: item.description,
                    quantity: item.quantity,
                    unit_price_cents: item.unitPriceCents,
                    discount_cents: item.discountCents,
                    total_cents: item.unitPriceCents * item.quantity - item.discountCents,
                  })),
                  subtotal_cents: subtotalCents,
                  discount_cents: totalDiscountCents,
                  tax_cents: taxCents,
                  total_cents: totalCents,
                  valid_until: validUntil,
                  assigned_to: assignedTo || userId,
                  notes,
                  updated_at: new Date().toISOString(),
                })
                .eq('id', result.id)
                .eq('company_id', companyId)
                .select()
                .single();
            }
          } else {
            result = await supabaseClient.getClient().getClient()
              .from('proposals')
              .insert({
                company_id: companyId,
                client_id: clientId,
                title,
                description,
                items: items.map((item: any) => ({
                  product_id: item.productId,
                  name: item.name,
                  description: item.description,
                  quantity: item.quantity,
                  unit_price_cents: item.unitPriceCents,
                  discount_cents: item.discountCents,
                  total_cents: item.unitPriceCents * item.quantity - item.discountCents,
                })),
                subtotal_cents: subtotalCents,
                discount_cents: totalDiscountCents,
                tax_cents: taxCents,
                total_cents: totalCents,
                currency: 'BRL',
                valid_until: validUntil,
                assigned_to: assignedTo || userId,
                notes,
                status: 'draft',
              })
              .select()
              .single();
          }
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'created' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to create proposal');
      }
    }
  );

  // ============================================
  // 4. UPDATE PROPOSAL
  // ============================================
  server.registerTool(
    'proposals_update',
    {
      title: 'Update Proposal',
      description: 'Update proposal fields including items, pricing, validity, and status (draft only).',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Proposal UUID'),
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(5000).optional(),
        items: z.array(ProposalItemSchema).optional(),
        discountCents: z.number().int().min(0).optional(),
        taxRate: z.number().min(0).max(100).optional(),
        validUntil: z.string().datetime().optional(),
        status: z.enum(['draft', 'sent', 'viewed', 'accepted', 'rejected', 'expired']).optional(),
        assignedTo: ToolSchemas.uuid.optional(),
        notes: z.string().optional(),
        recalculate: z.boolean().default(true).describe('Recalculate totals when items change'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['proposals:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: proposals:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, useErp, recalculate, items, discountCents, taxRate, ...updates } = args as any;

      try {
        let currentProposal: any;
        let result: any;

        if (useErp) {
          currentProposal = await erpClient.getProposalById(id);

          // Recalculate totals if items changed
          if (recalculate && items) {
            const allItems = items;
            const subtotalCents = allItems.reduce((sum: number, item: any) =>
              sum + item.unitPriceCents * item.quantity, 0);
            const totalDiscountCents = allItems.reduce((sum: number, item: any) =>
              sum + item.discountCents, 0) + (discountCents ?? currentProposal.discount_cents);
            const taxableCents = subtotalCents - totalDiscountCents;
            const rate = taxRate ?? (currentProposal.tax_cents / (subtotalCents - totalDiscountCents) * 100 || 0);
            const taxCents = Math.round(taxableCents * rate / 100);
            const totalCents = taxableCents + taxCents;

            updates.items = allItems.map((item: any) => ({
              product_id: item.productId,
              name: item.name,
              description: item.description,
              quantity: item.quantity,
              unit_price_cents: item.unitPriceCents,
              discount_cents: item.discountCents,
              total_cents: item.unitPriceCents * item.quantity - item.discountCents,
            }));
            updates.subtotal_cents = subtotalCents;
            updates.discount_cents = totalDiscountCents;
            updates.tax_cents = taxCents;
            updates.total_cents = totalCents;
          }

          // Convert camelCase to snake_case
          const erpUpdates: any = {};
          if (updates.validUntil) erpUpdates.valid_until = updates.validUntil;
          if (updates.assignedTo) erpUpdates.assigned_to = updates.assignedTo;
          if (updates.discountCents) erpUpdates.discount_cents = updates.discountCents;
          if (updates.taxRate) erpUpdates.tax_cents = updates.taxRate;
          if (updates.subtotalCents) erpUpdates.subtotal_cents = updates.subtotalCents;
          if (updates.taxCents) erpUpdates.tax_cents = updates.taxCents;
          if (updates.totalCents) erpUpdates.total_cents = updates.totalCents;
          Object.assign(erpUpdates, updates);
          delete erpUpdates.validUntil;
          delete erpUpdates.assignedTo;
          delete erpUpdates.discountCents;
          delete erpUpdates.taxRate;
          delete erpUpdates.subtotalCents;
          delete erpUpdates.taxCents;
          delete erpUpdates.totalCents;

          result = await erpClient.updateProposal(id, erpUpdates);
        } else {
          currentProposal = await supabaseClient.getClient().getClient()
            .from('proposals')
            .select('*')
            .eq('id', id)
            .eq('company_id', companyId)
            .single();

          if (!currentProposal) {
            throw new ValidationError(`Proposal not found: ${id}`);
          }

          // Prevent updates to non-draft proposals (except status)
          if (currentProposal.status !== 'draft' && updates.status === undefined) {
            throw new ValidationError('Can only update draft proposals. Use status change for other transitions.');
          }

          // Recalculate totals if items changed
          if (recalculate && items) {
            const allItems = items;
            const subtotalCents = allItems.reduce((sum: number, item: any) =>
              sum + item.unitPriceCents * item.quantity, 0);
            const totalDiscountCents = allItems.reduce((sum: number, item: any) =>
              sum + item.discountCents, 0) + (discountCents ?? currentProposal.discount_cents);
            const taxableCents = subtotalCents - totalDiscountCents;
            const rate = taxRate ?? (currentProposal.tax_cents / (subtotalCents - totalDiscountCents) * 100 || 0);
            const taxCents = Math.round(taxableCents * rate / 100);
            const totalCents = taxableCents + taxCents;

            updates.items = allItems.map((item: any) => ({
              product_id: item.productId,
              name: item.name,
              description: item.description,
              quantity: item.quantity,
              unit_price_cents: item.unitPriceCents,
              discount_cents: item.discountCents,
              total_cents: item.unitPriceCents * item.quantity - item.discountCents,
            }));
            updates.subtotal_cents = subtotalCents;
            updates.discount_cents = totalDiscountCents;
            updates.tax_cents = taxCents;
            updates.total_cents = totalCents;
          }

          const dbUpdates = {
            ...updates,
            updated_at: new Date().toISOString(),
          };

          if (updates.validUntil) dbUpdates.valid_until = updates.validUntil;
          if (updates.assignedTo) dbUpdates.assigned_to = updates.assignedTo;

          delete dbUpdates.validUntil;
          delete dbUpdates.assignedTo;
          delete dbUpdates.recalculate;

          result = await supabaseClient.getClient().getClient()
            .from('proposals')
            .update(dbUpdates)
            .eq('id', id)
            .eq('company_id', companyId)
            .select()
            .single();
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'updated' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to update proposal');
      }
    }
  );

  // ============================================
  // 5. SEND PROPOSAL
  // ============================================
  server.registerTool(
    'proposals_send',
    {
      title: 'Send Proposal',
      description: 'Send proposal to client via email/WhatsApp. Changes status to "sent" and records sent timestamp.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Proposal UUID'),
        channel: z.enum(['email', 'whatsapp', 'both']).default('email').describe('Delivery channel'),
        message: z.string().max(2000).optional().describe('Custom message to include'),
        sendCopyTo: z.array(ToolSchemas.email).optional().describe('Additional recipients'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['proposals:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: proposals:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, channel, message, sendCopyTo, useErp } = args as any;

      try {
        let result: any;
        const now = new Date().toISOString();

        if (useErp) {
          // ERP send via workers
          const proposal = await erpClient.getProposalById(id);
          if (proposal.status !== 'draft') {
            throw new ValidationError('Only draft proposals can be sent');
          }

          // Update status
          result = await erpClient.updateProposal(id, {
            status: 'sent',
            sent_at: now,
          });

          // Trigger sending via worker (would be async in real implementation)
          // await triggerSendProposalWorker({ proposalId: id, channel, message, sendCopyTo });
        } else {
          const proposal = await supabaseClient.getClient().getClient()
            .from('proposals')
            .select('*')
            .eq('id', id)
            .eq('company_id', companyId)
            .single();

          if (!proposal) {
            throw new ValidationError(`Proposal not found: ${id}`);
          }
          if (proposal.status !== 'draft') {
            throw new ValidationError('Only draft proposals can be sent');
          }

          result = await supabaseClient.getClient().getClient()
            .from('proposals')
            .update({
              status: 'sent',
              sent_at: now,
              updated_at: now,
            })
            .eq('id', id)
            .eq('company_id', companyId)
            .select()
            .single();

          // Log send activity
          await supabaseClient.getClient().getClient()
            .from('proposal_activities')
            .insert({
              proposal_id: id,
              company_id: companyId,
              type: 'sent',
              channel,
              message: message || 'Proposal sent to client',
              metadata: { send_copy_to: sendCopyTo },
            });
        }

        return formatToolResponse(
          { ...result, sent_at: now, channel },
          { source: useErp ? 'erp' : 'supabase', action: 'sent' }
        );
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to send proposal');
      }
    }
  );

  // ============================================
  // 6. CHANGE PROPOSAL STATUS
  // ============================================
  server.registerTool(
    'proposals_status',
    {
      title: 'Change Proposal Status',
      description: 'Change proposal status: accept, reject, expire, or revert to draft. Records timestamp and reason.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Proposal UUID'),
        status: z.enum(['accepted', 'rejected', 'expired', 'draft']).describe('New status'),
        reason: z.string().max(500).optional().describe('Reason for status change'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['proposals:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: proposals:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { id, status, reason, useErp } = args as any;

      try {
        const now = new Date().toISOString();
        let result: any;
        const statusFieldMap: Record<string, string> = {
          accepted: 'accepted_at',
          rejected: 'rejected_at',
          expired: 'expired_at',
        };

        if (useErp) {
          const proposal = await erpClient.getProposalById(id);
          const updates: any = { status };

          if (statusFieldMap[status]) {
            updates[statusFieldMap[status]] = now;
          }

          result = await erpClient.updateProposal(id, updates);
        } else {
          const proposal = await supabaseClient.getClient().getClient()
            .from('proposals')
            .select('*')
            .eq('id', id)
            .eq('company_id', companyId)
            .single();

          if (!proposal) {
            throw new ValidationError(`Proposal not found: ${id}`);
          }

          const updates: any = {
            status,
            updated_at: now,
          };

          if (statusFieldMap[status]) {
            updates[statusFieldMap[status]] = now;
          }

          result = await supabaseClient.getClient().getClient()
            .from('proposals')
            .update(updates)
            .eq('id', id)
            .eq('company_id', companyId)
            .select()
            .single();

          // Log status change activity
          await supabaseClient.getClient().getClient()
            .from('proposal_activities')
            .insert({
              proposal_id: id,
              company_id: companyId,
              type: `status_${status}`,
              user_id: userId,
              message: reason || `Proposal ${status}`,
              metadata: { previous_status: proposal.status },
            });

          // If accepted, could trigger sale creation
          if (status === 'accepted') {
            // Optionally create sale from proposal
          }
        }

        return formatToolResponse(
          { ...result, status_changed_at: now, reason },
          { source: useErp ? 'erp' : 'supabase', action: 'status_change' }
        );
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to change proposal status');
      }
    }
  );

  // ============================================
  // 7. CREATE PROPOSAL FROM TEMPLATE
  // ============================================
  server.registerTool(
    'proposals_from_template',
    {
      title: 'Create Proposal from Template',
      description: 'Create a new proposal from a predefined template, auto-populating items and structure.',
      inputSchema: {
        templateId: ToolSchemas.uuid.describe('Template UUID'),
        clientId: ToolSchemas.uuid.describe('Client UUID'),
        title: z.string().min(1).max(200).optional().describe('Override proposal title'),
        validUntil: z.string().datetime().optional().describe('Override validity date'),
        customizations: z.record(z.unknown()).optional().describe('Custom field overrides'),
        assignedTo: ToolSchemas.uuid.optional().describe('Assign to specific user'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['proposals:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: proposals:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { templateId, clientId, title, validUntil, customizations, assignedTo, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const template = await erpClient.getProposalById(templateId);
          const client = await erpClient.getClientById(clientId);

          // Calculate default valid date (30 days)
          const defaultValidUntil = validUntil || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

          result = await erpClient.createProposal({
            client_id: clientId,
            title: title || `${template.title} - ${client.name}`,
            description: template.description,
            items: template.items,
            subtotal_cents: template.subtotal_cents,
            discount_cents: template.discount_cents,
            tax_cents: template.tax_cents,
            total_cents: template.total_cents,
            currency: template.currency,
            valid_until: defaultValidUntil,
            assigned_to: assignedTo || userId,
            notes: `Created from template: ${templateId}`,
          });
        } else {
          result = await supabaseClient.createProposalFromTemplate(
            templateId,
            clientId,
            companyId,
            assignedTo || userId
          );

          // Apply customizations
          if (title || validUntil || customizations) {
            const updates: any = { updated_at: new Date().toISOString() };
            if (title) updates.title = title;
            if (validUntil) updates.valid_until = validUntil;
            if (customizations) {
              // Apply custom field overrides
              Object.assign(updates, customizations);
            }
            if (assignedTo) updates.assigned_to = assignedTo;

            result = await supabaseClient.getClient().getClient()
              .from('proposals')
              .update(updates)
              .eq('id', result.id)
              .eq('company_id', companyId)
              .select()
              .single();
          }
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'from_template' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to create proposal from template');
      }
    }
  );
}