import React, { useEffect, useRef, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import { Bell, Clock, FlaskConical, LayoutGrid, Play, Plus, RotateCcw, Volume2 } from 'lucide-react';
import { announceActivity, apiFetch, speakWellnessAlert } from '../../lib/api';
import {
  fireBackgroundBreakAlert,
  fireTenMinuteCheckIn,
  startBackgroundWorkerHeartbeat,
} from '../../lib/backgroundGuard';
import { chartThemeColors, ensureChartsRegistered } from '../ChartSetup';
import type { DashboardSnapshot, ExperimentItem } from '../../types';

ensureChartsRegistered();

interface ToolsProps {
  page: 'clutter' | 'breaks' | 'experiments';
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
  onRefresh: () => Promise<void>;
}

export function ToolsAndLabsPages({ page, snapshot, theme, onRefresh }: ToolsProps) {
  const colors = chartThemeColors(theme);

  // Screen Clutter Detector state
  const [sourceLabel, setSourceLabel] = useState('Lecture Slides / Article');
  const [contentInput, setContentInput] = useState('');
  const [fontSizePx, setFontSizePx] = useState('14');
  const [contrastLevel, setContrastLevel] = useState<'high' | 'moderate' | 'low'>('moderate');
  const [visiblePanelCount, setVisiblePanelCount] = useState('4');
  const [clutterResult, setClutterResult] = useState<{
    complexityIndex: number;
    textDensityScore: number;
    elementCount: number;
    smallTextRatio: number;
    contrastScore: number;
    suggestions: string[];
  } | null>(null);
  const [audits, setAudits] = useState<Array<{ id: number; source_label: string; complexity_index: number; created_at: string }>>([]);

  // Break Planner & Focus Mode state
  const [reminderFreq, setReminderFreq] = useState(
    String(snapshot.settings.reminderFrequencyMinutes || snapshot.user.preferredBreakIntervalMinutes || 30)
  );
  const [breakDuration, setBreakDuration] = useState(String(snapshot.settings.breakDurationSeconds || 30));
  const [voiceEnabled, setVoiceEnabled] = useState(snapshot.settings.voiceAlertsEnabled);
  const [browserNotifEnabled, setBrowserNotifEnabled] = useState(snapshot.settings.browserNotificationsEnabled);
  const [focusRunning, setFocusRunning] = useState(false);
  const [focusSecondsLeft, setFocusSecondsLeft] = useState(
    (snapshot.settings.reminderFrequencyMinutes || snapshot.user.preferredBreakIntervalMinutes || 30) * 60
  );
  const [breakPhase, setBreakPhase] = useState<'focus' | 'rest'>('focus');
  const [settingsSaved, setSettingsSaved] = useState('');
  const focusTargetEndMsRef = useRef<number>(0);
  const lastFocusTenMinRef = useRef<number>(0);

  // Research Experiment Lab state
  const [experiments, setExperiments] = useState<ExperimentItem[]>([]);
  const [expTitle, setExpTitle] = useState('');
  const [expTarget, setExpTarget] = useState('Scheduled Break Routine');
  const [expHypothesis, setExpHypothesis] = useState('');
  const [logExpId, setLogExpId] = useState<number | null>(null);
  const [logPhase, setLogPhase] = useState<'baseline' | 'intervention'>('intervention');
  const [logMinutes, setLogMinutes] = useState('180');
  const [logBreaks, setLogBreaks] = useState('6');
  const [logComfort, setLogComfort] = useState('4');

  useEffect(() => {
    if (page === 'clutter') {
      apiFetch<{ audits: typeof audits }>('/api/clutter/audits')
        .then((res) => setAudits(res.audits))
        .catch(() => {});
    } else if (page === 'experiments') {
      apiFetch<{ experiments: ExperimentItem[] }>('/api/experiments')
        .then((res) => {
          setExperiments(res.experiments);
          if (res.experiments.length > 0 && !logExpId) setLogExpId(res.experiments[0].id);
        })
        .catch(() => {});
    }
  }, [page, logExpId]);

  useEffect(() => {
    if (!focusRunning) return;

    const syncFocusClock = () => {
      const remaining = Math.max(0, Math.ceil((focusTargetEndMsRef.current - Date.now()) / 1000));
      if (remaining > 0) {
        setFocusSecondsLeft(remaining);
        if (breakPhase === 'focus') {
          const totalFocusSecs = Math.max(60, (Number(reminderFreq) || 30) * 60);
          const elapsedFocusSecs = Math.max(0, totalFocusSecs - remaining);
          const tenMinBlock = Math.floor(elapsedFocusSecs / 600);
          if (tenMinBlock >= 1 && tenMinBlock > lastFocusTenMinRef.current) {
            lastFocusTenMinRef.current = tenMinBlock;
            fireTenMinuteCheckIn({
              elapsedMinutes: tenMinBlock * 10,
              voiceEnabled,
              browserNotifEnabled,
            });
          }
        }
        return;
      }

      if (breakPhase === 'focus') {
        lastFocusTenMinRef.current = 0;
        const restSecs = Math.max(10, Number(breakDuration) || 30);
        focusTargetEndMsRef.current = Date.now() + restSecs * 1000;
        setBreakPhase('rest');
        setFocusSecondsLeft(restSecs);
        fireBackgroundBreakAlert({
          intervalMinutes: Number(reminderFreq) || 30,
          voiceEnabled,
          browserNotifEnabled,
        });
      } else {
        const nextFocusSecs = Math.max(60, (Number(reminderFreq) || 30) * 60);
        setBreakPhase('focus');
        setFocusRunning(false);
        setFocusSecondsLeft(nextFocusSecs);
        apiFetch('/api/breaks', {
          method: 'POST',
          body: JSON.stringify({ breakType: 'focus_rest', durationSeconds: Number(breakDuration) || 30 }),
        })
          .then(() => {
            announceActivity('Rest cycle completed and logged.', voiceEnabled);
            return onRefresh();
          })
          .catch(() => {});
      }
    };

    syncFocusClock();
    const stopWorker = startBackgroundWorkerHeartbeat(syncFocusClock);
    const onVis = () => syncFocusClock();
    document.addEventListener('visibilitychange', onVis);

    return () => {
      stopWorker();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [focusRunning, breakPhase, breakDuration, reminderFreq, voiceEnabled, browserNotifEnabled, onRefresh]);

  if (page === 'clutter') {
    async function runClutterAudit(e: React.FormEvent) {
      e.preventDefault();
      const res = await apiFetch<NonNullable<typeof clutterResult>>('/api/clutter/analyze', {
        method: 'POST',
        body: JSON.stringify({
          sourceLabel,
          content: contentInput,
          fontSizePx: Number(fontSizePx),
          contrastLevel,
          visiblePanelCount: Number(visiblePanelCount),
        }),
      });
      setClutterResult(res);
      announceActivity(
        `Screen comfort audit complete. Complexity score is ${res.complexityIndex} out of 100.`,
        snapshot.settings.voiceAlertsEnabled
      );
      const list = await apiFetch<{ audits: typeof audits }>('/api/clutter/audits');
      setAudits(list.audits);
      await onRefresh();
    }

    return (
      <div className="space-y-6">
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-violet-600 dark:text-violet-400">Screen Comfort</p>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              Screen Clutter Detector &amp; Comfort Advisor
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Evaluate visual complexity from user-supplied layout metadata or HTML snippets. Never inspects private tabs or captures screenshots.
            </p>
          </div>
          <LayoutGrid className="w-7 h-7 text-violet-500 shrink-0" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={runClutterAudit}
            className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Assess Reading Layout
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Page / Workspace Label
                </label>
                <input
                  type="text"
                  required
                  value={sourceLabel}
                  onChange={(e) => setSourceLabel(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Body Font Size (px)
                </label>
                <input
                  type="number"
                  min={8}
                  max={36}
                  value={fontSizePx}
                  onChange={(e) => setFontSizePx(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Display Contrast
                </label>
                <select
                  value={contrastLevel}
                  onChange={(e) => setContrastLevel(e.target.value as typeof contrastLevel)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="high">High Contrast (Crisp text/bg)</option>
                  <option value="moderate">Moderate Contrast</option>
                  <option value="low">Low Contrast / Glare</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Visible Toolbars / Panels
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={visiblePanelCount}
                  onChange={(e) => setVisiblePanelCount(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Optional Webpage HTML / Reading Excerpt
              </label>
              <textarea
                rows={4}
                value={contentInput}
                onChange={(e) => setContentInput(e.target.value)}
                placeholder="Paste a webpage snippet or reading block to estimate text and DOM element density..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
            >
              Analyze Screen Complexity
            </button>
          </form>

          <div className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Complexity Evaluation &amp; Comfort Suggestions
            </h3>
            {clutterResult ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                    <div className="text-slate-500">Complexity Index</div>
                    <div className="font-mono text-xl font-bold tabular-nums mt-0.5">
                      {clutterResult.complexityIndex} / 100
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                    <div className="text-slate-500">Est. UI Elements</div>
                    <div className="font-mono text-xl font-bold tabular-nums mt-0.5">
                      {clutterResult.elementCount}
                    </div>
                  </div>
                </div>
                <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                  {clutterResult.suggestions.map((s, i) => (
                    <li key={i}>· {s}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Submit a layout check on the left to inspect visual density and receive comfort recommendations.
              </p>
            )}

            {audits.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Recent Audits</div>
                <div className="space-y-1.5 text-xs">
                  {audits.slice(0, 5).map((a) => (
                    <div key={a.id} className="flex justify-between text-slate-500 dark:text-slate-400">
                      <span className="truncate">{a.source_label}</span>
                      <span className="font-mono tabular-nums">{a.complexity_index}/100</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (page === 'breaks') {
    async function saveBreakSettings(e: React.FormEvent) {
      e.preventDefault();
      const freq = Math.max(10, Math.min(180, Number(reminderFreq) || 30));
      const dur = Math.max(10, Math.min(300, Number(breakDuration) || 30));
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          theme,
          voiceAlertsEnabled: voiceEnabled,
          browserNotificationsEnabled: browserNotifEnabled,
          reminderFrequencyMinutes: freq,
          breakDurationSeconds: dur,
          focusModeDefault: snapshot.settings.focusModeDefault,
        }),
      });
      setSettingsSaved(`Saved: remind every ${freq} min for ${dur}s rest.`);
      announceActivity(`Break timer preferences saved for every ${freq} minutes.`, voiceEnabled);
      if (!focusRunning) {
        setFocusSecondsLeft(freq * 60);
      }
      await onRefresh();
    }

    async function requestBrowserNotifs() {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          setBrowserNotifEnabled(true);
          new Notification('EYE GUARD AI', { body: 'Browser break notifications are active.' });
          announceActivity('Browser notifications enabled.', voiceEnabled);
        }
      }
    }

    const mm = String(Math.floor(focusSecondsLeft / 60)).padStart(2, '0');
    const ss = String(focusSecondsLeft % 60).padStart(2, '0');

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Focus & Custom Break Timer */}
          <div className="lg:col-span-6 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Focus Mode &amp; Break Timer
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Phase: <span className="capitalize font-semibold">{breakPhase}</span> · Daily goal: {snapshot.user.dailyScreenGoalMinutes}m
                </p>
              </div>
              <Clock className="w-6 h-6 text-violet-500" />
            </div>

            <div className="py-6 text-center rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800">
              <div className="font-mono text-5xl font-bold tabular-nums text-slate-900 dark:text-white">
                {mm}:{ss}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                {breakPhase === 'focus'
                  ? 'Stay mindful of blink cadence and keep at least 30 cm from your screen'
                  : 'Look away from your screen into the distance until the rest countdown completes'}
              </p>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => {
                  if (!focusRunning) {
                    focusTargetEndMsRef.current = Date.now() + focusSecondsLeft * 1000;
                    setFocusRunning(true);
                    announceActivity('Focus block started.', voiceEnabled);
                  } else {
                    const remaining = Math.max(1, Math.ceil((focusTargetEndMsRef.current - Date.now()) / 1000));
                    setFocusSecondsLeft(remaining);
                    setFocusRunning(false);
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{focusRunning ? 'Pause Timer' : 'Start Focus Block'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFocusRunning(false);
                  setBreakPhase('focus');
                  lastFocusTenMinRef.current = 0;
                  const resetSecs = (Number(reminderFreq) || 30) * 60;
                  focusTargetEndMsRef.current = Date.now() + resetSecs * 1000;
                  setFocusSecondsLeft(resetSecs);
                  announceActivity('Focus timer reset.', voiceEnabled);
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
              <button
                type="button"
                onClick={() => speakWellnessAlert('Time for a scheduled eye rest break. Look away from your screen.', true)}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Test Voice</span>
              </button>
            </div>
          </div>

          {/* Custom Break Settings */}
          <form
            onSubmit={saveBreakSettings}
            className="lg:col-span-6 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Custom Break Timing Controls
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reminder Frequency (min)
                </label>
                <input
                  type="number"
                  min={10}
                  max={180}
                  value={reminderFreq}
                  onChange={(e) => setReminderFreq(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Break Duration (sec)
                </label>
                <input
                  type="number"
                  min={10}
                  max={300}
                  value={breakDuration}
                  onChange={(e) => setBreakDuration(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceEnabled}
                onChange={(e) => setVoiceEnabled(e.target.checked)}
                className="rounded border-slate-300 text-violet-600"
              />
              <span>Enable voice announcements for every activity</span>
            </label>

            <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={browserNotifEnabled}
                onChange={(e) => setBrowserNotifEnabled(e.target.checked)}
                className="rounded border-slate-300 text-violet-600"
              />
              <span>Enable desktop browser notifications</span>
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
              >
                Save Preferences
              </button>
              <button
                type="button"
                onClick={requestBrowserNotifs}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Grant Browser Notification Permission</span>
              </button>
            </div>
            {settingsSaved && <p className="text-xs text-emerald-600 dark:text-emerald-400">{settingsSaved}</p>}
          </form>
        </div>
      </div>
    );
  }

  // Habit Experiments Lab
  async function handleCreateExperiment(e: React.FormEvent) {
    e.preventDefault();
    const titleSaved = expTitle;
    const res = await apiFetch<{ id: number }>('/api/experiments', {
      method: 'POST',
      body: JSON.stringify({
        title: expTitle,
        habitTarget: expTarget,
        hypothesis: expHypothesis,
        baselineDailyMinutes: snapshot.baseline.avg_daily_minutes,
        baselineBreaksPerDay: snapshot.kpis.todayBreaksCount,
      }),
    });
    setExpTitle('');
    setExpHypothesis('');
    announceActivity(`Experiment ${titleSaved} created.`, snapshot.settings.voiceAlertsEnabled);
    const list = await apiFetch<{ experiments: ExperimentItem[] }>('/api/experiments');
    setExperiments(list.experiments);
    setLogExpId(res.id);
    await onRefresh();
  }

  async function handleAddExperimentLog(e: React.FormEvent) {
    e.preventDefault();
    if (!logExpId) return;
    await apiFetch(`/api/experiments/${logExpId}/logs`, {
      method: 'POST',
      body: JSON.stringify({
        phase: logPhase,
        screenMinutes: Number(logMinutes),
        breaksTaken: Number(logBreaks),
        comfortRating: Number(logComfort),
      }),
    });
    announceActivity(`Logged ${logPhase} day entry to experiment.`, snapshot.settings.voiceAlertsEnabled);
    const list = await apiFetch<{ experiments: ExperimentItem[] }>('/api/experiments');
    setExperiments(list.experiments);
  }

  const activeExp = experiments.find((ex) => ex.id === logExpId) ?? experiments[0] ?? null;
  const baselineLogs = activeExp?.logs.filter((l) => l.phase === 'baseline') ?? [];
  const interventionLogs = activeExp?.logs.filter((l) => l.phase === 'intervention') ?? [];
  const avg = (arr: number[]) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0);

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-violet-600 dark:text-violet-400">Habit Experiments</p>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
            Eye Wellness Research Experiment Lab
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Run structured baseline-vs-intervention self-experiments. Observed changes reflect personal correlation, not clinical proof of causation.
          </p>
        </div>
        <FlaskConical className="w-7 h-7 text-violet-500 shrink-0" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleCreateExperiment}
          className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3.5"
        >
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Start New Habit Experiment
          </h3>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Experiment Title
            </label>
            <input
              type="text"
              required
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder="e.g., Scheduled Break Routine During Exam Week"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Target Habit
            </label>
            <select
              value={expTarget}
              onChange={(e) => setExpTarget(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="Scheduled Break Routine">Scheduled Break Routine</option>
              <option value="45-Minute Maximum Session Cap">45-Minute Maximum Session Cap</option>
              <option value="Evening Screen Dimming & Reader Layout">Evening Screen Dimming &amp; Reader Layout</option>
              <option value="Eye-Level Laptop Stand Posture">Eye-Level Laptop Stand Posture</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Hypothesis
            </label>
            <textarea
              rows={2}
              required
              value={expHypothesis}
              onChange={(e) => setExpHypothesis(e.target.value)}
              placeholder="Taking 6+ scheduled breaks daily will raise my end-of-day comfort rating."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Launch Experiment</span>
          </button>
        </form>

        <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
          {experiments.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No experiments created yet. Launch one on the left to track baseline and intervention periods.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  value={activeExp?.id ?? ''}
                  onChange={(e) => setLogExpId(Number(e.target.value))}
                  className="px-3 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {experiments.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} ({ex.status})
                    </option>
                  ))}
                </select>
                <span className="text-xs text-slate-500">
                  {baselineLogs.length} baseline · {interventionLogs.length} intervention logs
                </span>
              </div>

              {activeExp && <p className="text-xs text-slate-600 dark:text-slate-400">{activeExp.hypothesis}</p>}

              <div className="h-48">
                <Bar
                  data={{
                    labels: ['Avg Breaks / Day', 'Avg Comfort (1-5)'],
                    datasets: [
                      {
                        label: 'Baseline Period',
                        data: [
                          avg(baselineLogs.map((l) => l.breaks_taken)),
                          avg(baselineLogs.map((l) => l.comfort_rating)),
                        ],
                        backgroundColor: '#64748B',
                        borderRadius: 6,
                      },
                      {
                        label: 'Intervention Period',
                        data: [
                          avg(interventionLogs.map((l) => l.breaks_taken)),
                          avg(interventionLogs.map((l) => l.comfort_rating)),
                        ],
                        backgroundColor: colors.violet,
                        borderRadius: 6,
                      },
                    ],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                      x: { ticks: { color: colors.text }, grid: { color: colors.grid } },
                      y: { beginAtZero: true, ticks: { color: colors.text }, grid: { color: colors.grid } },
                    },
                    plugins: { legend: { labels: { color: colors.text } } },
                  }}
                />
              </div>

              <form onSubmit={handleAddExperimentLog} className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <select
                  value={logPhase}
                  onChange={(e) => setLogPhase(e.target.value as 'baseline' | 'intervention')}
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="baseline">Baseline</option>
                  <option value="intervention">Intervention</option>
                </select>
                <input
                  type="number"
                  min={0}
                  value={logMinutes}
                  onChange={(e) => setLogMinutes(e.target.value)}
                  placeholder="Screen min"
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  type="number"
                  min={0}
                  value={logBreaks}
                  onChange={(e) => setLogBreaks(e.target.value)}
                  placeholder="Breaks"
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={logComfort}
                  onChange={(e) => setLogComfort(e.target.value)}
                  placeholder="Comfort 1-5"
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold"
                >
                  Log Day
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
