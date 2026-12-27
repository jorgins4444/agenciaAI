/**
 * Cliente REST real para os endpoints do backend Agência Digital IA (server.ts)
 */
import { config, MCP_SERVER_VERSION } from '../config.js';
import { ERPError } from '../utils/errors.js';
import { retryWithBackoff } from '../utils/helpers.js';

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  timeout?: number;
}

export class ErpClient {
  private readonly baseUrl: string;
  private readonly timeout: number;

  constructor() {
    this.baseUrl = config.ERP_API_URL.replace(/\/+$/, '');
    this.timeout = config.ERP_TIMEOUT_MS;
  }

  private getHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': `AgenciaDigitalIA-MCP/${MCP_SERVER_VERSION}`,
      ...extra,
    };
    if (config.ERP_API_KEY) {
      headers.Authorization = `Bearer ${config.ERP_API_KEY}`;
    }
    return headers;
  }

  async request<T = unknown>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeout || this.timeout);

    try {
      return await retryWithBackoff(
        async () => {
          const response = await fetch(url, {
            method: options.method || 'GET',
            headers: this.getHeaders(options.headers),
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
            signal: controller.signal,
          });

          if (!response.ok) {
            const errorText = await response.text().catch(() => 'Unknown error');
            throw new ERPError(response.status, `ERP HTTP ${response.status}: ${errorText.slice(0, 300)}`, {
              endpoint,
              status: response.status,
            });
          }

          if (response.status === 204) return undefined as T;
          return (await response.json()) as T;
        },
        {
          maxAttempts: 2,
          baseDelayMs: 500,
          shouldRetry: (err) => (err instanceof ERPError ? err.erpStatusCode >= 500 : true),
        },
      );
    } catch (error) {
      if (error instanceof ERPError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new ERPError(0, 'Timeout ao comunicar com o ERP.', { endpoint });
      }
      throw new ERPError(0, `Erro de rede: ${(error as Error).message}`, { endpoint });
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // Saúde e visão geral
  getHealth() {
    return this.request('/api/health');
  }
  getDashboard() {
    return this.request('/api/dashboard');
  }
  getReports() {
    return this.request('/api/reports');
  }
  getAiDashboard() {
    return this.request('/api/ai/dashboard');
  }
  getAutomation() {
    return this.request('/api/automation');
  }
  runAutomationTask(taskId: string) {
    return this.request(`/api/automation/tasks/${encodeURIComponent(taskId)}/run`, { method: 'POST' });
  }

  // Leads CRM & Prospecção
  listLeads(params: { search?: string; status?: string; niche?: string; city?: string } = {}) {
    const qs = new URLSearchParams();
    if (params.search) qs.set('q', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.niche) qs.set('niche', params.niche);
    if (params.city) qs.set('city', params.city);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(`/api/leads${suffix}`);
  }
  createLead(data: Record<string, unknown>) {
    return this.request('/api/leads', { method: 'POST', body: data });
  }
  updateLead(id: string, data: Record<string, unknown>) {
    return this.request(`/api/leads/${encodeURIComponent(id)}`, { method: 'PATCH', body: data });
  }
  deleteLead(id: string) {
    return this.request(`/api/leads/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  recordLeadConsent(id: string, data: Record<string, unknown>) {
    return this.request(`/api/leads/${encodeURIComponent(id)}/consent`, { method: 'POST', body: data });
  }
  enrichLeadBrand(id: string, data: Record<string, unknown> = {}) {
    return this.request(`/api/leads/${encodeURIComponent(id)}/enrich-brand`, { method: 'POST', body: data });
  }
  inspectBrandPublic(data: Record<string, unknown>) {
    return this.request('/api/prospecting/inspect-brand', { method: 'POST', body: data });
  }
  getProspectingHistory() {
    return this.request('/api/prospecting/history');
  }
  createProspectingJob(data: Record<string, unknown>) {
    return this.request('/api/prospecting/jobs', { method: 'POST', body: data });
  }
  getProspectingJob(jobId: string) {
    return this.request(`/api/prospecting/jobs/${encodeURIComponent(jobId)}`);
  }
  importProspectingCandidates(data: Record<string, unknown>) {
    return this.request('/api/prospecting/import', { method: 'POST', body: data });
  }

  // Templates & Demonstrações / Catálogos IA
  listTemplates() {
    return this.request('/api/templates');
  }
  createTemplate(data: Record<string, unknown>) {
    return this.request('/api/templates', { method: 'POST', body: data });
  }
  updateTemplate(id: string, data: Record<string, unknown>) {
    return this.request(`/api/templates/${encodeURIComponent(id)}`, { method: 'PATCH', body: data });
  }
  listDemos() {
    return this.request('/api/demos');
  }
  generateDemo(data: Record<string, unknown>) {
    return this.request('/api/demos/generate', { method: 'POST', body: data });
  }
  generateAiCatalogDemo(data: Record<string, unknown>) {
    return this.request('/api/demos/generate-ai-catalog', { method: 'POST', body: data });
  }
  updateDemo(id: string, data: Record<string, unknown>) {
    return this.request(`/api/demos/${encodeURIComponent(id)}`, { method: 'PATCH', body: data });
  }

  // Comercial, Propostas, Pedidos, Clientes & Financeiro
  getCommerce() {
    return this.request('/api/commerce');
  }
  createProposal(data: Record<string, unknown>) {
    return this.request('/api/proposals', { method: 'POST', body: data });
  }
  createOrderFromProposal(proposalId: string) {
    return this.request('/api/orders/from-proposal', {
      method: 'POST',
      body: { proposal_id: proposalId },
    });
  }

  // Hospedagem & Chamados
  listHosting() {
    return this.request('/api/hosting');
  }
  createTicket(data: Record<string, unknown>) {
    return this.request('/api/tickets', { method: 'POST', body: data });
  }

  // Biblioteca de mídia e envio WhatsApp multimídia
  listMedia(params: { q?: string; category?: string; limit?: number } = {}) {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.category) qs.set('category', params.category);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(`/api/media${suffix}`);
  }
  uploadMedia(data: Record<string, unknown>) {
    return this.request('/api/media/upload', { method: 'POST', body: data, timeout: 60_000 });
  }
  getMedia(id: string) {
    return this.request(`/api/media/${encodeURIComponent(id)}`);
  }
  attachMedia(id: string, data: Record<string, unknown>) {
    return this.request(`/api/media/${encodeURIComponent(id)}/attach`, { method: 'PATCH', body: data });
  }
  deleteMedia(id: string) {
    return this.request(`/api/media/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  // Conversas, WhatsApp, Follow-ups & Handoffs
  listConversations(filter?: string) {
    const suffix = filter ? `?filter=${encodeURIComponent(filter)}` : '';
    return this.request(`/api/conversations${suffix}`);
  }
  getConversationMessages(conversationId: string) {
    return this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages`);
  }
  sendConversationMessage(conversationId: string, data: Record<string, unknown>) {
    return this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      body: data,
    });
  }
  updateConversationStatus(conversationId: string, data: Record<string, unknown>) {
    return this.request(`/api/conversations/${encodeURIComponent(conversationId)}/status`, {
      method: 'PATCH',
      body: data,
    });
  }
  listWhatsAppConnections() {
    return this.request('/api/whatsapp/connections');
  }
  listFollowUps() {
    return this.request('/api/follow-ups');
  }
  createFollowUp(data: Record<string, unknown>) {
    return this.request('/api/follow-ups', { method: 'POST', body: data });
  }
  listHandoffs() {
    return this.request('/api/handoffs');
  }
}

export const erpClient = new ErpClient();