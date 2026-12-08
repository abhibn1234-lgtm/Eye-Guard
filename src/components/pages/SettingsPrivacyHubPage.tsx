import React from 'react';
import { Shield, UserCircle } from 'lucide-react';
import { AccountPages } from './AccountPages';
import type { DashboardSnapshot, NavPageId } from '../../types';

interface SettingsHubProps {
  activeSubPage: 'profile' | 'privacy';
  snapshot: DashboardSnapshot;
  onNavigate: (page: NavPageId) => void;
  onRefresh: () => Promise<void>;
  onAccountDeleted: () => void;
}

export function SettingsPrivacyHubPage({
  activeSubPage,
  snapshot,
  onNavigate,
  onRefresh,
  onAccountDeleted,
}: SettingsHubProps) {
  return (
    <div className="space-y-5">
      <div className="inline-flex p-1 rounded-xl bg-white/85 dark:bg-[#111827]/85 backdrop-blur-md border border-slate-200/80 dark:border-slate-800/80">
        <button
          type="button"
          onClick={() => onNavigate('profile')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            activeSubPage === 'profile'
              ? 'bg-violet-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <UserCircle className="w-3.5 h-3.5" />
          <span>My Goals & Profile</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('privacy')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            activeSubPage === 'privacy'
              ? 'bg-violet-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          <span>Privacy & Data</span>
        </button>
      </div>

      <AccountPages
        page={activeSubPage}
        snapshot={snapshot}
        onRefresh={onRefresh}
        onAccountDeleted={onAccountDeleted}
      />
    </div>
  );
}
