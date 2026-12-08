import React from 'react';
import { Award, Bot, FlaskConical, Users } from 'lucide-react';
import { CommunityAndReportsPages } from './CommunityAndReportsPages';
import { ToolsAndLabsPages } from './ToolsAndLabsPages';
import type { DashboardSnapshot, NavPageId } from '../../types';

interface LabHubProps {
  activeSubPage: 'assistant' | 'experiments' | 'classroom' | 'challenges';
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
  onNavigate: (page: NavPageId) => void;
  onRefresh: () => Promise<void>;
}

export function LabCommunityHubPage({
  activeSubPage,
  snapshot,
  theme,
  onNavigate,
  onRefresh,
}: LabHubProps) {
  const tabs: Array<{
    id: LabHubProps['activeSubPage'];
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'assistant', label: 'Ask AI Habits', icon: Bot },
    { id: 'experiments', label: 'Habit Experiments', icon: FlaskConical },
    { id: 'classroom', label: 'Study Group', icon: Users },
    { id: 'challenges', label: 'Challenges & Points', icon: Award },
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

      {activeSubPage === 'experiments' ? (
        <ToolsAndLabsPages
          page="experiments"
          snapshot={snapshot}
          theme={theme}
          onRefresh={onRefresh}
        />
      ) : (
        <CommunityAndReportsPages
          page={activeSubPage}
          snapshot={snapshot}
          theme={theme}
        />
      )}
    </div>
  );
}
