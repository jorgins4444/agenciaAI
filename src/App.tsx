/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AiCenterView } from './components/AiCenterView';
import { MeuNegocioPortal } from './components/MeuNegocioPortal';
import { AppShell } from './components/AppShell';
import { AuthScreen } from './components/AuthScreen';
import { CommerceView } from './components/CommerceView';
import { ConversationsView } from './components/ConversationsView';
import { DemosView } from './components/DemosView';
import { HostingView } from './components/HostingView';
import { LeadsCrmView } from './components/LeadsCrmView';
import { OverviewView } from './components/OverviewView';
import { ProspectingView } from './components/ProspectingView';
import { PublicDemoView } from './components/PublicDemoView';
import { ReportsView, SettingsView } from './components/ReportsAndSettingsView';
import { TemplatesView } from './components/TemplatesView';
import { apiRequest, setAuthToken } from './lib/api';
import type { Conversation, DashboardPayload, NavSectionId, UserProfile } from './types/domain';

function detectDemoSlug(): string | null {
  if (typeof window === 'undefined') return null;
  const decodedPath = (() => {
    try {
      return decodeURIComponent(window.location.pathname);
    } catch {
      return window.location.pathname;
    }
  })();
  const match = decodedPath.match(/^\/(?:demonstracao|demonstração|demo)\/([a-z0-9-]+)\/?$/i);
  return match ? match[1] : null;
}

function AgenciaAdminApp() {
  const [publicDemoSlug, setPublicDemoSlug] = useState<string | null>(() => detectDemoSlug());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(() => !detectDemoSlug());
  const [activeSection, setActiveSection] = useState<NavSectionId>('overview');
  const [pendingConversation, setPendingConversation] = useState<Conversation | null>(null);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardRefreshing, setDashboardRefreshing] = useState(false);
  const [dashboardUpdatedAt, setDashboardUpdatedAt] = useState<Date | null>(null);
  const dashboardInFlightRef = useRef(false);
  const hasDashboardRef = useRef(false);

  useEffect(() => {
    hasDashboardRef.current = Boolean(dashboard);
  }, [dashboard]);

  useEffect(() => {
    if (publicDemoSlug) {
      setAuthChecking(false);
      return;
    }
    let active = true;
    apiRequest<{ user: UserProfile; token?: string }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        if (res.token) setAuthToken(res.token);
        setUser(res.user);
      })
      .catch(() => {
        if (!active) return;
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, [publicDemoSlug]);

  const fetchDashboard = useCallback(
    (opts?: { silent?: boolean; force?: boolean }) => {
      if (!user || dashboardInFlightRef.current) return;
      const silent = opts?.silent ?? hasDashboardRef.current;
      dashboardInFlightRef.current = true;
      if (!silent) {
        setDashboardLoading(true);
      } else {
        setDashboardRefreshing(true);
      }
      const endpoint = opts?.force ? '/api/dashboard?fresh=1' : '/api/dashboard';
      apiRequest<DashboardPayload>(endpoint)
        .then((payload) => {
          setDashboard(payload);
          setDashboardUpdatedAt(new Date());
        })
        .catch(() => {})
        .finally(() => {
          dashboardInFlightRef.current = false;
          setDashboardLoading(false);
          setDashboardRefreshing(false);
        });
    },
    [user],
  );

  const loadDashboard = useCallback(() => {
    fetchDashboard({ silent: true, force: true });
  }, [fetchDashboard]);

  // Carga inicial + atualização ao voltar para a visão geral
  useEffect(() => {
    if (!user) return;
    if (activeSection === 'overview' || !hasDashboardRef.current) {
      fetchDashboard({ silent: hasDashboardRef.current });
    }
  }, [user, activeSection, fetchDashboard]);

  // Atualização em tempo real do Panorama comercial (polling silencioso a cada 5s + foco/visibilidade)
  useEffect(() => {
    if (!user || activeSection !== 'overview') return;

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchDashboard({ silent: true });
      }
    }, 5000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        fetchDashboard({ silent: true });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [user, activeSection, fetchDashboard]);

  // Mantém a sincronização com o Bridge WhatsApp externo ativa mesmo navegando entre telas
  useEffect(() => {
    if (!user) return;
    const syncExternalBridge = () => {
      if (document.visibilityState !== 'visible') return;
      apiRequest('/api/integrations/whatsapp/bridges').catch(() => {});
    };
    const timer = window.setInterval(syncExternalBridge, 30000);
    document.addEventListener('visibilitychange', syncExternalBridge);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', syncExternalBridge);
    };
  }, [user]);

  const handleOpenPublicDemo = (slug: string, publicUrl?: string) => {
    let targetPath = `/demonstracao/${slug}`;
    if (publicUrl) {
      if (publicUrl.startsWith('/')) {
        targetPath = publicUrl;
      } else {
        try {
          const parsed = new URL(publicUrl);
          if (parsed.origin === window.location.origin) {
            targetPath = parsed.pathname;
          } else {
            targetPath = parsed.pathname || `/demonstracao/${slug}`;
          }
        } catch {
          targetPath = `/demonstracao/${slug}`;
        }
      }
    }
    window.history.pushState({}, '', targetPath);
    setPublicDemoSlug(slug);
  };

  const handleExitPublicDemo = () => {
    window.history.pushState({}, '', '/');
    setPublicDemoSlug(null);
  };

  const handleOpenConversation = useCallback((conversation: Conversation) => {
    try {
      window.sessionStorage.setItem('agencia_wa_tab_conversations', 'inbox');
      window.sessionStorage.setItem('agencia_wa_active_conv_conversations', conversation.id);
    } catch {
      // ignora sessionStorage indisponível
    }
    setPendingConversation(conversation);
    setActiveSection('conversations');
  }, []);

  if (publicDemoSlug) {
    return <PublicDemoView slug={publicDemoSlug} onExit={handleExitPublicDemo} />;
  }

  if (authChecking) {
    return (
      <div className="min-h-screen w-full bg-[#08090C] text-[#E6E9F0] flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="font-display text-lg font-semibold tracking-tight text-white">
            Agência Digital IA
          </div>
          <p className="text-sm text-slate-400">Verificando sessão...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(token, nextUser) => {
          setAuthToken(token);
          setUser(nextUser);
        }}
      />
    );
  }

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignora falha de logout
    }
    setAuthToken(null);
    setUser(null);
    setDashboard(null);
    setDashboardUpdatedAt(null);
  };

  const renderContent = () => {
    switch (activeSection) {
      case 'overview':
        return (
          <OverviewView
            data={dashboard}
            loading={dashboardLoading}
            refreshing={dashboardRefreshing}
            lastUpdatedAt={dashboardUpdatedAt}
            onRefresh={loadDashboard}
            onNavigate={setActiveSection}
          />
        );
      case 'prospecting':
        return <ProspectingView onDataChanged={loadDashboard} />;
      case 'leads':
        return (
          <LeadsCrmView
            onDataChanged={loadDashboard}
            onOpenConversation={handleOpenConversation}
          />
        );
      case 'negotiations':
        return (
          <LeadsCrmView
            onDataChanged={loadDashboard}
            defaultFilterStatus="em_negociacao"
            heading="Negociações em andamento"
            onOpenConversation={handleOpenConversation}
          />
        );
      case 'demos':
        return (
          <DemosView
            onOpenPublicDemo={handleOpenPublicDemo}
            onDataChanged={loadDashboard}
          />
        );
      case 'templates':
        return <TemplatesView />;
      case 'ai_center':
        return <AiCenterView />;
      case 'whatsapp':
        return <ConversationsView key="whatsapp" mode="whatsapp" onNavigate={setActiveSection} />;
      case 'conversations':
        return (
          <ConversationsView
            key="conversations"
            mode="conversations"
            onNavigate={setActiveSection}
            initialConversation={pendingConversation}
            onInitialConversationConsumed={() => setPendingConversation(null)}
          />
        );
      case 'clients':
        return <CommerceView section="clients" onDataChanged={loadDashboard} />;
      case 'sales':
        return <CommerceView section="sales" onDataChanged={loadDashboard} />;
      case 'payments':
        return <CommerceView section="payments" onDataChanged={loadDashboard} />;
      case 'hosting':
        return <HostingView />;
      case 'reports':
        return <ReportsView />;
      case 'settings':
        return <SettingsView />;
      default:
        return (
          <OverviewView
            data={dashboard}
            loading={dashboardLoading}
            refreshing={dashboardRefreshing}
            lastUpdatedAt={dashboardUpdatedAt}
            onRefresh={loadDashboard}
            onNavigate={setActiveSection}
          />
        );
    }
  };

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      user={user}
      notifications={dashboard?.recent_activities || []}
      onLogout={handleLogout}
    >
      {renderContent()}
    </AppShell>
  );
}

export default function App() {
  const isMeuNegocioPortal = typeof window !== 'undefined' && /^\\/meu-negocio(?:\\/|$)/.test(window.location.pathname);
  return isMeuNegocioPortal ? <MeuNegocioPortal /> : <AgenciaAdminApp />;
}
