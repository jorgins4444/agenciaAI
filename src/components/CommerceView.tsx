import React, { useEffect, useState } from 'react';
import { Plus, Receipt } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBRL, formatDateBR } from '../lib/formatters';
import type { Client, Lead, Order, Payment, Proposal } from '../types/domain';

interface CommerceViewProps {
  section: 'sales' | 'payments' | 'clients';
  onDataChanged: () => void;
}

export const CommerceView: React.FC<CommerceViewProps> = ({ section, onDataChanged }) => {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [form, setForm] = useState({
    lead_id: '',
    title: 'Implantação de site profissional',
    setup_fee: 250,
    hosting_fee: 39.9,
    domain_fee: 40,
    maintenance_fee: 0,
  });

  const loadData = () => {
    Promise.all([
      apiRequest<{ proposals: Proposal[]; orders: Order[]; payments: Payment[]; clients: Client[] }>('/api/commerce'),
      apiRequest<{ leads: Lead[] }>('/api/leads'),
    ])
      .then(([c, l]) => {
        setProposals(c.proposals);
        setOrders(c.orders);
        setPayments(c.payments);
        setClients(c.clients);
        setLeads(l.leads);
        if (!form.lead_id && l.leads.length > 0) {
          setForm((prev) => ({ ...prev, lead_id: l.leads[0].id }));
        }
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro ao carregar dados comerciais.'));
  };

  useEffect(() => {
    loadData();
  }, []);

  const createProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/proposals', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: form.lead_id,
          title: form.title,
          setup_fee: Number(form.setup_fee),
          hosting_fee: Number(form.hosting_fee),
          domain_fee: Number(form.domain_fee),
          maintenance_fee: Number(form.maintenance_fee),
        }),
      });
      setFeedback('Proposta registrada e vinculada ao funil do lead.');
      loadData();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar proposta.');
    }
  };

  const generateOrder = async (proposalId: string) => {
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ order: Order }>('/api/orders/from-proposal', {
        method: 'POST',
        body: JSON.stringify({ proposal_id: proposalId }),
      });
      setFeedback(`Pedido ${res.order.order_number} criado. A confirmação depende do webhook assinado do gateway.`);
      loadData();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar pedido.');
    }
  };

  if (section === 'clients') {
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">Clientes</h1>
          <p className="text-sm text-slate-400">
            Empresas convertidas após confirmação de pagamento, com dados isolados e controle de implantação.
          </p>
        </div>
        <div className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-white/[0.07]">
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="px-4 py-3 font-medium">Nicho · Cidade</th>
                  <th className="px-4 py-3 font-medium">Contato</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Recorrência</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {clients.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3 font-medium text-white">{c.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-400">{c.niche} · {c.city}/{c.state}</td>
                    <td className="px-4 py-3 text-xs text-slate-300">{c.contact_name || '—'} · {c.email || '—'}</td>
                    <td className="px-4 py-3 text-xs text-emerald-400">{c.status}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-200">{formatBRL(c.monthly_fee)}/mês</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
          {section === 'payments' ? 'Pagamentos e comprovantes' : 'Vendas, propostas e pedidos'}
        </h1>
        <p className="text-sm text-slate-400">
          Fluxo seguro: proposta → pedido → checkout → confirmação via webhook HMAC idempotente → cadastro de cliente → implantação.
        </p>
      </div>

      {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">{error}</div>}
      {feedback && <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">{feedback}</div>}

      {section === 'sales' && (
        <>
          <form onSubmit={createProposal} className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <h2 className="font-display text-base font-semibold text-white">Nova proposta comercial</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <select value={form.lead_id} onChange={(e) => setForm({ ...form, lead_id: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white">
                {leads.map((l) => <option key={l.id} value={l.id}>{l.company_name}</option>)}
              </select>
              <input required placeholder="Título da proposta" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white" />
              <div className="flex items-center justify-between px-3 rounded-lg bg-[#131720] border border-white/[0.06] font-mono tabular-nums text-white">
                <span className="text-slate-400">Total inicial:</span>
                <span>{formatBRL(Number(form.setup_fee) + Number(form.hosting_fee) + Number(form.domain_fee) + Number(form.maintenance_fee))}</span>
              </div>
              <input type="number" step="0.01" placeholder="Implantação" value={form.setup_fee} onChange={(e) => setForm({ ...form, setup_fee: Number(e.target.value) })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
              <input type="number" step="0.01" placeholder="Hospedagem" value={form.hosting_fee} onChange={(e) => setForm({ ...form, hosting_fee: Number(e.target.value) })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
              <input type="number" step="0.01" placeholder="Domínio" value={form.domain_fee} onChange={(e) => setForm({ ...form, domain_fee: Number(e.target.value) })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
            </div>
            <div className="flex justify-end">
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer">
                <Plus className="w-4 h-4" />
                Registrar proposta
              </button>
            </div>
          </form>

          <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <h2 className="font-display text-base font-semibold text-white">Propostas emitidas</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                    <th className="pb-2.5 font-medium">Cliente</th>
                    <th className="pb-2.5 font-medium">Implantação · Hosp. · Dom.</th>
                    <th className="pb-2.5 font-medium">Status</th>
                    <th className="pb-2.5 font-medium text-right">Total</th>
                    <th className="pb-2.5 font-medium text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {proposals.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 pr-3 font-medium text-white">{p.lead_name}</td>
                      <td className="py-3 pr-3 font-mono tabular-nums text-xs text-slate-400">
                        {formatBRL(p.setup_fee)} · {formatBRL(p.hosting_fee)} · {formatBRL(p.domain_fee)}
                      </td>
                      <td className="py-3 pr-3 text-xs text-slate-300">{p.status}</td>
                      <td className="py-3 pr-3 text-right font-mono tabular-nums text-xs text-white">{formatBRL(p.total_initial)}</td>
                      <td className="py-3 text-right">
                        {p.status !== 'aceita' ? (
                          <button type="button" onClick={() => generateOrder(p.id)} className="text-xs text-[#8EA2FF] hover:text-white cursor-pointer">
                            Gerar pedido
                          </button>
                        ) : (
                          <span className="text-xs text-slate-500">Convertida</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Pedidos */}
      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
        <h2 className="font-display text-base font-semibold text-white">Pedidos e checkout</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                <th className="pb-2.5 font-medium">Pedido</th>
                <th className="pb-2.5 font-medium">Empresa</th>
                <th className="pb-2.5 font-medium">Status</th>
                <th className="pb-2.5 font-medium text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="py-3 pr-3 font-mono tabular-nums text-xs text-white">{o.order_number}</td>
                  <td className="py-3 pr-3 text-xs text-slate-200">{o.lead_name}</td>
                  <td className={`py-3 pr-3 text-xs ${o.status === 'pago' ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {o.status.replace('_', ' ')}
                  </td>
                  <td className="py-3 text-right font-mono tabular-nums text-xs text-white">{formatBRL(o.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pagamentos confirmados */}
      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#6D85FF]" />
            <h2 className="font-display text-base font-semibold text-white">Pagamentos e comprovantes internos</h2>
          </div>
          <span className="text-[11px] font-mono text-slate-500">POST /api/webhooks/payments</span>
        </div>
        <p className="text-xs text-slate-500">
          Nenhum pedido é marcado como pago por simples retorno do navegador. Somente webhooks com assinatura HMAC válida (<span className="font-mono">x-webhook-signature</span>) e chave de idempotência confirmam o recebimento.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                <th className="pb-2.5 font-medium">Comprovante</th>
                <th className="pb-2.5 font-medium">Pedido</th>
                <th className="pb-2.5 font-medium">Método</th>
                <th className="pb-2.5 font-medium">Confirmação</th>
                <th className="pb-2.5 font-medium text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 pr-3 font-mono text-xs text-white">{p.receipt_code}</td>
                  <td className="py-3 pr-3 font-mono text-xs text-slate-300">{p.order_number}</td>
                  <td className="py-3 pr-3 text-xs text-slate-400 uppercase">{p.method}</td>
                  <td className="py-3 pr-3 font-mono tabular-nums text-xs text-emerald-400">{formatDateBR(p.confirmed_at, true)}</td>
                  <td className="py-3 text-right font-mono tabular-nums text-xs text-white">{formatBRL(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
