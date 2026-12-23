/**
 * ERP REST API Client
 * Connects to the Agência Digital IA ERP backend (server.ts - 2547 lines, 70+ endpoints)
 * Provides typed methods for all ERP operations
 */

import { config } from '../config.js';
import { ERPError } from '../utils/errors.js';
import { retryWithBackoff } from '../utils/helpers.js';

const ERP_BASE_URL = config.ERP_API_URL.replace(/\/$/, '');

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  timeout?: number;
}

interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/**
 * ERP Client class with all typed endpoints
 */
export class ErpClient {
  private defaultHeaders: Record<string, string>;
  private timeout: number;

  constructor() {
    this.defaultHeaders = {
      'Content-Type': 'application/json',
      'User-Agent': `AgenciaDigitalIA-MCP/${config.npm_package_version || '1.0.0'}`,
    };

    if (config.ERP_API_KEY) {
      this.defaultHeaders['Authorization'] = `Bearer ${config.ERP_API_KEY}`;
    }

    this.timeout = config.ERP_TIMEOUT_MS;
  }

  /**
   * Core request method with retry logic
   */
  private async request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    const url = `${ERP_BASE_URL}${endpoint}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeout || this.timeout);

    try {
      return await retryWithBackoff(async () => {
        const response = await fetch(url, {
          method: options.method || 'GET',
          headers: {
            ...this.defaultHeaders,
            ...options.headers,
          },
          body: options.body ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          const errorText = await response.text().catch(() => 'Unknown error');
          throw new ERPError(
            response.status,
            `ERP API error: ${response.statusText}`,
            { endpoint, status: response.status, response: errorText }
          );
        }

        // Handle empty responses (204 No Content)
        if (response.status === 204) {
          return undefined as T;
        }

        return response.json() as Promise<T>;
      }, {
        maxAttempts: 3,
        baseDelayMs: 1000,
        shouldRetry: (error) => {
          if (error instanceof ERPError) {
            // Retry on 5xx errors, not on 4xx
            return error.erpStatusCode >= 500;
          }
          return true; // Retry on network errors
        },
      });
    } catch (error) {
      clearTimeout(timeoutId);

      if (error instanceof ERPError) throw error;

      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new ERPError(0, 'Request timeout', { endpoint });
      }

      throw new ERPError(0, `Network error: ${(error as Error).message}`, { endpoint });
    }
  }

  // ============================================
  // LEADS ENDPOINTS (from ERP server.ts)
  // ============================================

  async getLeads(params: {
    page?: number;
    pageSize?: number;
    status?: string;
    source?: string;
    assignedTo?: string;
    search?: string;
  } = {}): Promise<PaginatedResponse<Lead>> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<PaginatedResponse<Lead>>(`/api/leads?${query}`);
  }

  async getLeadById(id: string): Promise<Lead> {
    return this.request<Lead>(`/api/leads/${id}`);
  }

  async createLead(data: CreateLeadInput): Promise<Lead> {
    return this.request<Lead>('/api/leads', { method: 'POST', body: data });
  }

  async updateLead(id: string, data: UpdateLeadInput): Promise<Lead> {
    return this.request<Lead>(`/api/leads/${id}`, { method: 'PATCH', body: data });
  }

  async deleteLead(id: string): Promise<void> {
    return this.request<void>(`/api/leads/${id}`, { method: 'DELETE' });
  }

  async convertLeadToClient(id: string): Promise<Client> {
    return this.request<Client>(`/api/leads/${id}/convert`, { method: 'POST' });
  }

  async getLeadActivities(leadId: string): Promise<LeadActivity[]> {
    return this.request<LeadActivity[]>(`/api/leads/${leadId}/activities`);
  }

  async addLeadActivity(leadId: string, data: CreateActivityInput): Promise<LeadActivity> {
    return this.request<LeadActivity>(`/api/leads/${leadId}/activities`, { method: 'POST', body: data });
  }

  async assignLead(id: string, userId: string): Promise<Lead> {
    return this.request<Lead>(`/api/leads/${id}/assign`, { method: 'POST', body: { userId } });
  }

  async updateLeadStatus(id: string, status: LeadStatus): Promise<Lead> {
    return this.request<Lead>(`/api/leads/${id}/status`, { method: 'PATCH', body: { status } });
  }

  async getLeadScore(id: string): Promise<LeadScore> {
    return this.request<LeadScore>(`/api/leads/${id}/score`);
  }

  // ============================================
  // CLIENTS ENDPOINTS
  // ============================================

  async getClients(params: {
    page?: number;
    pageSize?: number;
    status?: string;
    segment?: string;
    assignedTo?: string;
    search?: string;
  } = {}): Promise<PaginatedResponse<Client>> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<PaginatedResponse<Client>>(`/api/clients?${query}`);
  }

  async getClientById(id: string): Promise<Client> {
    return this.request<Client>(`/api/clients/${id}`);
  }

  async createClient(data: CreateClientInput): Promise<Client> {
    return this.request<Client>('/api/clients', { method: 'POST', body: data });
  }

  async updateClient(id: string, data: UpdateClientInput): Promise<Client> {
    return this.request<Client>(`/api/clients/${id}`, { method: 'PATCH', body: data });
  }

  async deleteClient(id: string): Promise<void> {
    return this.request<void>(`/api/clients/${id}`, { method: 'DELETE' });
  }

  async getClientContacts(clientId: string): Promise<Contact[]> {
    return this.request<Contact[]>(`/api/clients/${clientId}/contacts`);
  }

  async createContact(clientId: string, data: CreateContactInput): Promise<Contact> {
    return this.request<Contact>(`/api/clients/${clientId}/contacts`, { method: 'POST', body: data });
  }

  async updateContact(clientId: string, contactId: string, data: UpdateContactInput): Promise<Contact> {
    return this.request<Contact>(`/api/clients/${clientId}/contacts/${contactId}`, { method: 'PATCH', body: data });
  }

  async getClientHistory(clientId: string): Promise<ClientHistoryEntry[]> {
    return this.request<ClientHistoryEntry[]>(`/api/clients/${clientId}/history`);
  }

  async getClientMetrics(clientId: string): Promise<ClientMetrics> {
    return this.request<ClientMetrics>(`/api/clients/${clientId}/metrics`);
  }

  // ============================================
  // PRODUCTS/SERVICES ENDPOINTS
  // ============================================

  async getProducts(params: {
    page?: number;
    pageSize?: number;
    type?: 'product' | 'service' | 'subscription';
    category?: string;
    active?: boolean;
    search?: string;
  } = {}): Promise<PaginatedResponse<Product>> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<PaginatedResponse<Product>>(`/api/products?${query}`);
  }

  async getProductById(id: string): Promise<Product> {
    return this.request<Product>(`/api/products/${id}`);
  }

  async createProduct(data: CreateProductInput): Promise<Product> {
    return this.request<Product>('/api/products', { method: 'POST', body: data });
  }

  async updateProduct(id: string, data: UpdateProductInput): Promise<Product> {
    return this.request<Product>(`/api/products/${id}`, { method: 'PATCH', body: data });
  }

  async deleteProduct(id: string): Promise<void> {
    return this.request<void>(`/api/products/${id}`, { method: 'DELETE' });
  }

  async getProductCategories(): Promise<string[]> {
    return this.request<string[]>('/api/products/categories');
  }

  // ============================================
  // PROPOSALS ENDPOINTS
  // ============================================

  async getProposals(params: {
    page?: number;
    pageSize?: number;
    status?: ProposalStatus;
    clientId?: string;
    assignedTo?: string;
  } = {}): Promise<PaginatedResponse<Proposal>> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<PaginatedResponse<Proposal>>(`/api/proposals?${query}`);
  }

  async getProposalById(id: string): Promise<Proposal> {
    return this.request<Proposal>(`/api/proposals/${id}`);
  }

  async createProposal(data: CreateProposalInput): Promise<Proposal> {
    return this.request<Proposal>('/api/proposals', { method: 'POST', body: data });
  }

  async updateProposal(id: string, data: UpdateProposalInput): Promise<Proposal> {
    return this.request<Proposal>(`/api/proposals/${id}`, { method: 'PATCH', body: data });
  }

  async deleteProposal(id: string): Promise<void> {
    return this.request<void>(`/api/proposals/${id}`, { method: 'DELETE' });
  }

  async sendProposal(id: string): Promise<Proposal> {
    return this.request<Proposal>(`/api/proposals/${id}/send`, { method: 'POST' });
  }

  async getProposalVersions(proposalId: string): Promise<ProposalVersion[]> {
    return this.request<ProposalVersion[]>(`/api/proposals/${proposalId}/versions`);
  }

  async createProposalVersion(proposalId: string, data: CreateProposalVersionInput): Promise<ProposalVersion> {
    return this.request<ProposalVersion>(`/api/proposals/${proposalId}/versions`, { method: 'POST', body: data });
  }

  async acceptProposal(id: string): Promise<Proposal> {
    return this.request<Proposal>(`/api/proposals/${id}/accept`, { method: 'POST' });
  }

  async rejectProposal(id: string, reason: string): Promise<Proposal> {
    return this.request<Proposal>(`/api/proposals/${id}/reject`, { method: 'POST', body: { reason } });
  }

  // ============================================
  // SALES ENDPOINTS
  // ============================================

  async getSales(params: {
    page?: number;
    pageSize?: number;
    stage?: SaleStage;
    clientId?: string;
    assignedTo?: string;
    minValue?: number;
    maxValue?: number;
  } = {}): Promise<PaginatedResponse<Sale>> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<PaginatedResponse<Sale>>(`/api/sales?${query}`);
  }

  async getSaleById(id: string): Promise<Sale> {
    return this.request<Sale>(`/api/sales/${id}`);
  }

  async createSale(data: CreateSaleInput): Promise<Sale> {
    return this.request<Sale>('/api/sales', { method: 'POST', body: data });
  }

  async updateSale(id: string, data: UpdateSaleInput): Promise<Sale> {
    return this.request<Sale>(`/api/sales/${id}`, { method: 'PATCH', body: data });
  }

  async updateSaleStage(id: string, stage: SaleStage): Promise<Sale> {
    return this.request<Sale>(`/api/sales/${id}/stage`, { method: 'PATCH', body: { stage } });
  }

  async getSaleActivities(saleId: string): Promise<SaleActivity[]> {
    return this.request<SaleActivity[]>(`/api/sales/${saleId}/activities`);
  }

  async addSaleActivity(saleId: string, data: CreateSaleActivityInput): Promise<SaleActivity> {
    return this.request<SaleActivity>(`/api/sales/${saleId}/activities`, { method: 'POST', body: data });
  }

  async getSalesPipeline(): Promise<SalesPipeline> {
    return this.request<SalesPipeline>('/api/sales/pipeline');
  }

  async getSalesForecast(params: { fromDate?: string; toDate?: string } = {}): Promise<SalesForecast> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<SalesForecast>(`/api/sales/forecast?${query}`);
  }

  // ============================================
  // FINANCIALS ENDPOINTS
  // ============================================

  async getInvoices(params: {
    page?: number;
    pageSize?: number;
    status?: InvoiceStatus;
    clientId?: string;
    fromDate?: string;
    toDate?: string;
  } = {}): Promise<PaginatedResponse<Invoice>> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<PaginatedResponse<Invoice>>(`/api/financials/invoices?${query}`);
  }

  async getInvoiceById(id: string): Promise<Invoice> {
    return this.request<Invoice>(`/api/financials/invoices/${id}`);
  }

  async createInvoice(data: CreateInvoiceInput): Promise<Invoice> {
    return this.request<Invoice>('/api/financials/invoices', { method: 'POST', body: data });
  }

  async updateInvoice(id: string, data: UpdateInvoiceInput): Promise<Invoice> {
    return this.request<Invoice>(`/api/financials/invoices/${id}`, { method: 'PATCH', body: data });
  }

  async sendInvoice(id: string): Promise<Invoice> {
    return this.request<Invoice>(`/api/financials/invoices/${id}/send`, { method: 'POST' });
  }

  async markInvoicePaid(id: string, paymentData: Record<string, unknown>): Promise<Invoice> {
    return this.request<Invoice>(`/api/financials/invoices/${id}/pay`, { method: 'POST', body: paymentData });
  }

  async getPayments(params: {
    page?: number;
    pageSize?: number;
    status?: PaymentStatus;
    clientId?: string;
    fromDate?: string;
    toDate?: string;
  } = {}): Promise<PaginatedResponse<Payment>> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<PaginatedResponse<Payment>>(`/api/financials/payments?${query}`);
  }

  async createPayment(data: CreatePaymentInput): Promise<Payment> {
    return this.request<Payment>('/api/financials/payments', { method: 'POST', body: data });
  }

  async getExpenses(params: {
    page?: number;
    pageSize?: number;
    category?: string;
    fromDate?: string;
    toDate?: string;
  } = {}): Promise<PaginatedResponse<Expense>> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<PaginatedResponse<Expense>>(`/api/financials/expenses?${query}`);
  }

  async createExpense(data: CreateExpenseInput): Promise<Expense> {
    return this.request<Expense>('/api/financials/expenses', { method: 'POST', body: data });
  }

  async getFinancialSummary(params: { fromDate?: string; toDate?: string } = {}): Promise<FinancialSummary> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<FinancialSummary>(`/api/financials/summary?${query}`);
  }

  async getAgingReport(): Promise<AgingReport> {
    return this.request<AgingReport>('/api/financials/aging');
  }

  // ============================================
  // COMMERCIAL INTELLIGENCE ENDPOINTS
  // ============================================

  async getDashboardMetrics(): Promise<DashboardMetrics> {
    return this.request<DashboardMetrics>('/api/intelligence/dashboard');
  }

  async getConversionFunnel(params: { fromDate?: string; toDate?: string } = {}): Promise<ConversionFunnel> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<ConversionFunnel>(`/api/intelligence/funnel?${query}`);
  }

  async getLeadSources(params: { fromDate?: string; toDate?: string } = {}): Promise<LeadSourceReport[]> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<LeadSourceReport[]>(`/api/intelligence/lead-sources?${query}`);
  }

  async getSalesPerformance(params: { fromDate?: string; toDate?: string; userId?: string } = {}): Promise<SalesPerformance[]> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<SalesPerformance[]>(`/api/intelligence/sales-performance?${query}`);
  }

  async getRevenueAnalytics(params: { fromDate?: string; toDate?: string; groupBy?: 'day' | 'week' | 'month' } = {}): Promise<RevenueAnalytics> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    return this.request<RevenueAnalytics>(`/api/intelligence/revenue?${query}`);
  }

  async getClientLtvReport(): Promise<ClientLtvReport[]> {
    return this.request<ClientLtvReport[]>('/api/intelligence/ltv');
  }

  async getChurnAnalysis(): Promise<ChurnAnalysis> {
    return this.request<ChurnAnalysis>('/api/intelligence/churn');
  }

  // ============================================
  // USER/TEAM ENDPOINTS
  // ============================================

  async getUsers(): Promise<User[]> {
    return this.request<User[]>('/api/users');
  }

  async getUserById(id: string): Promise<User> {
    return this.request<User>(`/api/users/${id}`);
  }

  async getTeams(): Promise<Team[]> {
    return this.request<Team[]>('/api/teams');
  }
}

// ============================================
// TYPE DEFINITIONS (matching ERP server.ts models)
// ============================================

export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';
export type ClientStatus = 'active' | 'inactive' | 'churned';
export type ProductType = 'product' | 'service' | 'subscription';
export type ProposalStatus = 'draft' | 'sent' | 'viewed' | 'accepted' | 'rejected' | 'expired';
export type SaleStage = 'prospecting' | 'qualification' | 'proposal' | 'negotiation' | 'closed_won' | 'closed_lost';
export type InvoiceStatus = 'pending' | 'paid' | 'overdue' | 'cancelled' | 'refunded';
export type PaymentStatus = 'pending' | 'completed' | 'failed' | 'refunded';

export interface Lead {
  id: string;
  name: string;
  email: string;
  phone?: string;
  company?: string;
  source: string;
  status: LeadStatus;
  assignedTo?: string;
  tags: string[];
  score: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  convertedAt?: string;
  clientId?: string;
}

export interface CreateLeadInput {
  name: string;
  email: string;
  phone?: string;
  company?: string;
  source: string;
  assignedTo?: string;
  tags?: string[];
  notes?: string;
}

export interface UpdateLeadInput {
  name?: string;
  email?: string;
  phone?: string;
  company?: string;
  source?: string;
  status?: LeadStatus;
  assignedTo?: string;
  tags?: string[];
  notes?: string;
}

export interface LeadActivity {
  id: string;
  leadId: string;
  type: 'call' | 'email' | 'meeting' | 'note' | 'task' | 'whatsapp';
  description: string;
  outcome?: string;
  createdBy: string;
  createdAt: string;
}

export interface CreateActivityInput {
  type: LeadActivity['type'];
  description: string;
  outcome?: string;
  createdBy: string;
}

export interface LeadScore {
  leadId: string;
  score: number;
  factors: Record<string, number>;
  recommendation: string;
  calculatedAt: string;
}

export interface Client {
  id: string;
  name: string;
  email: string;
  phone?: string;
  document?: string; // CPF/CNPJ
  companyName?: string;
  status: ClientStatus;
  segment?: string;
  assignedTo?: string;
  tags: string[];
  address?: Address;
  billingAddress?: Address;
  createdAt: string;
  updatedAt: string;
  lastContactAt?: string;
  metadata?: Record<string, unknown>;
}

export interface CreateClientInput {
  name: string;
  email: string;
  phone?: string;
  document?: string;
  companyName?: string;
  segment?: string;
  assignedTo?: string;
  tags?: string[];
  address?: Address;
  billingAddress?: Address;
  metadata?: Record<string, unknown>;
}

export interface UpdateClientInput {
  name?: string;
  email?: string;
  phone?: string;
  document?: string;
  companyName?: string;
  status?: ClientStatus;
  segment?: string;
  assignedTo?: string;
  tags?: string[];
  address?: Address;
  billingAddress?: Address;
  metadata?: Record<string, unknown>;
}

export interface Address {
  street: string;
  number?: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
}

export interface Contact {
  id: string;
  clientId: string;
  name: string;
  email: string;
  phone?: string;
  role?: string;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateContactInput {
  name: string;
  email: string;
  phone?: string;
  role?: string;
  isPrimary?: boolean;
}

export interface UpdateContactInput {
  name?: string;
  email?: string;
  phone?: string;
  role?: string;
  isPrimary?: boolean;
}

export interface ClientHistoryEntry {
  id: string;
  clientId: string;
  type: 'proposal' | 'sale' | 'invoice' | 'payment' | 'contact' | 'note';
  referenceId: string;
  description: string;
  createdBy: string;
  createdAt: string;
}

export interface ClientMetrics {
  clientId: string;
  totalRevenue: number;
  totalInvoices: number;
  paidInvoices: number;
  overdueInvoices: number;
  averageTicket: number;
  ltv: number;
  lastPurchaseAt?: string;
  churnRisk: 'low' | 'medium' | 'high';
}

export interface Product {
  id: string;
  name: string;
  description?: string;
  type: ProductType;
  category?: string;
  priceCents: number;
  currency: string;
  billingCycle?: 'monthly' | 'quarterly' | 'yearly';
  active: boolean;
  tags: string[];
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProductInput {
  name: string;
  description?: string;
  type: ProductType;
  category?: string;
  priceCents: number;
  currency?: string;
  billingCycle?: Product['billingCycle'];
  active?: boolean;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export interface UpdateProductInput {
  name?: string;
  description?: string;
  type?: ProductType;
  category?: string;
  priceCents?: number;
  currency?: string;
  billingCycle?: Product['billingCycle'];
  active?: boolean;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export interface Proposal {
  id: string;
  clientId: string;
  title: string;
  description?: string;
  status: ProposalStatus;
  items: ProposalItem[];
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  currency: string;
  validUntil: string;
  assignedTo?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
  viewedAt?: string;
  acceptedAt?: string;
  rejectedAt?: string;
}

export interface ProposalItem {
  productId?: string;
  name: string;
  description?: string;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
}

export interface CreateProposalInput {
  clientId: string;
  title: string;
  description?: string;
  items: Omit<ProposalItem, 'totalCents'>[];
  discountCents?: number;
  taxCents?: number;
  currency?: string;
  validUntil: string;
  assignedTo?: string;
  notes?: string;
}

export interface UpdateProposalInput {
  title?: string;
  description?: string;
  items?: Omit<ProposalItem, 'totalCents'>[];
  discountCents?: number;
  taxCents?: number;
  status?: ProposalStatus;
  validUntil?: string;
  assignedTo?: string;
  notes?: string;
}

export interface ProposalVersion {
  id: string;
  proposalId: string;
  version: number;
  items: ProposalItem[];
  totalCents: number;
  createdAt: string;
  createdBy: string;
}

export interface CreateProposalVersionInput {
  items: Omit<ProposalItem, 'totalCents'>[];
  totalCents: number;
  createdBy: string;
}

export interface Sale {
  id: string;
  clientId: string;
  proposalId?: string;
  title: string;
  stage: SaleStage;
  valueCents: number;
  currency: string;
  probability: number;
  expectedCloseDate?: string;
  actualCloseDate?: string;
  assignedTo?: string;
  tags: string[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSaleInput {
  clientId: string;
  proposalId?: string;
  title: string;
  stage?: SaleStage;
  valueCents: number;
  currency?: string;
  probability?: number;
  expectedCloseDate?: string;
  assignedTo?: string;
  tags?: string[];
  notes?: string;
}

export interface UpdateSaleInput {
  title?: string;
  stage?: SaleStage;
  valueCents?: number;
  probability?: number;
  expectedCloseDate?: string;
  assignedTo?: string;
  tags?: string[];
  notes?: string;
}

export interface SaleActivity {
  id: string;
  saleId: string;
  type: 'call' | 'email' | 'meeting' | 'note' | 'task' | 'demo' | 'proposal_sent';
  description: string;
  outcome?: string;
  createdBy: string;
  createdAt: string;
}

export interface CreateSaleActivityInput {
  type: SaleActivity['type'];
  description: string;
  outcome?: string;
  createdBy: string;
}

export interface SalesPipeline {
  stages: {
    stage: SaleStage;
    count: number;
    totalValueCents: number;
    averageValueCents: number;
  }[];
  totalDeals: number;
  totalValueCents: number;
  weightedValueCents: number;
}

export interface SalesForecast {
  period: string;
  forecastedRevenueCents: number;
  probabilityWeightedCents: number;
  deals: {
    id: string;
    title: string;
    valueCents: number;
    probability: number;
    expectedCloseDate: string;
  }[];
}

export interface Invoice {
  id: string;
  clientId: string;
  saleId?: string;
  number: string;
  status: InvoiceStatus;
  items: InvoiceItem[];
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  currency: string;
  issueDate: string;
  dueDate: string;
  paidAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceItem {
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
}

export interface CreateInvoiceInput {
  clientId: string;
  saleId?: string;
  items: Omit<InvoiceItem, 'totalCents'>[];
  discountCents?: number;
  taxCents?: number;
  currency?: string;
  issueDate?: string;
  dueDate: string;
  notes?: string;
}

export interface UpdateInvoiceInput {
  items?: Omit<InvoiceItem, 'totalCents'>[];
  discountCents?: number;
  taxCents?: number;
  dueDate?: string;
  status?: InvoiceStatus;
  notes?: string;
}

export interface Payment {
  id: string;
  invoiceId?: string;
  clientId: string;
  amountCents: number;
  currency: string;
  method: 'pix' | 'boleto' | 'credit_card' | 'bank_transfer' | 'cash' | 'other';
  status: PaymentStatus;
  reference?: string;
  paidAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePaymentInput {
  invoiceId?: string;
  clientId: string;
  amountCents: number;
  currency?: string;
  method: Payment['method'];
  reference?: string;
  paidAt?: string;
  notes?: string;
}

export interface Expense {
  id: string;
  category: string;
  description: string;
  amountCents: number;
  currency: string;
  date: string;
  vendor?: string;
  receiptUrl?: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateExpenseInput {
  category: string;
  description: string;
  amountCents: number;
  currency?: string;
  date: string;
  vendor?: string;
  receiptUrl?: string;
  tags?: string[];
}

export interface FinancialSummary {
  period: { from: string; to: string };
  revenue: {
    totalCents: number;
    invoicedCents: number;
    receivedCents: number;
    overdueCents: number;
  };
  expenses: {
    totalCents: number;
    byCategory: Record<string, number>;
  };
  profit: {
    grossCents: number;
    netCents: number;
    margin: number;
  };
  invoices: {
    total: number;
    paid: number;
    pending: number;
    overdue: number;
  };
}

export interface AgingReport {
  current: number; // 0-30 days
  days30: number;  // 31-60 days
  days60: number;  // 61-90 days
  days90: number;  // 91+ days
  totalOverdue: number;
  byClient: {
    clientId: string;
    clientName: string;
    current: number;
    days30: number;
    days60: number;
    days90: number;
    total: number;
  }[];
}

export interface DashboardMetrics {
  leads: { total: number; new: number; converted: number; conversionRate: number };
  clients: { total: number; active: number; newThisMonth: number; churned: number };
  sales: { pipelineValueCents: number; weightedValueCents: number; closedWon: number; closedLost: number };
  financials: { monthlyRevenueCents: number; monthlyExpensesCents: number; cashFlowCents: number; overdueCents: number };
  activities: { total: number; overdue: number; completed: number };
}

export interface ConversionFunnel {
  stages: {
    name: string;
    count: number;
    conversionRate: number;
    averageTimeDays: number;
  }[];
  overallConversionRate: number;
}

export interface LeadSourceReport {
  source: string;
  leads: number;
  qualified: number;
  converted: number;
  conversionRate: number;
  averageValueCents: number;
}

export interface SalesPerformance {
  userId: string;
  userName: string;
  dealsClosed: number;
  revenueCents: number;
  averageDealSizeCents: number;
  averageCycleDays: number;
  conversionRate: number;
}

export interface RevenueAnalytics {
  period: { from: string; to: string };
  groupBy: string;
  data: {
    period: string;
    revenueCents: number;
    invoicesCount: number;
    newClients: number;
  }[];
  totalRevenueCents: number;
  growthRate: number;
}

export interface ClientLtvReport {
  clientId: string;
  clientName: string;
  ltvCents: number;
  totalRevenueCents: number;
  purchaseCount: number;
  averageTicketCents: number;
  firstPurchaseAt: string;
  lastPurchaseAt: string;
  churnRisk: 'low' | 'medium' | 'high';
}

export interface ChurnAnalysis {
  overallChurnRate: number;
  monthlyChurnRate: number;
  atRiskClients: {
    clientId: string;
    clientName: string;
    riskScore: number;
    lastActivityDays: number;
    revenueCents: number;
  }[];
  churnedClients: {
    clientId: string;
    clientName: string;
    churnedAt: string;
    revenueCents: number;
  }[];
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'manager' | 'sales' | 'support';
  teamId?: string;
  avatarUrl?: string;
  active: boolean;
  createdAt: string;
}

export interface Team {
  id: string;
  name: string;
  members: string[];
  createdAt: string;
}

// Singleton instance
export const erpClient = new ErpClient();