import React, { useEffect, useState } from 'react';
import { Globe, Plus, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateBR } from '../lib/formatters';
import type { HostingSite, SupportTicket } from '../types/domain';

export const HostingView: React.FC = () => {
  const [sites, setSites] = useState<HostingSite[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [sftpConfigured, setSftpConfigured] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    site_name: '',
    client_name: '',
    hostname: '',
    domain_type: 'principal' as HostingSite['domain_type'],
    deploy_mode: 'manual' as HostingSite['deploy_mode'],
    remote_path: '/public_html/',
  });

  const loadData = () => {
    apiRequest<{ sites: HostingSite[]; tickets: SupportTicket[]; sftp_configured: boolean }>('/api/hosting')
      .then((res) => {
        setSites(res.sites);
        setTickets(res.tickets);
        setSftpConfigured(res.sftp_configured);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro ao carregar hospedagem.'));
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/hosting', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setForm({ site_name: '', client_name: '', hostname: '', domain_type: 'principal', deploy_mode: 'manual', remote_path: '/public_html/' });
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar site.');
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
          Hospedagem e gestão de sites
        </h1>
        <p className="text-sm text-slate-400">
          Adaptador preparado para Hostinger (SFTP/FTP quando disponível ou implantação manual assistida), controle de SSL, DNS, backups e isolamento por cliente.
        </p>
      </div>

      <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07] text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#6D85FF]" />
          <span>
            SFTP Hostinger:{' '}
            <strong className={sftpConfigured ? 'text-emerald-400' : 'text-amber-300'}>
              {sftpConfigured ? 'Configurado no servidor' : 'Modo manual ativo (configure HOSTINGER_SFTP_* se disponível)'}
            </strong>
          </span>
        </div>
        <span className="text-slate-500">Aponte registros A/CNAME no painel DNS antes de ativar SSL.</span>
      </div>

      {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">{error}</div>}

      <form onSubmit={handleCreate} className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
        <h2 className="font-display text-base font-semibold text-white">Registrar domínio ou subdomínio</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <input required placeholder="Nome do site" value={form.site_name} onChange={(e) => setForm({ ...form, site_name: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white" />
          <input required placeholder="Cliente" value={form.client_name} onChange={(e) => setForm({ ...form, client_name: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white" />
          <input required placeholder="Domínio (ex.: empresa.com.br)" value={form.hostname} onChange={(e) => setForm({ ...form, hostname: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white" />
          <select value={form.domain_type} onChange={(e) => setForm({ ...form, domain_type: e.target.value as HostingSite['domain_type'] })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white">
            <option value="principal">Domínio principal</option>
            <option value="subdominio">Subdomínio</option>
            <option value="demonstracao">Demonstração temporária</option>
          </select>
          <select value={form.deploy_mode} onChange={(e) => setForm({ ...form, deploy_mode: e.target.value as HostingSite['deploy_mode'] })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white">
            <option value="manual">Implantação manual</option>
            <option value="sftp">SFTP (quando disponível)</option>
            <option value="ftp">FTP</option>
          </select>
          <input placeholder="Pasta remota" value={form.remote_path} onChange={(e) => setForm({ ...form, remote_path: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-white" />
        </div>
        <div className="flex justify-end">
          <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer">
            <Plus className="w-4 h-4" />
            Adicionar site
          </button>
        </div>
      </form>

      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-[#6D85FF]" />
          <h2 className="font-display text-base font-semibold text-white">Sites administrados</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                <th className="pb-2.5 font-medium">Site · Cliente</th>
                <th className="pb-2.5 font-medium">Domínio</th>
                <th className="pb-2.5 font-medium">SSL · DNS</th>
                <th className="pb-2.5 font-medium">Último backup</th>
                <th className="pb-2.5 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {sites.map((s) => (
                <tr key={s.id}>
                  <td className="py-3 pr-3">
                    <div className="font-medium text-white text-xs">{s.site_name}</div>
                    <div className="text-[11px] text-slate-500">{s.client_name} · {s.deploy_mode}</div>
                  </td>
                  <td className="py-3 pr-3 font-mono text-xs text-slate-300">{s.hostname}</td>
                  <td className="py-3 pr-3 text-xs">
                    <span className={s.ssl_status === 'ativo' ? 'text-emerald-400' : 'text-amber-300'}>SSL {s.ssl_status}</span>
                    <span className="mx-1.5 text-slate-600">·</span>
                    <span className={s.dns_verified ? 'text-emerald-400' : 'text-slate-400'}>DNS {s.dns_verified ? 'verificado' : 'pendente'}</span>
                  </td>
                  <td className="py-3 pr-3 font-mono tabular-nums text-xs text-slate-400">{formatDateBR(s.last_backup_at)}</td>
                  <td className="py-3 text-right space-x-3 text-xs">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/hosting/${s.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ action: 'registrar_deploy', ssl_status: 'ativo', dns_verified: true }),
                        });
                        loadData();
                      }}
                      className="text-[#8EA2FF] hover:text-white cursor-pointer"
                    >
                      Publicar
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/hosting/${s.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ action: 'registrar_backup' }),
                        });
                        loadData();
                      }}
                      className="text-slate-300 hover:text-white cursor-pointer"
                    >
                      Backup
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-3">
        <h2 className="font-display text-base font-semibold text-white">Manutenção e chamados</h2>
        <div className="divide-y divide-white/[0.05]">
          {tickets.map((t) => (
            <div key={t.id} className="py-3 flex items-center justify-between text-xs gap-4">
              <div>
                <div className="font-medium text-slate-200">{t.subject}</div>
                <div className="text-slate-500">{t.client_name} · prioridade {t.priority}</div>
              </div>
              <span className="text-slate-300">{t.status}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
