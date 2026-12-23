/**
 * Supabase Client for Direct Database Access
 * Provides typed access to Supabase/PostgreSQL with RLS for multi-tenant isolation
 * Includes stored procedure wrappers for complex operations
 */

import { createClient, SupabaseClient, PostgrestError } from '@supabase/supabase-js';
import { config } from '../config.js';
import { SupabaseError } from '../utils/errors.js';
import { retryWithBackoff } from '../utils/helpers.js';

// ============================================
// TYPE DEFINITIONS (matching Supabase schema)
// ============================================

export interface Company {
  id: string;
  name: string;
  slug: string;
  domain?: string;
  settings: CompanySettings;
  plan: 'free' | 'starter' | 'professional' | 'enterprise';
  status: 'active' | 'suspended' | 'cancelled';
  created_at: string;
  updated_at: string;
}

export interface CompanySettings {
  timezone: string;
  currency: string;
  language: string;
  features: string[];
  integrations: Record<string, unknown>;
}

export interface Profile {
  id: string;
  company_id: string;
  email: string;
  full_name?: string;
  avatar_url?: string;
  role: 'owner' | 'admin' | 'manager' | 'member' | 'viewer';
  permissions: string[];
  status: 'active' | 'inactive' | 'invited';
  last_login_at?: string;
  created_at: string;
  updated_at: string;
}

export interface McpApiKey {
  id: string;
  company_id: string;
  name: string;
  key_hash: string;
  key_prefix: string;
  scopes: string[];
  expires_at?: string;
  last_used_at?: string;
  revoked: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AuditLog {
  id: number;
  mcp_key_id: string;
  company_id: string;
  tool_name: string;
  tool_args: Record<string, unknown>;
  result: 'success' | 'error';
  error_message?: string;
  error_code?: string;
  duration_ms: number;
  ip_address?: string;
  user_agent?: string;
  transport: 'stdio' | 'http';
  created_at: string;
}

// Lead types (mirroring ERP but in Supabase)
export interface SupabaseLead {
  id: string;
  company_id: string;
  name: string;
  email: string;
  phone?: string;
  company_name?: string;
  source: string;
  status: 'new' | 'contacted' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';
  assigned_to?: string;
  tags: string[];
  score: number;
  notes?: string;
  metadata: Record<string, unknown>;
  converted_at?: string;
  client_id?: string;
  created_at: string;
  updated_at: string;
}

// Client types
export interface SupabaseClient {
  id: string;
  company_id: string;
  name: string;
  email: string;
  phone?: string;
  document?: string;
  company_name?: string;
  status: 'active' | 'inactive' | 'churned';
  segment?: string;
  assigned_to?: string;
  tags: string[];
  address?: Address;
  billing_address?: Address;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  last_contact_at?: string;
}

// Product/Service types
export interface SupabaseProduct {
  id: string;
  company_id: string;
  name: string;
  description?: string;
  type: 'product' | 'service' | 'subscription';
  category?: string;
  price_cents: number;
  currency: string;
  billing_cycle?: 'monthly' | 'quarterly' | 'yearly';
  active: boolean;
  tags: string[];
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

// Proposal types
export interface SupabaseProposal {
  id: string;
  company_id: string;
  client_id: string;
  title: string;
  description?: string;
  status: 'draft' | 'sent' | 'viewed' | 'accepted' | 'rejected' | 'expired';
  items: ProposalItem[];
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  currency: string;
  valid_until: string;
  assigned_to?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
  sent_at?: string;
  viewed_at?: string;
  accepted_at?: string;
  rejected_at?: string;
}

export interface ProposalItem {
  product_id?: string;
  name: string;
  description?: string;
  quantity: number;
  unit_price_cents: number;
  discount_cents: number;
  total_cents: number;
}

// Sale types
export interface SupabaseSale {
  id: string;
  company_id: string;
  client_id: string;
  proposal_id?: string;
  title: string;
  stage: 'prospecting' | 'qualification' | 'proposal' | 'negotiation' | 'closed_won' | 'closed_lost';
  value_cents: number;
  currency: string;
  probability: number;
  expected_close_date?: string;
  actual_close_date?: string;
  assigned_to?: string;
  tags: string[];
  notes?: string;
  created_at: string;
  updated_at: string;
}

// Financial types
export interface SupabaseInvoice {
  id: string;
  company_id: string;
  client_id: string;
  sale_id?: string;
  number: string;
  status: 'pending' | 'paid' | 'overdue' | 'cancelled' | 'refunded';
  items: InvoiceItem[];
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  currency: string;
  issue_date: string;
  due_date: string;
  paid_at?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

export interface InvoiceItem {
  description: string;
  quantity: number;
  unit_price_cents: number;
  discount_cents: number;
  total_cents: number;
}

export interface SupabasePayment {
  id: string;
  company_id: string;
  invoice_id?: string;
  client_id: string;
  amount_cents: number;
  currency: string;
  method: 'pix' | 'boleto' | 'credit_card' | 'bank_transfer' | 'cash' | 'other';
  status: 'pending' | 'completed' | 'failed' | 'refunded';
  reference?: string;
  paid_at?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

// ============================================
// SUPABASE CLIENT WRAPPER
// ============================================

class SupabaseWrapper {
  private client: SupabaseClient;
  private serviceClient: SupabaseClient;

  constructor() {
    // Standard client (respects RLS)
    this.client = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
    });

    // Service role client (bypasses RLS - for admin operations)
    this.serviceClient = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
  }

  /**
   * Get client with RLS (for tenant-isolated operations)
   */
  getClient(): SupabaseClient {
    return this.client;
  }

  /**
   * Get service role client (for admin operations, bypasses RLS)
   */
  getServiceClient(): SupabaseClient {
    return this.serviceClient;
  }

  /**
   * Set the JWT for RLS context (called per-request with user's token)
   */
  async setAuth(token: string): Promise<void> {
    await this.client.auth.setSession({
      access_token: token,
      refresh_token: '',
    });
  }

  /**
   * Execute a query with retry logic
   */
  async execute<T>(
    queryFn: (client: SupabaseClient) => Promise<{ data: T | null; error: PostgrestError | null }>
  ): Promise<T> {
    return retryWithBackoff(async () => {
      const { data, error } = await queryFn(this.client);
      if (error) {
        throw new SupabaseError(error.message, { code: error.code, details: error.details, hint: error.hint });
      }
      return data as T;
    }, { maxAttempts: 3, baseDelayMs: 500 });
  }

  /**
   * Execute a query with service role (bypasses RLS)
   */
  async executeAdmin<T>(
    queryFn: (client: SupabaseClient) => Promise<{ data: T | null; error: PostgrestError | null }>
  ): Promise<T> {
    return retryWithBackoff(async () => {
      const { data, error } = await queryFn(this.serviceClient);
      if (error) {
        throw new SupabaseError(error.message, { code: error.code, details: error.details, hint: error.hint });
      }
      return data as T;
    }, { maxAttempts: 3, baseDelayMs: 500 });
  }

  // ============================================
  // STORED PROCEDURE WRAPPERS
  // ============================================

  /**
   * Get lead with full details (including activities, score)
   */
  async getLeadWithDetails(leadId: string, companyId: string): Promise<SupabaseLead & { activities: any[]; score_details: any }> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('get_lead_with_details', {
        p_lead_id: leadId,
        p_company_id: companyId,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Create lead with automatic scoring
   */
  async createLeadWithScoring(data: Partial<SupabaseLead> & { company_id: string }): Promise<SupabaseLead> {
    return this.execute(async (client) => {
      const { data: result, error } = await client.rpc('create_lead_with_scoring', {
        p_data: data,
      });
      if (error) throw error;
      return result;
    });
  }

  /**
   * Convert lead to client (transactional)
   */
  async convertLeadToClient(leadId: string, companyId: string, userId: string): Promise<{ lead: SupabaseLead; client: SupabaseClient }> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('convert_lead_to_client', {
        p_lead_id: leadId,
        p_company_id: companyId,
        p_user_id: userId,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Get client 360 view (all related data)
   */
  async getClient360(clientId: string, companyId: string): Promise<any> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('get_client_360', {
        p_client_id: clientId,
        p_company_id: companyId,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Create proposal from template
   */
  async createProposalFromTemplate(templateId: string, clientId: string, companyId: string, userId: string): Promise<SupabaseProposal> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('create_proposal_from_template', {
        p_template_id: templateId,
        p_client_id: clientId,
        p_company_id: companyId,
        p_user_id: userId,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Calculate proposal totals
   */
  async calculateProposalTotals(items: ProposalItem[], discountCents: number = 0, taxRate: number = 0): Promise<{ subtotal: number; discount: number; tax: number; total: number }> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('calculate_proposal_totals', {
        p_items: items,
        p_discount_cents: discountCents,
        p_tax_rate: taxRate,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Get sales pipeline for company
   */
  async getSalesPipeline(companyId: string, filters?: { assigned_to?: string; stage?: string }): Promise<any> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('get_sales_pipeline', {
        p_company_id: companyId,
        p_assigned_to: filters?.assigned_to,
        p_stage: filters?.stage,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Get financial summary for period
   */
  async getFinancialSummary(companyId: string, fromDate: string, toDate: string): Promise<any> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('get_financial_summary', {
        p_company_id: companyId,
        p_from_date: fromDate,
        p_to_date: toDate,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Get aging report
   */
  async getAgingReport(companyId: string): Promise<any> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('get_aging_report', {
        p_company_id: companyId,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Get conversion funnel
   */
  async getConversionFunnel(companyId: string, fromDate: string, toDate: string): Promise<any> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('get_conversion_funnel', {
        p_company_id: companyId,
        p_from_date: fromDate,
        p_to_date: toDate,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Get commercial intelligence dashboard
   */
  async getIntelligenceDashboard(companyId: string): Promise<any> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('get_intelligence_dashboard', {
        p_company_id: companyId,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Sync data from ERP to Supabase
   */
  async syncFromErp(companyId: string, entityType: 'leads' | 'clients' | 'products' | 'proposals' | 'sales' | 'invoices' | 'payments', lastSyncAt?: string): Promise<{ synced: number; errors: string[] }> {
    return this.executeAdmin(async (client) => {
      const { data, error } = await client.rpc('sync_from_erp', {
        p_company_id: companyId,
        p_entity_type: entityType,
        p_last_sync_at: lastSyncAt,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Bulk upsert leads
   */
  async bulkUpsertLeads(leads: Partial<SupabaseLead>[], companyId: string): Promise<{ inserted: number; updated: number; errors: string[] }> {
    return this.executeAdmin(async (client) => {
      const { data, error } = await client.rpc('bulk_upsert_leads', {
        p_leads: leads,
        p_company_id: companyId,
      });
      if (error) throw error;
      return data;
    });
  }

  /**
   * Search across entities
   */
  async globalSearch(companyId: string, query: string, entityTypes?: string[], limit: number = 20): Promise<any[]> {
    return this.execute(async (client) => {
      const { data, error } = await client.rpc('global_search', {
        p_company_id: companyId,
        p_query: query,
        p_entity_types: entityTypes || ['leads', 'clients', 'products', 'proposals', 'sales'],
        p_limit: limit,
      });
      if (error) throw error;
      return data;
    });
  }

  // ============================================
  // DIRECT TABLE ACCESS (with RLS)
  // ============================================

  // Leads
  async getLeads(companyId: string, params: { page?: number; pageSize?: number; status?: string; search?: string } = {}): Promise<{ data: SupabaseLead[]; total: number }> {
    let query = this.client
      .from('leads')
      .select('*', { count: 'exact' })
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });

    if (params.status) query = query.eq('status', params.status);
    if (params.search) query = query.or(`name.ilike.%${params.search}%,email.ilike.%${params.search}%,company_name.ilike.%${params.search}%`);

    const page = params.page || 1;
    const pageSize = params.pageSize || 20;
    query = query.range((page - 1) * pageSize, page * pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw new SupabaseError(error.message);
    return { data: data || [], total: count || 0 };
  }

  async getLeadById(leadId: string, companyId: string): Promise<SupabaseLead | null> {
    const { data, error } = await this.client
      .from('leads')
      .select('*')
      .eq('id', leadId)
      .eq('company_id', companyId)
      .single();
    if (error) {
      if (error.code === 'PGRST116') return null;
      throw new SupabaseError(error.message);
    }
    return data;
  }

  async createLead(lead: Omit<SupabaseLead, 'id' | 'created_at' | 'updated_at'>): Promise<SupabaseLead> {
    const { data, error } = await this.client
      .from('leads')
      .insert(lead)
      .select()
      .single();
    if (error) throw new SupabaseError(error.message);
    return data;
  }

  async updateLead(leadId: string, companyId: string, updates: Partial<SupabaseLead>): Promise<SupabaseLead> {
    const { data, error } = await this.client
      .from('leads')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', leadId)
      .eq('company_id', companyId)
      .select()
      .single();
    if (error) throw new SupabaseError(error.message);
    return data;
  }

  async deleteLead(leadId: string, companyId: string): Promise<void> {
    const { error } = await this.client
      .from('leads')
      .delete()
      .eq('id', leadId)
      .eq('company_id', companyId);
    if (error) throw new SupabaseError(error.message);
  }

  // Clients
  async getClients(companyId: string, params: { page?: number; pageSize?: number; status?: string; search?: string } = {}): Promise<{ data: SupabaseClient[]; total: number }> {
    let query = this.client
      .from('clients')
      .select('*', { count: 'exact' })
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });

    if (params.status) query = query.eq('status', params.status);
    if (params.search) query = query.or(`name.ilike.%${params.search}%,email.ilike.%${params.search}%,company_name.ilike.%${params.search}%`);

    const page = params.page || 1;
    const pageSize = params.pageSize || 20;
    query = query.range((page - 1) * pageSize, page * pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw new SupabaseError(error.message);
    return { data: data || [], total: count || 0 };
  }

  async getClientById(clientId: string, companyId: string): Promise<SupabaseClient | null> {
    const { data, error } = await this.client
      .from('clients')
      .select('*')
      .eq('id', clientId)
      .eq('company_id', companyId)
      .single();
    if (error) {
      if (error.code === 'PGRST116') return null;
      throw new SupabaseError(error.message);
    }
    return data;
  }

  async createClient(client: Omit<SupabaseClient, 'id' | 'created_at' | 'updated_at'>): Promise<SupabaseClient> {
    const { data, error } = await this.client
      .from('clients')
      .insert(client)
      .select()
      .single();
    if (error) throw new SupabaseError(error.message);
    return data;
  }

  async updateClient(clientId: string, companyId: string, updates: Partial<SupabaseClient>): Promise<SupabaseClient> {
    const { data, error } = await this.client
      .from('clients')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', clientId)
      .eq('company_id', companyId)
      .select()
      .single();
    if (error) throw new SupabaseError(error.message);
    return data;
  }

  // Products
  async getProducts(companyId: string, params: { page?: number; pageSize?: number; type?: string; active?: boolean; search?: string } = {}): Promise<{ data: SupabaseProduct[]; total: number }> {
    let query = this.client
      .from('products')
      .select('*', { count: 'exact' })
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });

    if (params.type) query = query.eq('type', params.type);
    if (params.active !== undefined) query = query.eq('active', params.active);
    if (params.search) query = query.or(`name.ilike.%${params.search}%,description.ilike.%${params.search}%`);

    const page = params.page || 1;
    const pageSize = params.pageSize || 20;
    query = query.range((page - 1) * pageSize, page * pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw new SupabaseError(error.message);
    return { data: data || [], total: count || 0 };
  }

  // Proposals
  async getProposals(companyId: string, params: { page?: number; pageSize?: number; status?: string; clientId?: string } = {}): Promise<{ data: SupabaseProposal[]; total: number }> {
    let query = this.client
      .from('proposals')
      .select('*', { count: 'exact' })
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });

    if (params.status) query = query.eq('status', params.status);
    if (params.clientId) query = query.eq('client_id', params.clientId);

    const page = params.page || 1;
    const pageSize = params.pageSize || 20;
    query = query.range((page - 1) * pageSize, page * pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw new SupabaseError(error.message);
    return { data: data || [], total: count || 0 };
  }

  // Sales
  async getSales(companyId: string, params: { page?: number; pageSize?: number; stage?: string; clientId?: string } = {}): Promise<{ data: SupabaseSale[]; total: number }> {
    let query = this.client
      .from('sales')
      .select('*', { count: 'exact' })
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });

    if (params.stage) query = query.eq('stage', params.stage);
    if (params.clientId) query = query.eq('client_id', params.clientId);

    const page = params.page || 1;
    const pageSize = params.pageSize || 20;
    query = query.range((page - 1) * pageSize, page * pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw new SupabaseError(error.message);
    return { data: data || [], total: count || 0 };
  }

  // Invoices
  async getInvoices(companyId: string, params: { page?: number; pageSize?: number; status?: string; clientId?: string; fromDate?: string; toDate?: string } = {}): Promise<{ data: SupabaseInvoice[]; total: number }> {
    let query = this.client
      .from('invoices')
      .select('*', { count: 'exact' })
      .eq('company_id', companyId)
      .order('issue_date', { ascending: false });

    if (params.status) query = query.eq('status', params.status);
    if (params.clientId) query = query.eq('client_id', params.clientId);
    if (params.fromDate) query = query.gte('issue_date', params.fromDate);
    if (params.toDate) query = query.lte('issue_date', params.toDate);

    const page = params.page || 1;
    const pageSize = params.pageSize || 20;
    query = query.range((page - 1) * pageSize, page * pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw new SupabaseError(error.message);
    return { data: data || [], total: count || 0 };
  }

  // MCP API Keys (admin only - uses service client)
  async createApiKey(data: Omit<McpApiKey, 'id' | 'key_hash' | 'key_prefix' | 'created_at' | 'updated_at' | 'revoked'> & { plainKey: string }): Promise<McpApiKey & { plainKey: string }> {
    const { hashApiKey, generateRandomString } = await import('../utils/helpers.js');
    const keyHash = await hashApiKey(data.plainKey);
    const keyPrefix = data.plainKey.substring(0, 12) + '...';

    const { data: result, error } = await this.serviceClient
      .from('mcp_api_keys')
      .insert({
        company_id: data.company_id,
        name: data.name,
        key_hash: keyHash,
        key_prefix: keyPrefix,
        scopes: data.scopes,
        expires_at: data.expires_at,
        created_by: data.created_by,
        revoked: false,
      })
      .select()
      .single();

    if (error) throw new SupabaseError(error.message);
    return { ...result, plainKey: data.plainKey };
  }

  async getApiKeys(companyId: string): Promise<McpApiKey[]> {
    const { data, error } = await this.serviceClient
      .from('mcp_api_keys')
      .select('*')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });
    if (error) throw new SupabaseError(error.message);
    return data || [];
  }

  async revokeApiKey(keyId: string, companyId: string): Promise<void> {
    const { error } = await this.serviceClient
      .from('mcp_api_keys')
      .update({ revoked: true, updated_at: new Date().toISOString() })
      .eq('id', keyId)
      .eq('company_id', companyId);
    if (error) throw new SupabaseError(error.message);
  }

  async validateApiKey(keyHash: string): Promise<McpApiKey | null> {
    const { data, error } = await this.serviceClient
      .from('mcp_api_keys')
      .select('*')
      .eq('key_hash', keyHash)
      .eq('revoked', false)
      .single();
    if (error) {
      if (error.code === 'PGRST116') return null;
      throw new SupabaseError(error.message);
    }
    // Check expiration
    if (data.expires_at && new Date(data.expires_at) < new Date()) {
      return null;
    }
    return data;
  }

  // Audit Logs
  async getAuditLogs(companyId: string, params: { page?: number; pageSize?: number; toolName?: string; result?: string; fromDate?: string; toDate?: string } = {}): Promise<{ data: AuditLog[]; total: number }> {
    let query = this.client
      .from('mcp_audit_logs')
      .select('*', { count: 'exact' })
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });

    if (params.toolName) query = query.eq('tool_name', params.toolName);
    if (params.result) query = query.eq('result', params.result);
    if (params.fromDate) query = query.gte('created_at', params.fromDate);
    if (params.toDate) query = query.lte('created_at', params.toDate);

    const page = params.page || 1;
    const pageSize = params.pageSize || 50;
    query = query.range((page - 1) * pageSize, page * pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw new SupabaseError(error.message);
    return { data: data || [], total: count || 0 };
  }

  // Health check
  async healthCheck(): Promise<{ status: string; latency_ms: number }> {
    const start = Date.now();
    const { error } = await this.client.from('companies').select('id').limit(1);
    const latency = Date.now() - start;

    if (error) throw new SupabaseError(error.message);
    return { status: 'healthy', latency_ms: latency };
  }
}

// Singleton instance
export const supabaseClient = new SupabaseWrapper();