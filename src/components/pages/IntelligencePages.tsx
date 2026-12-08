import React, { useEffect, useState } from 'react';
import { Bar, Doughnut } from 'react-chartjs-2';
import {
  AlertTriangle,
  Calendar,
  Cloud,
  CloudSun,
  Cpu,
  History,
  SearchCheck,
  Sun,
} from 'lucide-react';
import { announceActivity, apiFetch } from '../../lib/api';
import { chartThemeColors, ensureChartsRegistered } from '../ChartSetup';
import type { DashboardSnapshot, NavPageId } from '../../types';

ensureChartsRegistered();

interface IntelligenceProps {
  page: 'digital-twin' | 'detective' | 'weather' | 'replay';
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
  onNavigate: (page: NavPageId) => void;
}

export function IntelligencePages({ page, snapshot, theme, onNavigate }: IntelligenceProps) {
  const colors = chartThemeColors(theme);
  const [replayDate, setReplayDate] = useState(snapshot.todayDate);
  const [replayData, setReplayData] = useState<{
    sessions: Array<{
      id: number;
      mode: string;
      started_at: string;
      duration_seconds: number;
      total_blinks: number;
      avg_blink_rate: number | null;
      confidence_level: string;
      posture_status: string;
      notes: string;
    }>;
    breaks: Array<{ id: number; break_type: string; duration_seconds: number; logged_at: string }>;
    notifications: Array<{ id: number; title: string; message: string; created_at: string }>;
  } | null>(null);
  const [loadingReplay, setLoadingReplay] = useState(false);

  useEffect(() => {
    if (page !== 'replay') return;
    setLoadingReplay(true);
    apiFetch<typeof replayData>(`/api/replay?date=${encodeURIComponent(replayDate)}`)
      .then((res) => setReplayData(res))
      .catch(() => setReplayData(null))
      .finally(() => setLoadingReplay(false));
  }, [page, replayDate]);

  if (page === 'digital-twin') {
    const postureLabels = snapshot.digitalTwin.postureDistribution.map((p) => p.posture_status.replace(/_/g, ' '));
    const postureCounts = snapshot.digitalTwin.postureDistribution.map((p) => p.count);

    return (
      <div className="space-y-6">
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-violet-600 dark:text-violet-400">Feature E</p>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              Eye Habit Digital Twin
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Dynamic behavioral profile synthesized exclusively from your recorded sessions, breaks, and calibrations.
            </p>
          </div>
          <Cpu className="w-7 h-7 text-violet-500 shrink-0" />
        </div>

        {!snapshot.hasAnyData ? (
          <div className="p-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Your Digital Twin profile is empty because no sessions have been logged yet.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('monitoring')}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
            >
              Start Recording Data
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <div className="text-xs text-slate-500 dark:text-slate-400">Typical Daily Screen Time</div>
                <div className="font-mono text-2xl font-bold tabular-nums mt-2 text-slate-900 dark:text-white">
                  {snapshot.baseline.avg_daily_minutes.toFixed(1)} min
                </div>
                <div className="text-xs text-slate-400 mt-1">Across {snapshot.baseline.sample_days} active day(s)</div>
              </div>
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <div className="text-xs text-slate-500 dark:text-slate-400">Average Session Duration</div>
                <div className="font-mono text-2xl font-bold tabular-nums mt-2 text-slate-900 dark:text-white">
                  {snapshot.baseline.avg_session_minutes.toFixed(1)} min
                </div>
                <div className="text-xs text-slate-400 mt-1">{snapshot.digitalTwin.totalSessions} total sessions</div>
              </div>
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <div className="text-xs text-slate-500 dark:text-slate-400">Break Frequency</div>
                <div className="font-mono text-2xl font-bold tabular-nums mt-2 text-slate-900 dark:text-white">
                  {snapshot.baseline.avg_breaks_per_hour.toFixed(1)} / hr
                </div>
                <div className="text-xs text-slate-400 mt-1">
                  Target ~{(60 / Math.max(10, snapshot.user.preferredBreakIntervalMinutes || 30)).toFixed(1)} breaks/hr (every{' '}
                  {snapshot.user.preferredBreakIntervalMinutes || 30}m)
                </div>
              </div>
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <div className="text-xs text-slate-500 dark:text-slate-400">Reliable Blink Cadence</div>
                <div className="font-mono text-2xl font-bold tabular-nums mt-2 text-slate-900 dark:text-white">
                  {snapshot.baseline.avg_reliable_blink_rate > 0
                    ? `${snapshot.baseline.avg_reliable_blink_rate.toFixed(1)}/min`
                    : '—'}
                </div>
                <div className="text-xs text-slate-400 mt-1">Target: 15–20/min · reliable camera sessions</div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-4">
                  Posture Awareness Distribution
                </h3>
                <div className="h-56">
                  <Doughnut
                    data={{
                      labels: postureLabels.length > 0 ? postureLabels : ['No posture records'],
                      datasets: [
                        {
                          data: postureCounts.length > 0 ? postureCounts : [1],
                          backgroundColor: [colors.emerald, colors.amber, '#EF4444', '#64748B'],
                        },
                      ],
                    }}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { position: 'bottom', labels: { color: colors.text } } },
                    }}
                  />
                </div>
              </div>

              <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Digital Twin Personalized Recommendations
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.recommendations.map((rec, i) => (
                    <div key={i} className="py-3 first:pt-0 last:pb-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">{rec.title}</div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{rec.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  if (page === 'detective') {
    return (
      <div className="space-y-6">
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-violet-600 dark:text-violet-400">Feature C</p>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              AI Wellness Detective — Unusual Habit Detector
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Compares today&apos;s behavior against your multi-day personal baseline. Unusual patterns highlight schedule shifts, never medical symptoms.
            </p>
          </div>
          <SearchCheck className="w-7 h-7 text-violet-500 shrink-0" />
        </div>

        {snapshot.baseline.sample_days < 2 ? (
          <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-2">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Building Your Personal Baseline ({snapshot.baseline.sample_days}/2 days recorded)
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Unusual habit detection activates automatically once you have recorded screen activity on at least 2 separate days so comparisons reflect your genuine personal norm.
            </p>
          </div>
        ) : snapshot.unusualHabits.length === 0 ? (
          <div className="p-6 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-1.5">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              No Unusual Habit Deviations Detected Today
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Today&apos;s session lengths and break cadence fall within your {snapshot.baseline.sample_days}-day personal baseline ({snapshot.baseline.avg_daily_minutes.toFixed(1)} min/day average).
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {snapshot.unusualHabits.map((item, idx) => (
              <div
                key={idx}
                className="p-5 rounded-xl border border-amber-300 dark:border-amber-800/70 bg-white dark:bg-[#111827] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                  <span className="text-xs font-medium capitalize text-amber-600 dark:text-amber-400">
                    {item.severity}
                  </span>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300">{item.explanation}</p>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Recorded Trigger: {item.factor}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (page === 'weather') {
    const { weather } = snapshot;
    return (
      <div className="space-y-6">
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-violet-600 dark:text-violet-400">Feature G</p>
            <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">{weather.title}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-2xl">{weather.summary}</p>
          </div>
          {weather.condition === 'sunny' ? (
            <Sun className="w-10 h-10 text-amber-500 shrink-0" />
          ) : weather.condition === 'cloudy' ? (
            <CloudSun className="w-10 h-10 text-sky-500 shrink-0" />
          ) : weather.condition === 'warning' ? (
            <AlertTriangle className="w-10 h-10 text-red-500 shrink-0" />
          ) : (
            <Cloud className="w-10 h-10 text-slate-400 shrink-0" />
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Recorded Factors Behind Today&apos;s Forecast
            </h3>
            <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
              {weather.factors.map((f, i) => (
                <li key={i}>· {f}</li>
              ))}
            </ul>
          </div>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Transparent Weather Rules
            </h3>
            <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
              <p>
                <strong className="text-slate-900 dark:text-white">Sunny:</strong> Sessions stay below 60 min blocks, daily screen timing goal respected, and breaks match your {snapshot.user.preferredBreakIntervalMinutes || 30}-minute schedule.
              </p>
              <p><strong className="text-slate-900 dark:text-white">Cloudy:</strong> Moderate deviations such as fewer breaks than expected, posture lean warnings, or 60+ min sessions.</p>
              <p><strong className="text-slate-900 dark:text-white">Warning:</strong> Continuous sessions reaching 75+ min, 0 breaks across 60+ min of screen time, or &gt;115% of daily budget.</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Feature H: Screen Habit Replay
  return (
    <div className="space-y-6">
      <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-violet-600 dark:text-violet-400">Feature H</p>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
            Screen Habit Replay
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Select any calendar date to replay recorded sessions, blink trends, breaks, and alerts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-slate-400" />
          <input
            type="date"
            value={replayDate}
            max={snapshot.todayDate}
            onChange={(e) => {
              setReplayDate(e.target.value);
              announceActivity(`Loaded activity replay for ${e.target.value}.`, snapshot.settings.voiceAlertsEnabled);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
      </div>

      {loadingReplay ? (
        <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-sm text-slate-500">
          Loading timeline for {replayDate}...
        </div>
      ) : !replayData || (replayData.sessions.length === 0 && replayData.breaks.length === 0) ? (
        <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-2">
          <History className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            No sessions or breaks recorded on {replayDate}.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-4">
              Session Duration & Blink Breakdown ({replayDate})
            </h3>
            <div className="h-56">
              <Bar
                data={{
                  labels: replayData.sessions.map((s) =>
                    new Date(s.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  ),
                  datasets: [
                    {
                      label: 'Duration (min)',
                      data: replayData.sessions.map((s) => Math.round((s.duration_seconds / 60) * 10) / 10),
                      backgroundColor: colors.violet,
                      borderRadius: 6,
                    },
                    {
                      label: 'Blinks Counted',
                      data: replayData.sessions.map((s) => s.total_blinks),
                      backgroundColor: colors.emerald,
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
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Recorded Sessions ({replayData.sessions.length})
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {replayData.sessions.map((s) => (
                  <div key={s.id} className="py-2.5 text-xs space-y-1">
                    <div className="flex justify-between font-semibold text-slate-900 dark:text-white">
                      <span className="capitalize">{s.mode} session</span>
                      <span className="font-mono tabular-nums">
                        {Math.round((s.duration_seconds / 60) * 10) / 10} min
                      </span>
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {new Date(s.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · Posture:{' '}
                      {s.posture_status.replace(/_/g, ' ')} · Confidence: {s.confidence_level}
                      {s.avg_blink_rate !== null ? ` · ${s.avg_blink_rate} blinks/min` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Breaks & Alerts ({replayData.breaks.length + replayData.notifications.length})
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {replayData.breaks.map((b) => (
                  <div key={`b-${b.id}`} className="py-2 text-xs flex justify-between">
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium capitalize">
                      Break: {b.break_type.replace(/_/g, '-')} ({b.duration_seconds}s)
                    </span>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {new Date(b.logged_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))}
                {replayData.notifications.map((n) => (
                  <div key={`n-${n.id}`} className="py-2 text-xs">
                    <div className="font-medium text-slate-800 dark:text-slate-200">{n.title}</div>
                    <div className="text-slate-500 dark:text-slate-400">{n.message}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
