/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { AiCenterView } from './components/AiCenterView';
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
import type { DashboardPayload, NavSectionId, UserProfile } from './types/domain';

function detectDemoSlug(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/demo\/([a-z0-9-]+)\/?$/i);
  return match ? match[1] : null;
}

export default function App() {
  const [publicDemoSlug, setPublicDemoSlug] = useState<string | null>(() => detectDemoSlug());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(() => !detectDemoSlug());
  const [activeSection, setActiveSection] = useState<NavSectionId>('overview');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);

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

  const loadDashboard = useCallback(() => {
    if (!user) return;
    setDashboardLoading(true);
    apiRequest<DashboardPayload>('/api/dashboard')
      .then(setDashboard)
      .catch(() => {})
      .finally(() => setDashboardLoading(false));
  }, [user]);

  useEffect(() => {
    if (user) {
      loadDashboard();
    }
  }, [user, loadDashboard]);

  const handleOpenPublicDemo = (slug: string) => {
    window.history.pushState({}, '', `/demo/${slug}`);
    setPublicDemoSlug(slug);
  };

  const handleExitPublicDemo = () => {
    window.history.pushState({}, '', '/');
    setPublicDemoSlug(null);
  };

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
  };

  const renderContent = () => {
    switch (activeSection) {
      case 'overview':
        return (
          <OverviewView
            data={dashboard}
            loading={dashboardLoading}
            onNavigate={setActiveSection}
          />
        );
      case 'prospecting':
        return <ProspectingView onDataChanged={loadDashboard} />;
      case 'leads':
        return <LeadsCrmView onDataChanged={loadDashboard} />;
      case 'negotiations':
        return (
          <LeadsCrmView
            onDataChanged={loadDashboard}
            defaultFilterStatus="em_negociacao"
            heading="Negociações em andamento"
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
        return <ConversationsView mode="whatsapp" />;
      case 'conversations':
        return <ConversationsView mode="conversations" />;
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
