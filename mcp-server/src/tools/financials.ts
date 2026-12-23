/**
 * Financials Tools
 * 7 tools for financial management: invoices, payments, expenses, receivables, aging, summary, reports
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { erpClient } from '../clients/erp-client.js';
import { supabaseClient } from '../clients/supabase-client.js';
import { validateScopes, formatToolResponse, ToolSchemas } from '../server.js';
import { AuthenticationError, ValidationError, ErpError, SupabaseError } from '../utils/errors.js';

/**
 * Invoice item schema
 */
const InvoiceItemSchema = z.object({
  productId: ToolSchemas.uuid.optional().describe('Product/Service UUID'),
  name: z.string().min(1).max(200).describe('Item name'),
  description: z.string().max(2000).optional().describe('Item description'),
  quantity: z.number().int().positive().default(1).describe('Quantity'),
  unitPriceCents: z.number().int().min(0).describe('Unit price in cents'),
  discountCents: z.number().int().min(0).default(0).describe('Discount in cents'),
  taxRate: z.number().min(0).max(100).default(0).describe('Tax rate percentage'),
});

/**
 * Register all Financials tools
 */
export function registerFinancialsTools(server: McpServer): void {
  // ============================================
  // 1. LIST INVOICES
  // ============================================
  server.registerTool(
    'invoices_list',
    {
      title: 'List Invoices',
      description: 'List invoices with pagination, filtering by status, client, date range, and amount range.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        filters: z.object({
          status: z.enum(['draft', 'sent', 'viewed', 'paid', 'overdue', 'cancelled', 'refunded']).optional(),
          clientId: ToolSchemas.uuid.optional(),
          minAmount: z.number().int().min(0).optional(),
          maxAmount: z.number().int().min(0).optional(),
          dateFrom: z.string().datetime().optional(),
          dateTo: z.string().datetime().optional(),
          overdueOnly: z.boolean().default(false),
        }).optional(),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { page, pageSize, filters, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const params = {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            clientId: filters?.clientId,
            dateFrom: filters?.dateFrom,
            dateTo: filters?.dateTo,
          };
          result = await erpClient.getInvoices(params);
        } else {
          result = await supabaseClient.getInvoices(companyId, {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            clientId: filters?.clientId,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to list invoices');
      }
    }
  );

  // ============================================
  // 2. GET INVOICE BY ID
  // ============================================
  server.registerTool(
    'invoices_get',
    {
      title: 'Get Invoice by ID',
      description: 'Get a single invoice by ID with full details including items, payments, and client info.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Invoice UUID'),
        includeClient: z.boolean().default(true).describe('Include client details'),
        includePayments: z.boolean().default(true).describe('Include payment history'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, includeClient, includePayments, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.getInvoiceById(id);
          if (includeClient && result.client_id) {
            result.client = await erpClient.getClientById(result.client_id).catch(() => null);
          }
          if (includePayments) {
            result.payments = await erpClient.getInvoicePayments(id).catch(() => []);
          }
        } else {
          const { data, error } = await supabaseClient.getClient().getClient()
            .from('invoices')
            .select('*')
            .eq('id', id)
            .eq('company_id', companyId)
            .single();

          if (error) {
            if (error.code === 'PGRST116') throw new ValidationError(`Invoice not found: ${id}`);
            throw new SupabaseError(error.message);
          }
          result = data;

          if (includeClient && result.client_id) {
            result.client = await supabaseClient.getClientById(result.client_id, companyId);
          }
          if (includePayments) {
            const { data: payments } = await supabaseClient.getClient().getClient()
              .from('payments')
              .select('*')
              .eq('invoice_id', id)
              .eq('company_id', companyId)
              .order('paid_at', { ascending: false });
            result.payments = payments || [];
          }
        }

        if (!result) {
          throw new ValidationError(`Invoice not found: ${id}`);
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to get invoice');
      }
    }
  );

  // ============================================
  // 3. CREATE INVOICE
  // ============================================
  server.registerTool(
    'invoices_create',
    {
      title: 'Create Invoice',
      description: 'Create a new invoice from a sale or manually with items, due date, and payment terms.',
      inputSchema: {
        clientId: ToolSchemas.uuid.describe('Client UUID'),
        saleId: ToolSchemas.uuid.optional().describe('Originating sale ID'),
        title: z.string().min(1).max(200).describe('Invoice title'),
        description: z.string().max(2000).optional().describe('Invoice description'),
        items: z.array(InvoiceItemSchema).min(1).describe('Invoice items (at least one)'),
        dueDate: z.string().datetime().describe('Due date'),
        paymentTerms: z.enum(['immediate', 'net_7', 'net_15', 'net_30', 'net_60', 'net_90']).default('net_30'),
        currency: z.string().length(3).default('BRL').describe('Currency code (ISO 4217)'),
        notes: z.string().optional().describe('Notes for client'),
        internalNotes: z.string().optional().describe('Internal notes'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const {
        clientId,
        saleId,
        title,
        description,
        items,
        dueDate,
        paymentTerms,
        currency,
        notes,
        internalNotes,
        useErp,
      } = args as any;

      try {
        // Calculate totals
        const subtotalCents = items.reduce((sum: number, item: any) =>
          sum + item.unitPriceCents * item.quantity, 0);
        const totalDiscountCents = items.reduce((sum: number, item: any) =>
          sum + item.discountCents, 0);
        const taxableCents = subtotalCents - totalDiscountCents;
        const taxCents = items.reduce((sum: number, item: any) =>
          sum + Math.round((item.unitPriceCents * item.quantity - item.discountCents) * item.taxRate / 100), 0);
        const totalCents = taxableCents + taxCents;

        let result: any;

        if (useErp) {
          result = await erpClient.createInvoice({
            client_id: clientId,
            sale_id: saleId,
            title,
            description,
            items: items.map((item: any) => ({
              product_id: item.productId,
              name: item.name,
              description: item.description,
              quantity: item.quantity,
              unit_price_cents: item.unitPriceCents,
              discount_cents: item.discountCents,
              tax_rate: item.taxRate,
              tax_cents: Math.round((item.unitPriceCents * item.quantity - item.discountCents) * item.taxRate / 100),
              total_cents: item.unitPriceCents * item.quantity - item.discountCents + Math.round((item.unitPriceCents * item.quantity - item.discountCents) * item.taxRate / 100),
            })),
            subtotal_cents: subtotalCents,
            discount_cents: totalDiscountCents,
            tax_cents: taxCents,
            total_cents: totalCents,
            currency,
            due_date: dueDate,
            payment_terms: paymentTerms,
            notes,
            internal_notes: internalNotes,
            status: 'draft',
          });

          // If from sale, link it
          if (saleId) {
            await erpClient.updateSale(saleId, { invoice_id: result.id });
          }
        } else {
          result = await supabaseClient.getClient().getClient()
            .from('invoices')
            .insert({
              company_id: companyId,
              client_id: clientId,
              sale_id: saleId,
              title,
              description,
              items: items.map((item: any) => ({
                product_id: item.productId,
                name: item.name,
                description: item.description,
                quantity: item.quantity,
                unit_price_cents: item.unitPriceCents,
                discount_cents: item.discountCents,
                tax_rate: item.taxRate,
                tax_cents: Math.round((item.unitPriceCents * item.quantity - item.discountCents) * item.taxRate / 100),
                total_cents: item.unitPriceCents * item.quantity - item.discountCents + Math.round((item.unitPriceCents * item.quantity - item.discountCents) * item.taxRate / 100),
              })),
              subtotal_cents: subtotalCents,
              discount_cents: totalDiscountCents,
              tax_cents: taxCents,
              total_cents: totalCents,
              currency,
              due_date: dueDate,
              payment_terms: paymentTerms,
              notes,
              internal_notes: internalNotes,
              status: 'draft',
            })
            .select()
            .single();

          // If from sale, link it
          if (saleId) {
            await supabaseClient.getClient().getClient()
              .from('sales')
              .update({ invoice_id: result.id, updated_at: new Date().toISOString() })
              .eq('id', saleId)
              .eq('company_id', companyId);
          }
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'created' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to create invoice');
      }
    }
  );

  // ============================================
  // 4. LIST PAYMENTS
  // ============================================
  server.registerTool(
    'payments_list',
    {
      title: 'List Payments',
      description: 'List payments with pagination, filtering by status, method, client, invoice, and date range.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        filters: z.object({
          status: z.enum(['pending', 'completed', 'failed', 'refunded', 'cancelled']).optional(),
          method: z.enum(['pix', 'boleto', 'credit_card', 'debit_card', 'bank_transfer', 'cash', 'check', 'other']).optional(),
          clientId: ToolSchemas.uuid.optional(),
          invoiceId: ToolSchemas.uuid.optional(),
          minAmount: z.number().int().min(0).optional(),
          maxAmount: z.number().int().min(0).optional(),
          dateFrom: z.string().datetime().optional(),
          dateTo: z.string().datetime().optional(),
        }).optional(),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { page, pageSize, filters, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const params = {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            method: filters?.method,
            clientId: filters?.clientId,
            invoiceId: filters?.invoiceId,
            dateFrom: filters?.dateFrom,
            dateTo: filters?.dateTo,
          };
          result = await erpClient.getPayments(params);
        } else {
          result = await supabaseClient.getPayments(companyId, {
            page: page || 1,
            pageSize: pageSize || 20,
            status: filters?.status,
            clientId: filters?.clientId,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to list payments');
      }
    }
  );

  // ============================================
  // 5. RECORD PAYMENT
  // ============================================
  server.registerTool(
    'payments_record',
    {
      title: 'Record Payment',
      description: 'Record a payment against an invoice with method, amount, reference, and automatic status update.',
      inputSchema: {
        invoiceId: ToolSchemas.uuid.describe('Invoice UUID'),
        amountCents: z.number().int().positive().describe('Payment amount in cents'),
        method: z.enum(['pix', 'boleto', 'credit_card', 'debit_card', 'bank_transfer', 'cash', 'check', 'other']),
        reference: z.string().max(100).optional().describe('Transaction/reference ID'),
        paidAt: z.string().datetime().default(() => new Date().toISOString()).describe('Payment date/time'),
        feesCents: z.number().int().min(0).default(0).describe('Processing fees in cents'),
        notes: z.string().optional().describe('Payment notes'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { invoiceId, amountCents, method, reference, paidAt, feesCents, notes, useErp } = args as any;

      try {
        let result: any;
        let invoice: any;

        if (useErp) {
          invoice = await erpClient.getInvoiceById(invoiceId);
          const remainingBalance = (invoice.total_cents || 0) - (invoice.paid_cents || 0);

          if (amountCents > remainingBalance) {
            throw new ValidationError(`Payment amount (${amountCents}) exceeds remaining balance (${remainingBalance})`);
          }

          // Create payment
          result = await erpClient.createPayment({
            invoice_id: invoiceId,
            client_id: invoice.client_id,
            amount_cents: amountCents,
            method,
            reference,
            paid_at: paidAt,
            fees_cents: feesCents,
            status: 'completed',
            notes,
          });

          // Update invoice paid amount and status
          const newPaidCents = (invoice.paid_cents || 0) + amountCents;
          let newStatus = invoice.status;
          if (newPaidCents >= invoice.total_cents) {
            newStatus = 'paid';
          } else if (newStatus === 'draft' || newStatus === 'sent') {
            newStatus = 'partial';
          }

          await erpClient.updateInvoice(invoiceId, {
            paid_cents: newPaidCents,
            status: newStatus,
            paid_at: newStatus === 'paid' ? paidAt : invoice.paid_at,
          });
        } else {
          const { data: inv, error: invError } = await supabaseClient.getClient().getClient()
            .from('invoices')
            .select('*')
            .eq('id', invoiceId)
            .eq('company_id', companyId)
            .single();

          if (invError) {
            if (invError.code === 'PGRST116') throw new ValidationError(`Invoice not found: ${invoiceId}`);
            throw new SupabaseError(invError.message);
          }
          invoice = inv;

          const remainingBalance = (invoice.total_cents || 0) - (invoice.paid_cents || 0);

          if (amountCents > remainingBalance) {
            throw new ValidationError(`Payment amount (${amountCents}) exceeds remaining balance (${remainingBalance})`);
          }

          // Create payment
          result = await supabaseClient.getClient().getClient()
            .from('payments')
            .insert({
              company_id: companyId,
              invoice_id: invoiceId,
              client_id: invoice.client_id,
              amount_cents: amountCents,
              method,
              reference,
              paid_at: paidAt,
              fees_cents: feesCents,
              status: 'completed',
              notes,
            })
            .select()
            .single();

          // Update invoice paid amount and status
          const newPaidCents = (invoice.paid_cents || 0) + amountCents;
          let newStatus = invoice.status;
          if (newPaidCents >= invoice.total_cents) {
            newStatus = 'paid';
          } else if (newStatus === 'draft' || newStatus === 'sent') {
            newStatus = 'partial';
          }

          await supabaseClient.getClient().getClient()
            .from('invoices')
            .update({
              paid_cents: newPaidCents,
              status: newStatus,
              paid_at: newStatus === 'paid' ? paidAt : invoice.paid_at,
              updated_at: new Date().toISOString(),
            })
            .eq('id', invoiceId)
            .eq('company_id', companyId);
        }

        return formatToolResponse(
          { ...result, invoice_status: newStatus || 'paid', remaining_balance: 0 },
          { source: useErp ? 'erp' : 'supabase', action: 'payment_recorded' }
        );
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to record payment');
      }
    }
  );

  // ============================================
  // 6. LIST EXPENSES
  // ============================================
  server.registerTool(
    'expenses_list',
    {
      title: 'List Expenses',
      description: 'List expenses with pagination, filtering by category, status, date range, and amount range.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        filters: z.object({
          category: z.string().optional(),
          status: z.enum(['pending', 'approved', 'paid', 'rejected', 'cancelled']).optional(),
          minAmount: z.number().int().min(0).optional(),
          maxAmount: z.number().int().min(0).optional(),
          dateFrom: z.string().datetime().optional(),
          dateTo: z.string().datetime().optional(),
          vendor: z.string().optional(),
        }).optional(),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { page, pageSize, filters, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const params = {
            page: page || 1,
            pageSize: pageSize || 20,
            category: filters?.category,
            status: filters?.status,
            dateFrom: filters?.dateFrom,
            dateTo: filters?.dateTo,
          };
          result = await erpClient.getExpenses(params);
        } else {
          // Direct Supabase query for expenses
          let query = supabaseClient.getClient().getClient()
            .from('expenses')
            .select('*', { count: 'exact' })
            .eq('company_id', companyId);

          if (filters?.category) query = query.eq('category', filters.category);
          if (filters?.status) query = query.eq('status', filters.status);
          if (filters?.vendor) query = query.ilike('vendor', `%${filters.vendor}%`);
          if (filters?.dateFrom) query = query.gte('expense_date', filters.dateFrom);
          if (filters?.dateTo) query = query.lte('expense_date', filters.dateTo);
          if (filters?.minAmount) query = query.gte('amount_cents', filters.minAmount);
          if (filters?.maxAmount) query = query.lte('amount_cents', filters.maxAmount);

          query = query.order('expense_date', { ascending: false })
            .range((page || 1) * (pageSize || 20) - (pageSize || 20), (page || 1) * (pageSize || 20) - 1);

          const { data, error, count } = await query;
          if (error) throw new SupabaseError(error.message);

          result = { data, total: count || 0, page: page || 1, pageSize: pageSize || 20 };
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to list expenses');
      }
    }
  );

  // ============================================
  // 7. RECEIVABLES AGING
  // ============================================
  server.registerTool(
    'receivables_aging',
    {
      title: 'Receivables Aging Report',
      description: 'Get aging report for outstanding receivables grouped by aging buckets (current, 1-30, 31-60, 61-90, 90+ days).',
      inputSchema: {
        asOfDate: z.string().datetime().optional().describe('Aging as of date (default: today)'),
        clientId: ToolSchemas.uuid.optional().describe('Filter by specific client'),
        includePaid: z.boolean().default(false).describe('Include fully paid invoices'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { asOfDate, clientId, includePaid, useErp } = args as any;
      const agingDate = asOfDate ? new Date(asOfDate) : new Date();

      try {
        let result: any;

        if (useErp) {
          const invoices = await erpClient.getInvoices({ pageSize: 5000, status: includePaid ? undefined : 'paid' });

          // Filter out paid if not included
          let filtered = invoices.data;
          if (!includePaid) {
            filtered = filtered.filter((i: any) => i.status !== 'paid' && i.status !== 'cancelled');
          }
          if (clientId) {
            filtered = filtered.filter((i: any) => i.client_id === clientId);
          }

          // Calculate aging
          const buckets = {
            current: { label: 'Current (not due)', days: 0, invoices: [] as any[], total_cents: 0 },
            '1-30': { label: '1-30 days', days: 30, invoices: [] as any[], total_cents: 0 },
            '31-60': { label: '31-60 days', days: 60, invoices: [] as any[], total_cents: 0 },
            '61-90': { label: '61-90 days', days: 90, invoices: [] as any[], total_cents: 0 },
            '90+': { label: '90+ days', days: 999, invoices: [] as any[], total_cents: 0 },
          };

          for (const invoice of filtered) {
            const dueDate = new Date(invoice.due_date);
            const diffTime = agingDate.getTime() - dueDate.getTime();
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            const balance = (invoice.total_cents || 0) - (invoice.paid_cents || 0);
            if (balance <= 0) continue;

            let bucketKey: keyof typeof buckets = 'current';
            if (diffDays > 90) bucketKey = '90+';
            else if (diffDays > 60) bucketKey = '61-90';
            else if (diffDays > 30) bucketKey = '31-60';
            else if (diffDays > 0) bucketKey = '1-30';

            buckets[bucketKey].invoices.push({
              id: invoice.id,
              number: invoice.number,
              client: invoice.client,
              due_date: invoice.due_date,
              total_cents: invoice.total_cents,
              paid_cents: invoice.paid_cents,
              balance_cents: balance,
              days_overdue: Math.max(0, diffDays),
            });
            buckets[bucketKey].total_cents += balance;
          }

          const summary = {
            total_outstanding_cents: Object.values(buckets).reduce((sum: number, b: any) => sum + b.total_cents, 0),
            total_invoices: Object.values(buckets).reduce((sum: number, b: any) => sum + b.invoices.length, 0),
            overdue_cents: ['1-30', '31-60', '61-90', '90+'].reduce((sum: number, k) => sum + buckets[k].total_cents, 0),
            overdue_count: ['1-30', '31-60', '61-90', '90+'].reduce((sum: number, k) => sum + buckets[k].invoices.length, 0),
          };

          result = { aging_date: agingDate.toISOString(), buckets, summary };
        } else {
          const { data, error } = await supabaseClient.getClient().getClient().rpc('get_receivables_aging', {
            p_company_id: companyId,
            p_aging_date: agingDate.toISOString(),
            p_client_id: clientId,
            p_include_paid: includePaid,
          });
          if (error) throw new SupabaseError(error.message);
          result = data;
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to generate receivables aging');
      }
    }
  );

  // ============================================
  // 8. FINANCIAL SUMMARY
  // ============================================
  server.registerTool(
    'financials_summary',
    {
      title: 'Financial Summary',
      description: 'Get comprehensive financial summary: revenue, expenses, profit, cash flow, outstanding receivables, and payables.',
      inputSchema: {
        dateFrom: z.string().datetime().optional().describe('Start date'),
        dateTo: z.string().datetime().optional().describe('End date'),
        includeProjections: z.boolean().default(false).describe('Include cash flow projections'),
        comparePrevious: z.boolean().default(true).describe('Compare with previous period'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { dateFrom, dateTo, includeProjections, comparePrevious, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const now = new Date();
          const periodEnd = dateTo ? new Date(dateTo) : now;
          const periodStart = dateFrom ? new Date(dateFrom) : new Date(periodEnd.getFullYear(), periodEnd.getMonth(), 1);

          // Get invoices (revenue)
          const invoices = await erpClient.getInvoices({ pageSize: 5000 });
          const periodInvoices = invoices.data.filter((i: any) => {
            const created = new Date(i.created_at);
            return created >= periodStart && created <= periodEnd;
          });

          const revenueCents = periodInvoices
            .filter((i: any) => i.status === 'paid')
            .reduce((sum: number, i: any) => sum + (i.total_cents || 0), 0);

          // Get expenses
          const expenses = await erpClient.getExpenses({ pageSize: 5000 });
          const periodExpenses = expenses.data.filter((e: any) => {
            const date = new Date(e.expense_date);
            return date >= periodStart && date <= periodEnd && e.status === 'paid';
          });

          const expensesCents = periodExpenses.reduce((sum: number, e: any) => sum + (e.amount_cents || 0), 0);

          // Outstanding receivables
          const outstanding = invoices.data
            .filter((i: any) => i.status !== 'paid' && i.status !== 'cancelled')
            .reduce((sum: number, i: any) => sum + ((i.total_cents || 0) - (i.paid_cents || 0)), 0);

          // Outstanding payables
          const payables = expenses.data
            .filter((e: any) => e.status !== 'paid' && e.status !== 'cancelled')
            .reduce((sum: number, e: any) => sum + (e.amount_cents || 0), 0);

          const profitCents = revenueCents - expensesCents;
          const margin = revenueCents > 0 ? (profitCents / revenueCents) * 100 : 0;

          result = {
            period: { from: periodStart.toISOString(), to: periodEnd.toISOString() },
            revenue: { total_cents: revenueCents, invoice_count: periodInvoices.length },
            expenses: { total_cents: expensesCents, expense_count: periodExpenses.length },
            profit: { total_cents: profitCents, margin_percent: Math.round(margin * 100) / 100 },
            cash_flow: { net_cents: profitCents, period_start: periodStart.toISOString(), period_end: periodEnd.toISOString() },
            outstanding_receivables_cents: outstanding,
            outstanding_payables_cents: payables,
            net_cash_position_cents: outstanding - payables,
          };

          if (comparePrevious) {
            const prevDuration = periodEnd.getTime() - periodStart.getTime();
            const prevEnd = new Date(periodStart.getTime() - 1);
            const prevStart = new Date(prevEnd.getTime() - prevDuration);

            const prevInvoices = invoices.data.filter((i: any) => {
              const created = new Date(i.created_at);
              return created >= prevStart && created <= prevEnd;
            });
            const prevRevenue = prevInvoices
              .filter((i: any) => i.status === 'paid')
              .reduce((sum: number, i: any) => sum + (i.total_cents || 0), 0);

            const prevExpenses = expenses.data.filter((e: any) => {
              const date = new Date(e.expense_date);
              return date >= prevStart && date <= prevEnd && e.status === 'paid';
            });
            const prevExpensesTotal = prevExpenses.reduce((sum: number, e: any) => sum + (e.amount_cents || 0), 0);

            result.comparison = {
              previous_period: { from: prevStart.toISOString(), to: prevEnd.toISOString() },
              revenue_change_pct: prevRevenue > 0 ? Math.round(((revenueCents - prevRevenue) / prevRevenue) * 10000) / 100 : 0,
              expenses_change_pct: prevExpensesTotal > 0 ? Math.round(((expensesCents - prevExpensesTotal) / prevExpensesTotal) * 10000) / 100 : 0,
              profit_change_pct: prevExpensesTotal > 0 ? Math.round(((profitCents - (prevRevenue - prevExpensesTotal)) / (prevRevenue - prevExpensesTotal)) * 10000) / 100 : 0,
            };
          }
        } else {
          const { data, error } = await supabaseClient.getClient().getClient().rpc('get_financial_summary', {
            p_company_id: companyId,
            p_date_from: dateFrom,
            p_date_to: dateTo,
            p_include_projections: includeProjections,
            p_compare_previous: comparePrevious,
          });
          if (error) throw new SupabaseError(error.message);
          result = data;
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get financial summary');
      }
    }
  );

  // ============================================
  // 9. FINANCIAL REPORTS
  // ============================================
  server.registerTool(
    'financials_reports',
    {
      title: 'Financial Reports',
      description: 'Generate standard financial reports: P&L, Cash Flow, Revenue by Client/Product, Expense by Category.',
      inputSchema: {
        reportType: z.enum(['profit_loss', 'cash_flow', 'revenue_by_client', 'revenue_by_product', 'expenses_by_category', 'tax_summary']).describe('Report type'),
        dateFrom: z.string().datetime().optional().describe('Start date'),
        dateTo: z.string().datetime().optional().describe('End date'),
        groupBy: z.enum(['month', 'quarter', 'year']).default('month').describe('Grouping period'),
        format: z.enum(['json', 'summary']).default('summary').describe('Output format'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['financials:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: financials:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      const { reportType, dateFrom, dateTo, groupBy, format, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const now = new Date();
          const periodEnd = dateTo ? new Date(dateTo) : now;
          const periodStart = dateFrom ? new Date(dateFrom) : new Date(periodEnd.getFullYear(), periodEnd.getMonth() - 11, 1);

          const invoices = await erpClient.getInvoices({ pageSize: 5000 });
          const expenses = await erpClient.getExpenses({ pageSize: 5000 });

          // Filter by period
          const periodInvoices = invoices.data.filter((i: any) => {
            const created = new Date(i.created_at);
            return created >= periodStart && created <= periodEnd;
          });
          const periodExpenses = expenses.data.filter((e: any) => {
            const date = new Date(e.expense_date);
            return date >= periodStart && date <= periodEnd;
          });

          switch (reportType) {
            case 'profit_loss': {
              // Group by period
              const periods = new Map<string, { revenue: number; expenses: number }>();
              for (const inv of periodInvoices.filter(i => i.status === 'paid')) {
                const key = new Date(inv.created_at).toISOString().slice(0, 7);
                if (!periods.has(key)) periods.set(key, { revenue: 0, expenses: 0 });
                periods.get(key)!.revenue += inv.total_cents || 0;
              }
              for (const exp of periodExpenses.filter(e => e.status === 'paid')) {
                const key = new Date(exp.expense_date).toISOString().slice(0, 7);
                if (!periods.has(key)) periods.set(key, { revenue: 0, expenses: 0 });
                periods.get(key)!.expenses += exp.amount_cents || 0;
              }

              const rows = Array.from(periods.entries()).map(([period, data]) => ({
                period,
                revenue_cents: data.revenue,
                expenses_cents: data.expenses,
                profit_cents: data.revenue - data.expenses,
                margin_pct: data.revenue > 0 ? Math.round((data.revenue - data.expenses) / data.revenue * 10000) / 100 : 0,
              }));

              result = { report_type: 'profit_loss', period: { from: periodStart.toISOString(), to: periodEnd.toISOString() }, rows, totals: rows.reduce((a: any, r: any) => ({
                revenue_cents: a.revenue_cents + r.revenue_cents,
                expenses_cents: a.expenses_cents + r.expenses_cents,
                profit_cents: a.profit_cents + r.profit_cents,
              }), { revenue_cents: 0, expenses_cents: 0, profit_cents: 0 }) };
              break;
            }

            case 'cash_flow': {
              // Cash inflows (payments received)
              const payments = await erpClient.getPayments({ pageSize: 5000 });
              const periodPayments = payments.data.filter((p: any) => {
                const paid = new Date(p.paid_at);
                return paid >= periodStart && paid <= periodEnd && p.status === 'completed';
              });

              // Cash outflows (expenses paid)
              const paidExpenses = periodExpenses.filter(e => e.status === 'paid');

              const inflowsByPeriod = new Map<string, number>();
              const outflowsByPeriod = new Map<string, number>();

              for (const pay of periodPayments) {
                const key = new Date(pay.paid_at).toISOString().slice(0, 7);
                inflowsByPeriod.set(key, (inflowsByPeriod.get(key) || 0) + (pay.amount_cents || 0));
              }
              for (const exp of paidExpenses) {
                const key = new Date(exp.expense_date).toISOString().slice(0, 7);
                outflowsByPeriod.set(key, (outflowsByPeriod.get(key) || 0) + (exp.amount_cents || 0));
              }

              const allPeriods = new Set([...inflowsByPeriod.keys(), ...outflowsByPeriod.keys()]);
              const rows = Array.from(allPeriods).sort().map(period => ({
                period,
                inflows_cents: inflowsByPeriod.get(period) || 0,
                outflows_cents: outflowsByPeriod.get(period) || 0,
                net_cents: (inflowsByPeriod.get(period) || 0) - (outflowsByPeriod.get(period) || 0),
              }));

              result = { report_type: 'cash_flow', period: { from: periodStart.toISOString(), to: periodEnd.toISOString() }, rows };
              break;
            }

            case 'revenue_by_client': {
              const clientMap = new Map<string, { name: string; revenue: number; invoices: number }>();
              for (const inv of periodInvoices.filter(i => i.status === 'paid')) {
                const clientId = inv.client_id;
                const clientName = inv.client?.name || 'Unknown';
                if (!clientMap.has(clientId)) clientMap.set(clientId, { name: clientName, revenue: 0, invoices: 0 });
                clientMap.get(clientId)!.revenue += inv.total_cents || 0;
                clientMap.get(clientId)!.invoices++;
              }

              result = {
                report_type: 'revenue_by_client',
                period: { from: periodStart.toISOString(), to: periodEnd.toISOString() },
                rows: Array.from(clientMap.entries())
                  .map(([client_id, data]) => ({ client_id, ...data }))
                  .sort((a: any, b: any) => b.revenue - a.revenue),
              };
              break;
            }

            case 'revenue_by_product': {
              const productMap = new Map<string, { name: string; revenue: number; quantity: number }>();
              for (const inv of periodInvoices.filter(i => i.status === 'paid')) {
                for (const item of inv.items || []) {
                  const productId = item.product_id || 'custom';
                  const productName = item.name;
                  if (!productMap.has(productId)) productMap.set(productId, { name: productName, revenue: 0, quantity: 0 });
                  productMap.get(productId)!.revenue += item.total_cents || 0;
                  productMap.get(productId)!.quantity += item.quantity || 1;
                }
              }

              result = {
                report_type: 'revenue_by_product',
                period: { from: periodStart.toISOString(), to: periodEnd.toISOString() },
                rows: Array.from(productMap.entries())
                  .map(([product_id, data]) => ({ product_id, ...data }))
                  .sort((a: any, b: any) => b.revenue - a.revenue),
              };
              break;
            }

            case 'expenses_by_category': {
              const categoryMap = new Map<string, { amount: number; count: number }>();
              for (const exp of periodExpenses.filter(e => e.status === 'paid')) {
                const category = exp.category || 'Uncategorized';
                if (!categoryMap.has(category)) categoryMap.set(category, { amount: 0, count: 0 });
                categoryMap.get(category)!.amount += exp.amount_cents || 0;
                categoryMap.get(category)!.count++;
              }

              result = {
                report_type: 'expenses_by_category',
                period: { from: periodStart.toISOString(), to: periodEnd.toISOString() },
                rows: Array.from(categoryMap.entries())
                  .map(([category, data]) => ({ category, ...data }))
                  .sort((a: any, b: any) => b.amount - a.amount),
              };
              break;
            }

            case 'tax_summary': {
              let totalTaxCents = 0;
              const taxByRate = new Map<number, number>();
              for (const inv of periodInvoices.filter(i => i.status === 'paid')) {
                for (const item of inv.items || []) {
                  const taxRate = item.tax_rate || 0;
                  const taxCents = item.tax_cents || 0;
                  totalTaxCents += taxCents;
                  taxByRate.set(taxRate, (taxByRate.get(taxRate) || 0) + taxCents);
                }
              }

              result = {
                report_type: 'tax_summary',
                period: { from: periodStart.toISOString(), to: periodEnd.toISOString() },
                total_tax_cents: totalTaxCents,
                by_rate: Array.from(taxByRate.entries()).map(([rate, amount]) => ({ rate, amount_cents: amount })),
              };
              break;
            }

            default:
              throw new ValidationError(`Unknown report type: ${reportType}`);
          }
        } else {
          const { data, error } = await supabaseClient.getClient().getClient().rpc('get_financial_report', {
            p_company_id: companyId,
            p_report_type: reportType,
            p_date_from: dateFrom,
            p_date_to: dateTo,
            p_group_by: groupBy,
          });
          if (error) throw new SupabaseError(error.message);
          result = data;
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to generate financial report');
      }
    }
  );
}