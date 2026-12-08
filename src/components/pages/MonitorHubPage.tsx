import React from 'react';
import { Camera, Eye } from 'lucide-react';
import { MonitoringAndCalibrationPage } from './MonitoringAndCalibrationPage';
import type { DashboardSnapshot, NavPageId } from '../../types';

interface MonitorHubProps {
  activeSubPage: 'monitoring' | 'calibration';
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
  onCameraLiveChange: (live: boolean) => void;
  onNavigate: (page: NavPageId) => void;
  onRefresh: () => Promise<void>;
}

export function MonitorHubPage({
  activeSubPage,
  snapshot,
  theme,
  onCameraLiveChange,
  onNavigate,
  onRefresh,
}: MonitorHubProps) {
  return (
    <div className="space-y-5">
      <div className="inline-flex p-1 rounded-xl bg-white/85 dark:bg-[#111827]/85 backdrop-blur-md border border-slate-200/80 dark:border-slate-800/80">
        <button
          type="button"
          onClick={() => onNavigate('calibration')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            activeSubPage === 'calibration'
              ? 'bg-violet-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Camera className="w-3.5 h-3.5" />
          <span>1. Camera Setup Check</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('monitoring')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            activeSubPage === 'monitoring'
              ? 'bg-violet-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>2. Live Blink Tracker & Manual Log</span>
        </button>
      </div>

      <MonitoringAndCalibrationPage
        mode={activeSubPage}
        snapshot={snapshot}
        theme={theme}
        onCameraLiveChange={onCameraLiveChange}
        onNavigate={onNavigate}
        onRefresh={onRefresh}
      />
    </div>
  );
}
