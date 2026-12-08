import React, { useEffect, useState } from 'react';
import { Clock, Eye, LayoutGrid, Sparkles } from 'lucide-react';
import { ToolsAndLabsPages } from './ToolsAndLabsPages';
import { apiFetch, speakWellnessAlert } from '../../lib/api';
import type { DashboardSnapshot, NavPageId } from '../../types';

interface BreakComfortHubProps {
  activeSubPage: 'breaks' | 'clutter';
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
  onNavigate: (page: NavPageId) => void;
  onRefresh: () => Promise<void>;
}

export function BreakComfortHubPage({
  activeSubPage,
  snapshot,
  theme,
  onNavigate,
  onRefresh,
}: BreakComfortHubProps) {
  const restDuration = Math.max(10, snapshot.settings.breakDurationSeconds || 30);
  const [relaxRunning, setRelaxRunning] = useState(false);
  const [relaxSecondsLeft, setRelaxSecondsLeft] = useState(restDuration);
  const [relaxCompletedMsg, setRelaxCompletedMsg] = useState('');

  useEffect(() => {
    if (!relaxRunning) {
      setRelaxSecondsLeft(restDuration);
    }
  }, [restDuration, relaxRunning]);

  useEffect(() => {
    if (!relaxRunning) return;
    const timer = window.setInterval(() => {
      setRelaxSecondsLeft((prev) => {
        if (prev <= 1) {
          setRelaxRunning(false);
          apiFetch('/api/breaks', {
            method: 'POST',
            body: JSON.stringify({ breakType: 'screen_rest', durationSeconds: restDuration }),
          })
            .then(() => {
              setRelaxCompletedMsg(`${restDuration}-second eye relaxation complete and logged!`);
              speakWellnessAlert(
                `${restDuration}-second eye relaxation complete and logged.`,
                snapshot.settings.voiceAlertsEnabled
              );
              return onRefresh();
            })
            .catch(() => {});
          return restDuration;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [relaxRunning, restDuration, snapshot.settings.voiceAlertsEnabled, onRefresh]);

  function startGuidedRelaxation() {
    setRelaxCompletedMsg('');
    setRelaxSecondsLeft(restDuration);
    setRelaxRunning(true);
    speakWellnessAlert(
      `Look away from your screen into the distance and relax your eyes for ${restDuration} seconds.`,
      snapshot.settings.voiceAlertsEnabled
    );
  }

  function pauseGuidedRelaxation() {
    setRelaxRunning(false);
  }

  const stepOneCutoff = Math.round(restDuration * 0.65);
  const stepTwoCutoff = Math.round(restDuration * 0.3);
  const promptStep =
    relaxSecondsLeft > stepOneCutoff
      ? 'Step 1: Look away from your screen toward a distant window or object.'
      : relaxSecondsLeft > stepTwoCutoff
        ? 'Step 2: Drop your shoulders and blink gently several times.'
        : 'Step 3: Take one slow deep breath before returning to your screen.';

  return (
    <div className="space-y-5">
      <div className="inline-flex p-1 rounded-xl bg-white/85 dark:bg-[#111827]/85 backdrop-blur-md border border-slate-200/80 dark:border-slate-800/80">
        <button
          type="button"
          onClick={() => onNavigate('breaks')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            activeSubPage === 'breaks'
              ? 'bg-violet-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Break Timer &amp; Eye Rest</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('clutter')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            activeSubPage === 'clutter'
              ? 'bg-violet-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          <span>Screen Comfort Check</span>
        </button>
      </div>

      {activeSubPage === 'breaks' && (
        <div className="p-6 rounded-2xl border border-violet-200/80 dark:border-violet-800/60 bg-white/90 dark:bg-[#111827]/90 backdrop-blur-md flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 dark:text-violet-400">
              <Sparkles className="w-4 h-4" />
              <span>Guided {restDuration}-Second Eye Relaxation</span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Take a Quick Distant-Focus Reset Right Now
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {relaxRunning
                ? promptStep
                : `Press Start whenever your eyes feel tired. We guide you for ${restDuration} seconds and automatically log your rest break.`}
            </p>
            {relaxCompletedMsg && (
              <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">{relaxCompletedMsg}</p>
            )}
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="w-20 h-20 rounded-full border-4 border-violet-500/30 bg-violet-600/10 flex flex-col items-center justify-center">
              <Eye className="w-4 h-4 text-violet-600 dark:text-violet-400 mb-0.5" />
              <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {relaxSecondsLeft}s
              </span>
            </div>
            <button
              type="button"
              onClick={relaxRunning ? pauseGuidedRelaxation : startGuidedRelaxation}
              className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              {relaxRunning ? 'Pause Rest' : `Start ${restDuration}s Eye Rest`}
            </button>
          </div>
        </div>
      )}

      <ToolsAndLabsPages
        page={activeSubPage}
        snapshot={snapshot}
        theme={theme}
        onRefresh={onRefresh}
      />
    </div>
  );
}
