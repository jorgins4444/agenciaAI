import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BrainCircuit,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Compass,
  CreditCard,
  Globe,
  LayoutDashboard,
  LayoutTemplate,
  LogOut,
  Menu,
  MessageSquare,
  MessagesSquare,
  MonitorPlay,
  Settings,
  ShoppingBag,
  Users,
  UserCheck,
  X,
} from 'lucide-react';
import { formatDateBR } from '../lib/formatters';
import type { ActivityLog, NavSectionId, UserProfile } from '../types/domain';

interface NavItem {
  id: NavSectionId;
  label: string;
  icon: React.FC<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Visão geral', icon: LayoutDashboard },
  { id: 'prospecting', label: 'Prospecção', icon: Compass },
  { id: 'leads', label: 'Leads', icon: Users },
  { id: 'demos', label: 'Demonstrações', icon: MonitorPlay },
  { id: 'templates', label: 'Biblioteca de sites', icon: LayoutTemplate },
  { id: 'ai_center', label: 'Central de IA', icon: BrainCircuit },
  { id: 'whatsapp', label: 'WhatsApp', icon: MessageSquare },
  { id: 'conversations', label: 'Conversas', icon: MessagesSquare },
  { id: 'negotiations', label: 'Negociações', icon: Briefcase },
  { id: 'clients', label: 'Clientes', icon: UserCheck },
  { id: 'sales', label: 'Vendas', icon: ShoppingBag },
  { id: 'payments', label: 'Pagamentos', icon: CreditCard },
  { id: 'hosting', label: 'Hospedagem', icon: Globe },
  { id: 'reports', label: 'Relatórios', icon: BarChart3 },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

interface AppShellProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  user: UserProfile;
  notifications: ActivityLog[];
  onLogout: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeSection,
  onSelectSection,
  user,
  notifications,
  onLogout,
  children,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const activeItem = NAV_ITEMS.find((i) => i.id === activeSection) || NAV_ITEMS[0];

  const renderNav = (onAfterClick?: () => void) => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Menu principal">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const isActive = item.id === activeSection;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              onSelectSection(item.id);
              onAfterClick?.();
            }}
            title={collapsed ? item.label : undefined}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              isActive
                ? 'bg-[#4F6BFF]/14 text-white'
                : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#6D85FF]' : 'text-slate-500'}`} />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen w-full bg-[#08090C] text-[#E6E9F0] flex">
      {/* Sidebar desktop */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r border-white/[0.07] bg-[#0B0D12] transition-[width] duration-200 sticky top-0 h-screen ${
          collapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-white/[0.07]">
          {!collapsed && (
            <span className="font-display text-[15px] font-semibold tracking-tight text-white whitespace-nowrap">
              Agência Digital IA
            </span>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer ml-auto"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {renderNav()}

        <div className="p-3 border-t border-white/[0.07]">
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Sair</span>}
          </button>
        </div>
      </aside>

      {/* Drawer mobile */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-[#0B0D12] border-r border-white/[0.08] flex flex-col h-full">
            <div className="h-16 px-4 flex items-center justify-between border-b border-white/[0.07]">
              <span className="font-display text-[15px] font-semibold text-white">Agência Digital IA</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Fechar menu"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = item.id === activeSection;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectSection(item.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      isActive ? 'bg-[#4F6BFF]/14 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Área principal */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 border-b border-white/[0.07] bg-[#08090C]/90 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Abrir menu"
              className="lg:hidden w-10 h-10 rounded-lg flex items-center justify-center text-slate-300 hover:bg-white/[0.05] shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 truncate">
              <span className="text-xs text-slate-500 hidden sm:inline">Agência Digital IA</span>
              <span className="text-xs text-slate-600 mx-2 hidden sm:inline">/</span>
              <span className="font-display text-sm sm:text-base font-semibold text-white whitespace-nowrap">
                {activeItem.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Notificações */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Notificações"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-xl bg-[#11151E] border border-white/[0.09] shadow-2xl p-4 space-y-3 z-50">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">Atividades recentes</span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      Fechar
                    </button>
                  </div>
                  <div className="divide-y divide-white/[0.06] max-h-72 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="py-4 text-xs text-slate-500">Nenhuma atividade registrada.</p>
                    ) : (
                      notifications.slice(0, 6).map((act) => (
                        <div key={act.id} className="py-2.5 space-y-0.5">
                          <div className="text-xs text-slate-200 leading-snug">{act.description}</div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {formatDateBR(act.created_at, true)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onSelectSection('settings')}
              aria-label="Configurações"
              className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* Perfil */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2.5 pl-2 pr-3 py-1.5 rounded-lg hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap"
              >
                <div className="w-7 h-7 rounded-md bg-[#4F6BFF]/20 text-[#8EA2FF] flex items-center justify-center text-xs font-semibold">
                  {user.full_name.slice(0, 1).toUpperCase()}
                </div>
                <span className="hidden sm:inline text-xs font-medium text-slate-200 max-w-[140px] truncate">
                  {user.full_name}
                </span>
              </button>
              {profileOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-xl bg-[#11151E] border border-white/[0.09] shadow-2xl p-3 space-y-2 z-50">
                  <div className="px-2 py-1.5 border-b border-white/[0.06]">
                    <div className="text-xs font-semibold text-white truncate">{user.full_name}</div>
                    <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
                    <div className="text-[11px] text-slate-500 mt-1 capitalize">{user.role.replace('_', ' ')}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onSelectSection('reports');
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-slate-300 hover:bg-white/[0.05] cursor-pointer"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    Relatórios e custos
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onLogout();
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Encerrar sessão
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
