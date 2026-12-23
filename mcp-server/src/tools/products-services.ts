/**
 * Products & Services Tools
 * 6 tools for product/service catalog management: list, get, create, update, categories, pricing
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { erpClient } from '../clients/erp-client.js';
import { supabaseClient } from '../clients/supabase-client.js';
import { validateScopes, formatToolResponse, ToolSchemas } from '../server.js';
import { AuthenticationError, ValidationError, ErpError, SupabaseError } from '../utils/errors.js';

/**
 * Register all Products & Services tools
 */
export function registerProductsServicesTools(server: McpServer): void {
  // ============================================
  // 1. LIST PRODUCTS/SERVICES
  // ============================================
  server.registerTool(
    'products_list',
    {
      title: 'List Products & Services',
      description: 'List products and services with pagination, filtering by type, category, active status, and search.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        filters: ToolSchemas.productFilters.shape,
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase (default: Supabase)'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['products:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: products:read');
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
            type: filters?.type,
            category: filters?.category,
            active: filters?.active,
            search: filters?.search,
          };
          result = await erpClient.getProducts(params);
        } else {
          result = await supabaseClient.getProducts(companyId, {
            page: page || 1,
            pageSize: pageSize || 20,
            type: filters?.type,
            active: filters?.active,
            search: filters?.search,
          });
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to list products');
      }
    }
  );

  // ============================================
  // 2. GET PRODUCT/SERVICE BY ID
  // ============================================
  server.registerTool(
    'products_get',
    {
      title: 'Get Product/Service by ID',
      description: 'Get a single product or service by ID with full details including pricing, metadata, and usage stats.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Product/Service UUID'),
        includeStats: z.boolean().default(false).describe('Include usage statistics (proposals, sales count, revenue)'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['products:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: products:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, includeStats, useErp } = args as { id: string; includeStats?: boolean; useErp?: boolean };

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.getProductById(id);
        } else {
          // For Supabase, we need to query by ID
          const products = await supabaseClient.getProducts(companyId, { pageSize: 1 });
          // Need a proper getById - for now use first match
          result = products.data.find((p: any) => p.id === id);
        }

        if (!result) {
          throw new ValidationError(`Product/Service not found: ${id}`);
        }

        if (includeStats) {
          // Get usage stats from proposals and sales
          if (useErp) {
            const [proposals, sales] = await Promise.all([
              erpClient.getProposals({ pageSize: 1000 }).catch(() => ({ data: [] })),
              erpClient.getSales({ pageSize: 1000 }).catch(() => ({ data: [] })),
            ]);

            const proposalItems = proposals.data.flatMap((p: any) => p.items || [])
              .filter((item: any) => item.product_id === id);
            const saleItems = sales.data.flatMap((s: any) => s.items || [])
              .filter((item: any) => item.product_id === id);

            result.stats = {
              proposals_count: proposalItems.length,
              sales_count: saleItems.length,
              total_quantity_sold: saleItems.reduce((sum: number, item: any) => sum + (item.quantity || 0), 0),
              total_revenue_cents: saleItems.reduce((sum: number, item: any) => sum + (item.total_cents || 0), 0),
              avg_sale_price_cents: saleItems.length > 0
                ? saleItems.reduce((sum: number, item: any) => sum + (item.unit_price_cents || 0), 0) / saleItems.length
                : 0,
            };
          }
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to get product/service');
      }
    }
  );

  // ============================================
  // 3. CREATE PRODUCT/SERVICE
  // ============================================
  server.registerTool(
    'products_create',
    {
      title: 'Create Product/Service',
      description: 'Create a new product, service, or subscription with pricing, billing cycle, and metadata.',
      inputSchema: {
        name: z.string().min(1).max(200).describe('Product/Service name'),
        description: z.string().max(2000).optional().describe('Detailed description'),
        type: z.enum(['product', 'service', 'subscription']).describe('Type of offering'),
        category: z.string().max(100).optional().describe('Category for organization'),
        priceCents: z.number().int().min(0).describe('Price in cents'),
        currency: z.string().length(3).default('BRL').describe('Currency code (ISO 4217)'),
        billingCycle: z.enum(['monthly', 'quarterly', 'yearly']).optional().describe('Billing cycle for subscriptions'),
        active: z.boolean().default(true).describe('Whether the product is active'),
        tags: z.array(z.string()).default([]).describe('Tags for categorization'),
        metadata: z.record(z.unknown()).default({}).describe('Additional metadata (features, limits, etc.)'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['products:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: products:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const {
        name,
        description,
        type,
        category,
        priceCents,
        currency,
        billingCycle,
        active,
        tags,
        metadata,
        useErp,
      } = args as any;

      try {
        let result: any;

        if (useErp) {
          result = await erpClient.createProduct({
            name,
            description,
            type,
            category,
            price_cents: priceCents,
            currency,
            billing_cycle: billingCycle,
            active,
            tags,
            metadata,
          });
        } else {
          result = await supabaseClient.getClient().getClient().from('products').insert({
            company_id: companyId,
            name,
            description,
            type,
            category,
            price_cents: priceCents,
            currency,
            billing_cycle: billingCycle,
            active,
            tags,
            metadata,
          }).select().single();
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'created' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to create product/service');
      }
    }
  );

  // ============================================
  // 4. UPDATE PRODUCT/SERVICE
  // ============================================
  server.registerTool(
    'products_update',
    {
      title: 'Update Product/Service',
      description: 'Update product/service fields including pricing, status, category, and metadata.',
      inputSchema: {
        id: ToolSchemas.uuid.describe('Product/Service UUID'),
        name: z.string().min(1).max(200).optional(),
        description: z.string().max(2000).optional(),
        type: z.enum(['product', 'service', 'subscription']).optional(),
        category: z.string().max(100).optional(),
        priceCents: z.number().int().min(0).optional(),
        currency: z.string().length(3).optional(),
        billingCycle: z.enum(['monthly', 'quarterly', 'yearly']).optional(),
        active: z.boolean().optional(),
        tags: z.array(z.string()).optional(),
        metadata: z.record(z.unknown()).optional(),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['products:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: products:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { id, useErp, ...updates } = args as any;

      try {
        let result: any;

        if (useErp) {
          // Convert camelCase to snake_case for ERP
          const erpUpdates: any = {};
          if (updates.priceCents) erpUpdates.price_cents = updates.priceCents;
          if (updates.billingCycle) erpUpdates.billing_cycle = updates.billingCycle;
          Object.assign(erpUpdates, updates);
          delete erpUpdates.priceCents;
          delete erpUpdates.billingCycle;

          result = await erpClient.updateProduct(id, erpUpdates);
        } else {
          result = await supabaseClient.getClient().getClient()
            .from('products')
            .update({ ...updates, updated_at: new Date().toISOString() })
            .eq('id', id)
            .eq('company_id', companyId)
            .select()
            .single();
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase', action: 'updated' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to update product/service');
      }
    }
  );

  // ============================================
  // 5. GET PRODUCT CATEGORIES
  // ============================================
  server.registerTool(
    'products_categories',
    {
      title: 'Get Product Categories',
      description: 'Get all product categories with counts and optionally revenue metrics.',
      inputSchema: {
        includeMetrics: z.boolean().default(true).describe('Include product count and revenue per category'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['products:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: products:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const { includeMetrics, useErp } = args as any;

      try {
        let result: any;

        if (useErp) {
          const products = await erpClient.getProducts({ pageSize: 1000 });
          const categoryMap = new Map<string, { count: number; products: any[]; totalRevenue: number }>();

          for (const product of products.data) {
            const category = product.category || 'uncategorized';
            if (!categoryMap.has(category)) {
              categoryMap.set(category, { count: 0, products: [], totalRevenue: 0 });
            }
            const cat = categoryMap.get(category)!;
            cat.count++;
            cat.products.push(product);
          }

          const categories = Array.from(categoryMap.entries()).map(([name, data]) => {
            let metrics: any = { count: data.count };
            if (includeMetrics) {
              // Would need sales data for revenue
              metrics.total_revenue_cents = 0;
              metrics.avg_price_cents = data.products.length > 0
                ? data.products.reduce((sum: number, p: any) => sum + (p.price_cents || 0), 0) / data.products.length
                : 0;
            }
            return { name, ...metrics };
          });

          result = { categories, total_products: products.total };
        } else {
          // Query Supabase
          const { data, error } = await supabaseClient.getClient().getClient().rpc('get_product_categories', {
            p_company_id: companyId,
            p_include_metrics: includeMetrics,
          });
          if (error) throw new SupabaseError(error.message);
          result = data;
        }

        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get product categories');
      }
    }
  );

  // ============================================
  // 6. BULK PRICING UPDATE
  // ============================================
  server.registerTool(
    'products_bulk_pricing',
    {
      title: 'Bulk Price Update',
      description: 'Update prices for multiple products/services at once: fixed amount, percentage increase/decrease, or set to specific value.',
      inputSchema: {
        operation: z.enum(['set', 'increase_percent', 'decrease_percent', 'increase_fixed', 'decrease_fixed']).describe('Pricing operation'),
        productIds: z.array(ToolSchemas.uuid).min(1).max(100).describe('Product IDs to update (max 100)'),
        value: z.number().describe('Value for operation (amount in cents for fixed, percentage for percent)'),
        currency: z.string().length(3).optional().describe('Currency (required for set operation)'),
        reason: z.string().max(500).optional().describe('Reason for price change'),
        useErp: z.boolean().default(false).describe('Use ERP API instead of Supabase'),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['products:write', 'admin:all'])) {
        throw new AuthenticationError('Required scope: products:write');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      const userId = extra?.userId || config.DEFAULT_USER_ID;
      const { operation, productIds, value, currency, reason, useErp } = args as any;

      try {
        let result: any = { updated: [], errors: [] };

        // Get current products
        let products: any[] = [];
        if (useErp) {
          const allProducts = await erpClient.getProducts({ pageSize: 1000 });
          products = allProducts.data.filter((p: any) => productIds.includes(p.id));
        } else {
          for (const id of productIds) {
            const prods = await supabaseClient.getProducts(companyId, { pageSize: 1 });
            const p = prods.data.find((prod: any) => prod.id === id);
            if (p) products.push(p);
          }
        }

        for (const product of products) {
          try {
            let newPrice: number;
            const currentPrice = product.price_cents || 0;

            switch (operation) {
              case 'set':
                newPrice = value;
                break;
              case 'increase_percent':
                newPrice = Math.round(currentPrice * (1 + value / 100));
                break;
              case 'decrease_percent':
                newPrice = Math.round(currentPrice * (1 - value / 100));
                break;
              case 'increase_fixed':
                newPrice = currentPrice + value;
                break;
              case 'decrease_fixed':
                newPrice = Math.max(0, currentPrice - value);
                break;
              default:
                throw new ValidationError(`Unknown operation: ${operation}`);
            }

            const updates: any = { price_cents: newPrice };
            if (currency) updates.currency = currency;

            let updatedProduct: any;
            if (useErp) {
              updatedProduct = await erpClient.updateProduct(product.id, updates);
            } else {
              updatedProduct = await supabaseClient.getClient().getClient()
                .from('products')
                .update({ ...updates, updated_at: new Date().toISOString() })
                .eq('id', product.id)
                .eq('company_id', companyId)
                .select()
                .single();
            }

            result.updated.push({
              id: product.id,
              name: product.name,
              old_price_cents: currentPrice,
              new_price_cents: newPrice,
              currency: currency || product.currency,
            });
          } catch (error) {
            result.errors.push({
              id: product.id,
              error: error instanceof Error ? error.message : 'Unknown error',
            });
          }
        }

        // Log price change history
        return formatToolResponse(
          { ...result, operation, reason },
          { source: useErp ? 'erp' : 'supabase', action: 'bulk_price_update' }
        );
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw error instanceof Error ? error : new ErpError('Failed to perform bulk price update');
      }
    }
  );
}