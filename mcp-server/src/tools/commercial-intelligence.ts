/**
 * Commercial Intelligence Tools
 * 5 tools for commercial metrics analysis: dashboard, funnel, cohort, forecast, alerts
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { validateScopes, formatToolResponse, ToolSchemas } from '../server.js';
import { AuthenticationError, ValidationError, ErpError } from '../utils/errors.js';

/**
 * Register all Commercial Intelligence tools
 */
export function registerCommercialIntelligenceTools(server: McpServer): void {
  // ============================================
  // 1. DASHBOARD
  // ============================================
  server.registerTool(
    'commercial_dashboard',
    {
      title: 'Commercial Intelligence Dashboard',
      description: 'Get a high-level overview of key commercial metrics including revenue, pipeline, and conversion rates.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        dateRange: z.object({
          from: z.string().datetime().optional(),
          to: z.string().datetime().optional(),
        }),
        useErp: z.boolean().default(false),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['commercial:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: commercial:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      try {
        let result: any;
        if (useErp) {
          result = await erpClient.getDashboardMetrics({
            company_id: companyId,
            date_from: args.dateRange?.from,
            date_to: args.dateRange?.to,
          });
        } else {
          result = await supabaseClient.getDashboardMetrics(companyId, {
            date_from: args.dateRange?.from,
            date_to: args.dateRange?.to,
          });
        }
        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get dashboard metrics');
      }
    }
  );

  // ============================================
  // 2. FUNNEL
  // ============================================
  server.registerTool(
    'commercial_funnel',
    {
      title: 'Sales Funnel Analysis',
      description: 'Analyze the sales funnel conversion rates across stages.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        dateRange: z.object({
          from: z.string().datetime().optional(),
          to: z.string().datetime().optional(),
        }),
        stage: z.enum(['prospecting', 'qualification', 'proposal', 'negotiation', 'closed_won', 'closed_lost']).optional(),
        useErp: z.boolean().default(false),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['commercial:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: commercial:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      try {
        let result: any;
        if (useErp) {
          result = await erpClient.getFunnelMetrics({
            company_id: companyId,
            date_from: args.dateRange?.from,
            date_to: args.dateRange?.to,
            stage: args.stage,
          });
        } else {
          result = await supabaseClient.getFunnelMetrics(companyId, {
            date_from: args.dateRange?.from,
            date_to: args.dateRange?.to,
            stage: args.stage,
          });
        }
        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get funnel metrics');
      }
    }
  );

  // ============================================
  // 3. COHORT
  // ============================================
  server.registerTool(
    'commercial_cohort',
    {
      title: 'Customer Cohort Analysis',
      description: 'Analyze customer cohorts based on acquisition date or behavior patterns.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        cohortDefinition: z.object({
          cohortType: z.enum(['signup_date', 'first_purchase', 'activity']).describe('Type of cohort definition'),
          startDate: z.string().datetime().optional(),
          endDate: z.string().datetime().optional(),
        }).optional(),
        dateRange: z.object({
          from: z.string().datetime().optional(),
          to: z.string().datetime().optional(),
        }),
        useErp: z.boolean().default(false),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['commercial:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: commercial:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      try {
        let result: any;
        if (useErp) {
          result = await erpClient.getCohortAnalysis({
            company_id: companyId,
            cohort_type: args.cohortDefinition?.cohortType,
            start_date: args.cohortDefinition?.startDate,
            end_date: args.cohortDefinition?.endDate,
            date_from: args.dateRange?.from,
            date_to: args.dateRange?.to,
          });
        } else {
          result = await supabaseClient.getCohortAnalysis(companyId, {
            cohort_type: args.cohortDefinition?.cohortType,
            start_date: args.cohortDefinition?.startDate,
            end_date: args.cohortDefinition?.endDate,
            date_from: args.dateRange?.from,
            date_to: args.dateRange?.to,
          });
        }
        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get cohort analysis');
      }
    }
  );

  // ============================================
  // 4. FORECAST
  // ============================================
  server.registerTool(
    'commercial_forecast',
    {
      title: 'Revenue Forecast',
      description: 'Predict future revenue based on historical trends and pipeline data.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        forecastPeriod: z.object({
          start: z.string().datetime().optional(),
          end: z.string().datetime().optional(),
          periodDays: z.number().int().positive().optional().describe('Forecast period in days'),
        }),
        useErp: z.boolean().default(false),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['commercial:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: commercial:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      try {
        let result: any;
        if (useErp) {
          result = await erpClient.getRevenueForecast({
            company_id: companyId,
            forecast_start: args.forecastPeriod?.start,
            forecast_end: args.forecastPeriod?.end,
            period_days: args.forecastPeriod?.periodDays,
          });
        } else {
          result = await supabaseClient.getRevenueForecast(companyId, {
            forecast_start: args.forecastPeriod?.start,
            forecast_end: args.forecastPeriod?.end,
            period_days: args.forecastPeriod?.periodDays,
          });
        }
        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get revenue forecast');
      }
    }
  );

  // ============================================
  // 5. ALERTS
  // ============================================
  server.registerTool(
    'commercial_alerts',
    {
      title: 'Commercial Alerts',
      description: 'Get alerts for key commercial metrics when thresholds are crossed.',
      inputSchema: {
        pagination: ToolSchemas.pagination.shape,
        alertCriteria: z.object({
          metric: z.enum(['revenue', 'pipeline', 'conversion_rate', 'churn_rate']).describe('Metric to monitor'),
          threshold: ToolSchemas.amountCents.describe('Threshold value (e.g., $1000 = 100000 cents)'),
          dateRange: z.object({
            from: z.string().datetime().optional(),
            to: z.string().datetime().optional(),
          }),
        }),
        useErp: z.boolean().default(false),
      },
    },
    async (args, extra) => {
      if (!validateScopes(extra?.scopes, ['commercial:read', 'admin:all'])) {
        throw new AuthenticationError('Required scope: commercial:read');
      }

      const companyId = extra?.companyId || config.DEFAULT_COMPANY_ID;
      if (!companyId) {
        throw new ValidationError('Company ID is required');
      }

      try {
        let result: any;
        if (useErp) {
          result = await erpClient.getAlerts({
            company_id: companyId,
            metric: args.alertCriteria.metric,
            threshold: args.alertCriteria.threshold,
            date_from: args.alertCriteria.dateRange?.from,
            date_to: args.alertCriteria.dateRange?.to,
          });
        } else {
          result = await supabaseClient.getAlerts(companyId, {
            metric: args.alertCriteria.metric,
            threshold: args.alertCriteria.threshold,
            date_from: args.alertCriteria.dateRange?.from,
            date_to: args.alertCriteria.dateRange?.to,
          });
        }
        return formatToolResponse(result, { source: useErp ? 'erp' : 'supabase' });
      } catch (error) {
        throw error instanceof Error ? error : new ErpError('Failed to get alerts');
      }
    }
  );
}