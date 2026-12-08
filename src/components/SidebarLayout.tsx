import React, { useState } from 'react';
import {
  BarChart3,
  BellRing,
  Bot,
  Clock,
  Eye,
  Home,
  LogOut,
  Menu,
  Moon,
  PictureInPicture2,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { NavPageId } from '../types';

export type PrimarySectionId = 'dashboard' | 'monitoring' | 'breaks' | 'reports' | 'assistant' | 'profile';

export interface SimpleNavItem {
  id: PrimarySectionId;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  matches: NavPageId[];
}

export const SIMPLE_NAV_ITEMS: SimpleNavItem[] = [
  {
    id: 'dashboard',
    label: 'Home',
    subtitle: 'Overview & quick access',
    icon: Home,
    matches: ['dashboard'],
  },
  {
    id: 'monitoring',
    label: 'Eye Monitor',
    subtitle: 'Camera & blink tracker',
    icon: Eye,
    matches: ['monitoring', 'calibration'],
  },
  {
    id: 'breaks',
    label: 'Break & Comfort',
    subtitle: 'Break timer & clutter check',
    icon: Clock,
    matches: ['breaks', 'clutter'],
  },
  {
    id: 'reports',
    label: 'Insights & Reports',
    subtitle: 'Charts, weather & PDF',
    icon: BarChart3,
    matches: ['reports', 'digital-twin', 'detective', 'weather', 'replay'],
  },
  {
    id: 'assistant',
    label: 'AI & Study Lab',
    subtitle: 'Ask AI, experiments & groups',
    icon: Bot,
    matches: ['assistant', 'experiments', 'classroom', 'challenges'],
  },
  {
    id: 'profile',
    label: 'Settings & Privacy',
    subtitle: 'Goals & data control',
    icon: Settings,
    matches: ['profile', 'privacy'],
  },
];

interface SidebarLayoutProps {
  activePage: NavPageId;
  onNavigate: (page: NavPageId) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  userName: string;
  userEmail: string;
  userAvatarUrl?: string;
  isCameraLive: boolean;
  bgGuardActive: boolean;
  bgSecondsLeft: number;
  bgBreakDue: boolean;
  floatingPinned: boolean;
  reminderMinutes: number;
  onToggleBgGuard: () => void;
  onToggleFloatingTimer: () => void;
  onCompleteBgBreak: () => Promise<void>;
  onDismissBgBreak: () => void;
  onQuickBreak: () => Promise<void>;
  onLogout: () => void;
  children: React.ReactNode;
}

export function SidebarLayout({
  activePage,
  onNavigate,
  theme,
  onToggleTheme,
  userName,
  userEmail,
  userAvatarUrl,
  isCameraLive,
  bgGuardActive,
  bgSecondsLeft,
  bgBreakDue,
  floatingPinned,
  reminderMinutes,
  onToggleBgGuard,
  onToggleFloatingTimer,
  onCompleteBgBreak,
  onDismissBgBreak,
  onQuickBreak,
  onLogout,
  children,
}: SidebarLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingBreak, setLoggingBreak] = useState(false);

  const currentNav =
    SIMPLE_NAV_ITEMS.find((n) => n.matches.includes(activePage)) ?? SIMPLE_NAV_ITEMS[0];

  const mm = String(Math.floor(bgSecondsLeft / 60)).padStart(2, '0');
  const ss = String(bgSecondsLeft % 60).padStart(2, '0');

  async function handleQuickBreakClick() {
    setLoggingBreak(true);
    try {
      await onQuickBreak();
    } finally {
      setLoggingBreak(false);
    }
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white/82 dark:bg-[#0B1120]/82 backdrop-blur-xl border-r border-slate-200/80 dark:border-indigo-500/15">
      <div className="flex items-center justify-between px-5 py-5 border-b border-slate-200/70 dark:border-indigo-500/15">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            setMobileOpen(false);
          }}
          className="flex items-center gap-3 text-left whitespace-nowrap shrink-0"
        >
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center text-white shadow-sm shadow-violet-600/30">
            <Eye className="w-5 h-5" />
          </div>
          <div>
            <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white block leading-tight">
              EYE GUARD AI
            </span>
            <span className="text-[11px] text-violet-600 dark:text-violet-300/80 block font-medium">
              Wellness Intelligence
            </span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Close menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-1.5" aria-label="Main Navigation">
        {SIMPLE_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.matches.includes(activePage);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left transition-all duration-150 ${
                active
                  ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-sm shadow-violet-600/25'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-slate-800/60'
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${
                  active ? 'text-white' : 'text-violet-600 dark:text-violet-400'
                }`}
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{item.label}</div>
                <div
                  className={`text-[11px] truncate ${
                    active ? 'text-violet-100' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {item.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200/70 dark:border-indigo-500/15 space-y-2.5">
        <div className="flex items-center gap-2.5 px-1">
          {userAvatarUrl && (
            <img
              src={userAvatarUrl}
              alt={userName}
              className="w-9 h-9 rounded-full object-cover border border-violet-500/40 shrink-0"
            />
          )}
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{userName}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{userEmail}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="relative min-h-screen flex text-slate-900 dark:text-slate-100">
      {/* Luminous Eye Guard AI Optical Background Layer */}
      <div className="fixed inset-0 -z-10 pointer-events-none">
        <img
          src="/src/assets/images/eyeguard_theme_bg_1796709035988.jpg"
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-slate-50/80 via-indigo-50/75 to-violet-50/80 dark:from-[#060913]/68 dark:via-[#090E1C]/62 dark:to-[#0C1024]/70" />
      </div>

      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-10">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-3.5 bg-white/78 dark:bg-[#0B1120]/78 backdrop-blur-xl border-b border-slate-200/80 dark:border-indigo-500/15">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                {currentNav.label}
              </h1>
              <span className="hidden md:inline text-xs text-slate-500 dark:text-slate-400">
                · {currentNav.subtitle}
              </span>
              {isCameraLive && (
                <button
                  type="button"
                  onClick={() => onNavigate('monitoring')}
                  title="Eye, posture, and distance monitoring active — even while using other apps"
                  className="ml-2 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span>Camera Active</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleBgGuard}
              title="Runs in background even while using other apps"
              className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 border ${
                bgGuardActive
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500'
                  : 'bg-white/85 dark:bg-slate-800/85 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              <BellRing className="w-3.5 h-3.5" />
              <span className="font-mono tabular-nums">
                {bgGuardActive ? `BG Guard ${mm}:${ss}` : `Start ${reminderMinutes}m BG Guard`}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleFloatingTimer}
              title="Pin Always-on-Top mini timer over other websites & apps"
              className={`hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 border ${
                floatingPinned
                  ? 'bg-violet-600 hover:bg-violet-700 text-white border-violet-500'
                  : 'bg-white/85 dark:bg-slate-800/85 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
              <span>{floatingPinned ? 'Pinned' : 'Pin Mini Timer'}</span>
            </button>

            <button
              type="button"
              onClick={handleQuickBreakClick}
              disabled={loggingBreak}
              className="hidden sm:inline-flex px-3.5 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 disabled:opacity-60 text-white text-xs font-semibold transition-all whitespace-nowrap shrink-0 shadow-sm shadow-violet-600/20"
            >
              {loggingBreak ? 'Saving...' : 'Log Eye Rest'}
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle dark or light mode"
              className="p-2 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-violet-600" />
              )}
            </button>
          </div>
        </header>

        {/* Scheduled Screen Break Banner */}
        {bgBreakDue && (
          <div className="mx-4 sm:mx-6 lg:mx-8 mt-4 p-4 rounded-xl border border-amber-300 dark:border-amber-600/70 bg-amber-50 dark:bg-amber-950/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-amber-900 dark:text-amber-200">
                {reminderMinutes} Minutes Completed — Time for an Eye Rest Break
              </div>
              <p className="text-xs text-amber-800 dark:text-amber-300">
                Look away from your screen into the distance, blink gently, and relax your shoulders.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onCompleteBgBreak}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
              >
                Log Break &amp; Restart {reminderMinutes}m
              </button>
              <button
                type="button"
                onClick={onDismissBgBreak}
                className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 text-xs font-medium text-amber-900 dark:text-amber-200"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
