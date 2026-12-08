import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Bar } from 'react-chartjs-2';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  Camera,
  CheckCircle2,
  Clock,
  Cloud,
  CloudSun,
  Download,
  ExternalLink,
  Eye,
  LayoutGrid,
  PictureInPicture2,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
} from 'lucide-react';
import { chartThemeColors, ensureChartsRegistered } from '../ChartSetup';
import { announceActivity, apiFetch } from '../../lib/api';
import type { DashboardSnapshot, NavPageId } from '../../types';

ensureChartsRegistered();

interface DashboardPageProps {
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
  bgGuardActive: boolean;
  bgStoppedByScreenOff: boolean;
  bgSecondsLeft: number;
  bgStatusNote: string;
  floatingPinned: boolean;
  floatingNotice: string;
  notifPermission: NotificationPermission | 'unsupported';
  onStartBgGuard: () => void;
  onStopBgGuard: () => void;
  onResetNewTimer: () => void;
  onToggleFloatingTimer: () => void;
  onTestNotification: () => Promise<void>;
  onNavigate: (page: NavPageId) => void;
  onRefresh: () => Promise<void>;
}

export function DashboardPage({
  snapshot,
  theme,
  bgGuardActive,
  bgStoppedByScreenOff,
  bgSecondsLeft,
  bgStatusNote,
  floatingPinned,
  floatingNotice,
  notifPermission,
  onStartBgGuard,
  onStopBgGuard,
  onResetNewTimer,
  onToggleFloatingTimer,
  onTestNotification,
  onNavigate,
  onRefresh,
}: DashboardPageProps) {
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualMinutes, setManualMinutes] = useState('25');
  const [manualPosture, setManualPosture] = useState<'aligned' | 'forward_lean' | 'tilted' | 'untracked'>('aligned');
  const [manualNotes, setManualNotes] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  const [avgScreenInput, setAvgScreenInput] = useState(String(snapshot.user.dailyScreenGoalMinutes));
  const [breakIntervalInput, setBreakIntervalInput] = useState(
    String(snapshot.settings.reminderFrequencyMinutes || snapshot.user.preferredBreakIntervalMinutes || 30)
  );
  const [savingTiming, setSavingTiming] = useState(false);
  const [timingSavedMsg, setTimingSavedMsg] = useState('');

  const colors = chartThemeColors(theme);
  const { kpis, weather, weeklyUsageSeries, recommendations } = snapshot;
  const reminderMins =
    snapshot.settings.reminderFrequencyMinutes || snapshot.user.preferredBreakIntervalMinutes || 30;
  const bgMm = String(Math.floor(bgSecondsLeft / 60)).padStart(2, '0');
  const bgSs = String(bgSecondsLeft % 60).padStart(2, '0');

  async function handleSaveTiming(e: React.FormEvent) {
    e.preventDefault();
    const goalMins = Math.max(30, Math.min(960, Number(avgScreenInput) || 360));
    const intervalMins = Math.max(10, Math.min(180, Number(breakIntervalInput) || 30));
    setSavingTiming(true);
    setTimingSavedMsg('');
    try {
      await apiFetch('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: snapshot.user.fullName,
          roleTitle: snapshot.user.roleTitle,
          institution: snapshot.user.institution,
          dailyScreenGoalMinutes: goalMins,
          preferredBreakIntervalMinutes: intervalMins,
          targetBlinkRatePerMin: snapshot.user.targetBlinkRatePerMin,
        }),
      });
      setTimingSavedMsg(`Saved: ${goalMins} min/day target · ${intervalMins} min break interval.`);
      announceActivity(
        `Average daily screen time set to ${goalMins} minutes and break reminder set to every ${intervalMins} minutes.`,
        snapshot.settings.voiceAlertsEnabled
      );
      await onRefresh();
    } finally {
      setSavingTiming(false);
    }
  }

  async function handleSaveManualSession(e: React.FormEvent) {
    e.preventDefault();
    const mins = Math.max(1, Math.min(480, Number(manualMinutes) || 25));
    setSavingManual(true);
    try {
      const now = new Date();
      const started = new Date(now.getTime() - mins * 60000);
      await apiFetch('/api/monitoring/sessions', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'manual',
          startedAt: started.toISOString(),
          endedAt: now.toISOString(),
          durationSeconds: Math.round(mins * 60),
          postureStatus: manualPosture,
          confidenceLevel: 'manual',
          notes: manualNotes.trim() || 'Study block logged from Home',
        }),
      });
      setShowManualModal(false);
      setManualNotes('');
      announceActivity(`Study session of ${mins} minutes logged.`, snapshot.settings.voiceAlertsEnabled);
      await onRefresh();
    } finally {
      setSavingManual(false);
    }
  }

  const quickAccessFeatures: Array<{
    target: NavPageId;
    title: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
    tint: string;
  }> = [
    {
      target: 'calibration',
      title: 'Camera Check',
      desc: 'Test room lighting & face framing',
      icon: Camera,
      tint: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
    },
    {
      target: 'monitoring',
      title: 'Face-ID Focus Monitor',
      desc: 'Auto focus timer, distance & blink tracker',
      icon: Eye,
      tint: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
    },
    {
      target: 'breaks',
      title: 'Screen Time & Eye Rest',
      desc: `Custom ${reminderMins}m break timer & guided rest`,
      icon: Clock,
      tint: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
    },
    {
      target: 'clutter',
      title: 'Screen Comfort Check',
      desc: 'Audit text size & layout clutter',
      icon: LayoutGrid,
      tint: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
    },
    {
      target: 'assistant',
      title: 'Ask AI Habits',
      desc: 'Chat about your real screen logs',
      icon: Bot,
      tint: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
    },
    {
      target: 'reports',
      title: 'Weekly & PDF Report',
      desc: 'Trends and 1-click PDF export',
      icon: Download,
      tint: 'bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300',
    },
  ];

  const weeklyChartData = {
    labels: weeklyUsageSeries.map((d) => d.label),
    datasets: [
      {
        label: 'Screen Minutes',
        data: weeklyUsageSeries.map((d) => d.minutes),
        backgroundColor: colors.violet,
        borderRadius: 8,
      },
      {
        label: 'Breaks Taken',
        data: weeklyUsageSeries.map((d) => d.breaks),
        backgroundColor: colors.emerald,
        borderRadius: 8,
      },
    ],
  };

  function WeatherIcon() {
    if (weather.condition === 'sunny') return <Sun className="w-7 h-7 text-amber-400" />;
    if (weather.condition === 'cloudy') return <CloudSun className="w-7 h-7 text-sky-400" />;
    if (weather.condition === 'warning') return <AlertTriangle className="w-7 h-7 text-red-400" />;
    return <Cloud className="w-7 h-7 text-slate-300" />;
  }

  return (
    <div className="space-y-6">
      {/* Attractive Split Hero Card */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="rounded-2xl border border-slate-200/80 dark:border-indigo-500/20 bg-white/88 dark:bg-[#0F172A]/85 backdrop-blur-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch"
      >
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              {snapshot.user.avatarDataUrl && (
                <img
                  src={snapshot.user.avatarDataUrl}
                  alt={snapshot.user.fullName}
                  className="w-11 h-11 rounded-full object-cover border-2 border-violet-500/40 shrink-0"
                />
              )}
              <div>
                <p className="text-xs font-semibold text-violet-600 dark:text-violet-300">
                  {snapshot.user.roleTitle} · {snapshot.todayDate}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
                  Welcome back, {snapshot.user.fullName}
                </h2>
              </div>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
              {snapshot.hasTodayData
                ? `You have logged ${kpis.todayMinutes} min of your ${snapshot.user.dailyScreenGoalMinutes} min daily screen target and ${kpis.todayBreaksCount} break(s) today.`
                : `Your daily screen target is ${snapshot.user.dailyScreenGoalMinutes} min with alerts every ${reminderMins} min. Start Eye Monitor or log study time below.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('monitoring')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white text-sm font-semibold transition-all whitespace-nowrap shadow-sm shadow-violet-600/25"
            >
              <Camera className="w-4 h-4" />
              <span>Start Eye Monitor</span>
            </button>
            <button
              type="button"
              onClick={() => setShowManualModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Log Study Time</span>
            </button>
          </div>
        </div>

        {/* Visual Weather / Optical Showcase Right Panel */}
        <div className="lg:col-span-5 relative min-h-48 bg-slate-950">
          <img
            src="/src/assets/images/eyeguard_hero_visual_1796709037125.jpg"
            alt="Optical clarity lens"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#060913]/92 via-[#060913]/45 to-transparent p-6 flex flex-col justify-end">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-medium text-violet-300">Wellness Weather</p>
                <p className="font-display text-base font-bold text-white mt-0.5">{weather.title}</p>
              </div>
              <WeatherIcon />
            </div>
            <p className="text-xs text-slate-200 mt-1.5 line-clamp-2">{weather.summary}</p>
          </div>
        </div>
      </motion.section>

      {/* Background Guard & User-Configured Screen Timing Card */}
      <section className="p-5 sm:p-6 rounded-2xl border border-slate-200/80 dark:border-indigo-500/20 bg-white/88 dark:bg-[#0F172A]/85 backdrop-blur-xl space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-violet-600 dark:text-violet-300">
              <Bell className="w-4 h-4" />
              <span>
                Desktop {reminderMins}-Minute Timer ·{' '}
                {bgGuardActive
                  ? floatingPinned
                    ? 'Pinned on screen & running'
                    : 'Running on main screen'
                  : bgStoppedByScreenOff
                    ? 'Stopped (Screen Turned Off)'
                    : 'Standby'}
              </span>
            </div>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Show timer on main screen &amp; announce after {reminderMins} minutes
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Shows live on your main screen and pins over apps. Announces a check-in after every 10 minutes and alerts when your {reminderMins}-minute timer completes. Stops automatically if you turn off your screen, and starts counting a new timer when you reopen after 5+ minutes.{' '}
              {notifPermission === 'granted'
                ? 'Desktop notifications are enabled.'
                : notifPermission === 'denied'
                  ? 'Desktop notifications are blocked in site settings — on-screen widget and voice alerts remain active.'
                  : notifPermission === 'unsupported'
                    ? 'Desktop notifications are unavailable — on-screen widget and voice alerts remain active.'
                    : 'Click Start to enable floating timer and completion alerts.'}
            </p>
            {bgStatusNote && (
              <p className="text-xs font-semibold text-violet-600 dark:text-violet-300 pt-1">
                {bgStatusNote}
              </p>
            )}
            {floatingNotice && (
              <p className="text-xs font-medium text-amber-600 dark:text-amber-300 pt-1">
                {floatingNotice}
              </p>
            )}
            {typeof window !== 'undefined' && window.self !== window.top && (
              <div className="pt-1.5 flex flex-wrap items-center gap-2.5">
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-semibold text-amber-700 dark:text-amber-300 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open in Browser Tab for Desktop Popups &amp; Floating Timer</span>
                </a>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 text-center min-w-28">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {bgStoppedByScreenOff ? 'Paused (Off)' : 'Next Alert'}
              </div>
              <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {bgMm}:{bgSs}
              </div>
            </div>

            {!bgGuardActive ? (
              <button
                type="button"
                onClick={onStartBgGuard}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shadow-sm shadow-violet-600/25"
              >
                <Play className="w-4 h-4" />
                <span>{bgStoppedByScreenOff ? 'Resume' : `Start ${reminderMins}-Min Timer`}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onStopBgGuard}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Stop</span>
              </button>
            )}

            <button
              type="button"
              onClick={onResetNewTimer}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
            >
              <span>New Timer</span>
            </button>

            <button
              type="button"
              onClick={onToggleFloatingTimer}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                floatingPinned
                  ? 'border-violet-500 bg-violet-600 text-white hover:bg-violet-700'
                  : 'border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
              <span>{floatingPinned ? 'Unpin Timer' : 'Pin Over Apps'}</span>
            </button>

            <button
              type="button"
              onClick={() => void onTestNotification()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Test Alert</span>
            </button>
          </div>
        </div>

        {/* Inline Average Screen Timing Setup */}
        <form
          onSubmit={handleSaveTiming}
          className="pt-4 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Your Average Daily Screen Time (min)
            </label>
            <input
              type="number"
              min={30}
              max={960}
              value={avgScreenInput}
              onChange={(e) => setAvgScreenInput(e.target.value)}
              className="w-36 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Break Reminder Every (min)
            </label>
            <input
              type="number"
              min={10}
              max={180}
              value={breakIntervalInput}
              onChange={(e) => setBreakIntervalInput(e.target.value)}
              className="w-32 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
            />
          </div>
          <button
            type="submit"
            disabled={savingTiming}
            className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            {savingTiming ? 'Saving...' : 'Update Screen Timing'}
          </button>
          {timingSavedMsg && (
            <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              {timingSavedMsg}
            </span>
          )}
        </form>
      </section>

      {/* 4 Vibrant Metric Tiles */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl border border-slate-200/80 dark:border-indigo-500/15 bg-white/88 dark:bg-[#0F172A]/82 backdrop-blur-md">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Screen Time Today</span>
            <div className="w-8 h-8 rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-300 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {kpis.todayMinutes} min
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Goal: {snapshot.user.dailyScreenGoalMinutes} min
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-slate-200/80 dark:border-indigo-500/15 bg-white/88 dark:bg-[#0F172A]/82 backdrop-blur-md">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Blink Rate</span>
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 flex items-center justify-center">
              <Eye className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {kpis.latestBlinkRate !== null ? `${kpis.latestBlinkRate}/min` : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Target: 15–20/min · {kpis.todayBlinks} today
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-slate-200/80 dark:border-indigo-500/15 bg-white/88 dark:bg-[#0F172A]/82 backdrop-blur-md">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Wellness Score</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {kpis.wellnessScore !== null ? `${kpis.wellnessScore} / 100` : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {kpis.wellnessScore !== null ? 'Calculated from your logs' : 'Log a session to score'}
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-slate-200/80 dark:border-indigo-500/15 bg-white/88 dark:bg-[#0F172A]/82 backdrop-blur-md">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Breaks Today</span>
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {kpis.todayBreaksCount}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {kpis.breakStatus}
          </p>
        </div>
      </section>

      {/* Easy-to-Access Quick Tools */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Quick Access Tools
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Open any feature in one click
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {quickAccessFeatures.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.target}
                type="button"
                onClick={() => onNavigate(item.target)}
                className="group p-4 rounded-2xl border border-slate-200/80 dark:border-indigo-500/15 bg-white/88 dark:bg-[#0F172A]/82 backdrop-blur-md hover:border-violet-400 dark:hover:border-violet-500/60 hover:-translate-y-0.5 text-left transition-all duration-200 flex items-start gap-3.5"
              >
                <div className={`w-10 h-10 rounded-xl ${item.tint} flex items-center justify-center shrink-0`}>
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                      {item.title}
                    </span>
                    <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-violet-500 group-hover:translate-x-0.5 transition-all shrink-0" />
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Weekly Activity Chart + Next Helpful Step */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 p-5 rounded-2xl border border-slate-200/80 dark:border-indigo-500/15 bg-white/88 dark:bg-[#0F172A]/82 backdrop-blur-md">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Weekly Screen Time & Breaks
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Past 7 days from your recorded logs
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline"
            >
              View Report
            </button>
          </div>
          <div className="h-56">
            <Bar
              data={weeklyChartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { labels: { color: colors.text, boxWidth: 12 } } },
                scales: {
                  x: { ticks: { color: colors.text }, grid: { color: colors.grid } },
                  y: { beginAtZero: true, ticks: { color: colors.text }, grid: { color: colors.grid } },
                },
              }}
            />
          </div>
        </div>

        <div className="lg:col-span-4 p-5 rounded-2xl border border-slate-200/80 dark:border-indigo-500/15 bg-white/88 dark:bg-[#0F172A]/82 backdrop-blur-md flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-violet-600 dark:text-violet-300">
              <Sparkles className="w-4 h-4" />
              <span>Recommended Next Step</span>
            </div>
            {recommendations[0] && (
              <div>
                <h4 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {recommendations[0].title}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
                  {recommendations[0].detail}
                </p>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">Reward Points</span>
            <button
              type="button"
              onClick={() => onNavigate('challenges')}
              className="font-mono font-bold text-violet-600 dark:text-violet-400 hover:underline tabular-nums"
            >
              {kpis.rewardPoints} pts →
            </button>
          </div>
        </div>
      </section>

      {/* Manual Study Log Modal */}
      {showManualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Log Study or Screen Time
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Quickly record a screen block without turning on your camera.
            </p>
            <form onSubmit={handleSaveManualSession} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Minutes Spent on Screen
                </label>
                <input
                  type="number"
                  min={1}
                  max={480}
                  required
                  value={manualMinutes}
                  onChange={(e) => setManualMinutes(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Posture
                </label>
                <select
                  value={manualPosture}
                  onChange={(e) => setManualPosture(e.target.value as typeof manualPosture)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="aligned">Sitting Upright</option>
                  <option value="forward_lean">Leaning Close to Screen</option>
                  <option value="tilted">Slouched / Tilted</option>
                  <option value="untracked">Skip Posture</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Note (optional)
                </label>
                <input
                  type="text"
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  placeholder="e.g., Lecture slides"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingManual}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-700 text-white"
                >
                  {savingManual ? 'Saving...' : 'Save Session'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
