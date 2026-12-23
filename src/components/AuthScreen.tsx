import React, { useEffect, useState } from 'react';
import { ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { UserProfile } from '../types/domain';

interface AuthScreenProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
}

type Mode = 'login' | 'bootstrap' | 'recover';

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<Mode>('login');
  const [initialized, setInitialized] = useState<boolean>(true);
  const [passcodeRequired, setPasscodeRequired] = useState(false);
  const [databaseMode, setDatabaseMode] = useState<string>('local_persistente');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest<{
      initialized: boolean;
      bootstrap_passcode_required: boolean;
      database_mode: string;
    }>('/api/auth/status')
      .then((res) => {
        if (!active) return;
        setInitialized(res.initialized);
        setPasscodeRequired(res.bootstrap_passcode_required);
        setDatabaseMode(res.database_mode);
        setMode(res.initialized ? 'login' : 'bootstrap');
      })
      .catch(() => {
        if (!active) return;
        setError('Não foi possível consultar o status do servidor.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      if (mode === 'bootstrap') {
        const res = await apiRequest<{ token: string; user: UserProfile }>(
          '/api/auth/bootstrap',
          {
            method: 'POST',
            body: JSON.stringify({
              full_name: fullName,
              email,
              password,
              ...(passcode ? { passcode } : {}),
            }),
          },
        );
        onAuthenticated(res.token, res.user);
      } else if (mode === 'login') {
        const res = await apiRequest<{ token: string; user: UserProfile }>(
          '/api/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          },
        );
        onAuthenticated(res.token, res.user);
      } else {
        const res = await apiRequest<{ message: string }>('/api/auth/recover', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setFeedback(res.message);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao autenticar.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#08090C] text-[#E6E9F0] grid lg:grid-cols-12">
      {/* Painel editorial à esquerda */}
      <div className="relative hidden lg:flex lg:col-span-7 flex-col justify-between p-12 overflow-hidden border-r border-white/[0.07]">
        <img
          src="/src/assets/images/auth_hero_workspace_1797982689967.jpg"
          alt="Estúdio executivo da Agência Digital IA"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#08090C] via-[#08090C]/70 to-[#08090C]/40" />

        <div className="relative z-10">
          <div className="font-display text-xl font-semibold tracking-tight text-white">
            Agência Digital IA
          </div>
        </div>

        <div className="relative z-10 max-w-xl space-y-6">
          <h1
            className="font-display text-4xl xl:text-5xl font-semibold leading-[1.1] tracking-tight text-white"
            style={{ textWrap: 'balance' }}
          >
            Prospecção, sites demonstrativos e vendas em uma única operação.
          </h1>
          <p className="text-[15px] leading-relaxed text-slate-300 max-w-lg">
            Plataforma comercial preparada para Supabase PostgreSQL, atendimento autorizado via WhatsApp Cloud API, IA com provedores intercambiáveis e publicação orientada para Hostinger.
          </p>
          <div className="grid grid-cols-3 gap-6 pt-6 border-t border-white/[0.12] text-sm">
            <div>
              <div className="font-mono tabular-nums text-xl font-semibold text-white">16</div>
              <div className="text-xs text-slate-400 mt-1">Nichos com templates</div>
            </div>
            <div>
              <div className="font-mono tabular-nums text-xl font-semibold text-white">26</div>
              <div className="text-xs text-slate-400 mt-1">Tabelas SQL com RLS</div>
            </div>
            <div>
              <div className="font-mono tabular-nums text-xl font-semibold text-white">R$ 250</div>
              <div className="text-xs text-slate-400 mt-1">Implantação inicial</div>
            </div>
          </div>
        </div>
      </div>

      {/* Formulário de autenticação */}
      <div className="lg:col-span-5 flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-16">
        <div className="w-full max-w-sm mx-auto space-y-8">
          <div className="lg:hidden font-display text-xl font-semibold tracking-tight text-white">
            Agência Digital IA
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-[#6D85FF]" />
              <span>
                {mode === 'bootstrap'
                  ? 'Primeiro acesso · Conta administradora'
                  : mode === 'recover'
                    ? 'Recuperação de acesso'
                    : 'Acesso restrito'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{databaseMode === 'supabase' ? 'Supabase' : 'Persistência local'}</span>
            </div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-white">
              {mode === 'bootstrap'
                ? 'Criar administrador inicial'
                : mode === 'recover'
                  ? 'Recuperar senha'
                  : 'Entrar na plataforma'}
            </h2>
            <p className="text-sm text-slate-400">
              {mode === 'bootstrap'
                ? 'Configure seu acesso principal para liberar o painel comercial e registrar as permissões.'
                : mode === 'recover'
                  ? 'Informe seu e-mail cadastrado para registrar a solicitação de recuperação.'
                  : 'Informe suas credenciais para continuar a operação.'}
            </p>
          </div>

          {loading ? (
            <div className="space-y-3">
              <div className="h-11 rounded-lg bg-white/[0.04] animate-pulse" />
              <div className="h-11 rounded-lg bg-white/[0.04] animate-pulse" />
              <div className="h-11 rounded-lg bg-white/[0.06] animate-pulse" />
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'bootstrap' && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300" htmlFor="auth-name">
                    Nome completo
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ex.: Carlos Silva"
                    className="w-full h-11 px-3.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#4F6BFF] transition-colors"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300" htmlFor="auth-email">
                  E-mail
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@suaagencia.com.br"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#4F6BFF] transition-colors"
                />
              </div>

              {mode !== 'recover' && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300" htmlFor="auth-password">
                    Senha
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={mode === 'bootstrap' ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'bootstrap' ? 'Mínimo de 8 caracteres' : 'Sua senha'}
                    className="w-full h-11 px-3.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#4F6BFF] transition-colors"
                  />
                </div>
              )}

              {mode === 'bootstrap' && passcodeRequired && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300" htmlFor="auth-passcode">
                    Código de inicialização
                  </label>
                  <input
                    id="auth-passcode"
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="ADMIN_BOOTSTRAP_PASSCODE"
                    className="w-full h-11 px-3.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#4F6BFF] transition-colors"
                  />
                </div>
              )}

              {error && (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3.5 py-2.5">
                  {error}
                </div>
              )}

              {feedback && (
                <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3.5 py-2.5">
                  {feedback}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 px-4 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                {submitting
                  ? 'Processando...'
                  : mode === 'bootstrap'
                    ? 'Criar conta e entrar'
                    : mode === 'recover'
                      ? 'Solicitar recuperação'
                      : 'Entrar'}
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
          )}

          {!loading && initialized && (
            <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-white/[0.07]">
              {mode === 'login' ? (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setFeedback(null);
                    setMode('recover');
                  }}
                  className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Esqueci minha senha
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setFeedback(null);
                    setMode('login');
                  }}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Voltar ao login
                </button>
              )}
              <span>America/Sao_Paulo</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
