import React from 'react';
import { BarChart3, CloudSun, Cpu, History, SearchCheck } from 'lucide-react';
import { CommunityAndReportsPages } from './CommunityAndReportsPages';
import { IntelligencePages } from './IntelligencePages';
import type { DashboardSnapshot, NavPageId } from '../../types';

interface InsightsHubProps {
  activeSubPage: 'reports' | 'digital-twin' | 'weather' | 'replay' | 'detective';
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
  onNavigate: (page: NavPageId) => void;
}

export function InsightsReportsHubPage({
  activeSubPage,
  snapshot,
  theme,
  onNavigate,
}: InsightsHubProps) {
  const tabs: Array<{
    id: InsightsHubProps['activeSubPage'];
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'reports', label: 'Weekly & PDF Reports', icon: BarChart3 },
    { id: 'weather', label: 'Wellness Weather', icon: CloudSun },
    { id: 'digital-twin', label: 'Habit Profile', icon: Cpu },
    { id: 'replay', label: 'Daily Replay', icon: History },
    { id: 'detective', label: 'Unusual Habits', icon: SearchCheck },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white/85 dark:bg-[#111827]/85 backdrop-blur-md border border-slate-200/80 dark:border-slate-800/80 w-fit">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeSubPage === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onNavigate(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeSubPage === 'reports' ? (
        <CommunityAndReportsPages page="reports" snapshot={snapshot} theme={theme} />
      ) : (
        <IntelligencePages
          page={activeSubPage}
          snapshot={snapshot}
          theme={theme}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
}
