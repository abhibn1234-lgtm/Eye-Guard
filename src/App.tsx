/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { SidebarLayout } from './components/SidebarLayout';
import { DashboardPage } from './components/pages/DashboardPage';
import { MonitorHubPage } from './components/pages/MonitorHubPage';
import { BreakComfortHubPage } from './components/pages/BreakComfortHubPage';
import { InsightsReportsHubPage } from './components/pages/InsightsReportsHubPage';
import { LabCommunityHubPage } from './components/pages/LabCommunityHubPage';
import { SettingsPrivacyHubPage } from './components/pages/SettingsPrivacyHubPage';
import {
  announceActivity,
  apiFetch,
  getStoredToken,
  setStoredToken,
  speakWellnessAlert,
} from './lib/api';
import {
  fireBackgroundBreakAlert,
  fireTenMinuteCheckIn,
  observeScreenLockState,
  playGentleChime,
  requestDesktopNotificationPermission,
  startBackgroundWorkerHeartbeat,
} from './lib/backgroundGuard';
import {
  closeFloatingTimer,
  openFloatingTimer,
  prepareFloatingVideo,
  updateFloatingTimer,
} from './lib/floatingTimer';
import type { AuthUser, DashboardSnapshot, NavPageId } from './types';

const TIMER_STORAGE_KEY = 'eyeguard_desktop_timer_v1';
const SCREEN_OFF_GAP_THRESHOLD_MS = 20_000; // >=20s worker stall or freeze/lock = screen turned off
const NEW_TIMER_AWAY_MS = 5 * 60 * 1000; // >=5 min away = start counting a brand new timer

interface PersistedTimerState {
  wasRunning: boolean;
  stoppedByScreenOff: boolean;
  secondsLeft: number;
  lastTickMs: number;
  screenOffAtMs: number;
  reminderMinutes: number;
}

function readPersistedTimer(): PersistedTimerState | null {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedTimerState;
  } catch {
    return null;
  }
}

function writePersistedTimer(state: PersistedTimerState | null): void {
  try {
    if (!state) {
      localStorage.removeItem(TIMER_STORAGE_KEY);
    } else {
      localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage errors
  }
}

const PAGE_LABELS: Record<NavPageId, string> = {
  dashboard: 'Home dashboard',
  monitoring: 'Eye Monitor',
  calibration: 'Camera Calibration',
  breaks: 'Break Timer and Eye Rest',
  clutter: 'Screen Comfort Check',
  reports: 'Wellness Reports',
  'digital-twin': 'Habit Profile',
  detective: 'Unusual Habits',
  weather: 'Wellness Weather',
  replay: 'Daily Replay',
  assistant: 'AI Habit Assistant',
  experiments: 'Habit Experiments',
  classroom: 'Study Group',
  challenges: 'Challenges and Points',
  profile: 'My Goals and Profile',
  privacy: 'Privacy and Data',
};

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('eyeguard_theme');
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [activePage, setActivePage] = useState<NavPageId>('dashboard');
  const [lastMonitorSubPage, setLastMonitorSubPage] = useState<'monitoring' | 'calibration'>('monitoring');
  const [isCameraLive, setIsCameraLive] = useState(false);

  // Persistent Desktop / Background Timer state
  const [bgGuardActive, setBgGuardActive] = useState(false);
  const [bgStoppedByScreenOff, setBgStoppedByScreenOff] = useState(false);
  const [bgSecondsLeft, setBgSecondsLeft] = useState(30 * 60);
  const [bgBreakDue, setBgBreakDue] = useState(false);
  const [bgStatusNote, setBgStatusNote] = useState('');
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [floatingPinned, setFloatingPinned] = useState(false);
  const [floatingNotice, setFloatingNotice] = useState('');

  const bgSecondsLeftRef = useRef<number>(30 * 60);
  const lastWorkerTickMsRef = useRef<number>(0);
  const tickAccumMsRef = useRef<number>(0);
  const screenOffAtMsRef = useRef<number>(0);
  const lastTenMinMilestoneRef = useRef<number>(0);
  const idleStopRef = useRef<(() => void) | null>(null);
  const restoredFromStorageRef = useRef<boolean>(false);

  // Apply Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('eyeguard_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const loadDashboard = useCallback(async () => {
    const data = await apiFetch<DashboardSnapshot>('/api/dashboard');
    setSnapshot(data);

    const mins = data.settings.reminderFrequencyMinutes || data.user.preferredBreakIntervalMinutes || 30;
    const fullSecs = mins * 60;

    if (!restoredFromStorageRef.current) {
      restoredFromStorageRef.current = true;
      const saved = readPersistedTimer();
      if (saved && (saved.wasRunning || saved.stoppedByScreenOff)) {
        const awayMs = Date.now() - (saved.screenOffAtMs || saved.lastTickMs || Date.now());
        if (awayMs >= NEW_TIMER_AWAY_MS) {
          // User opened back after 5+ min — count a brand new timer automatically
          bgSecondsLeftRef.current = fullSecs;
          setBgSecondsLeft(fullSecs);
          setBgBreakDue(false);
          setBgStoppedByScreenOff(false);
          lastWorkerTickMsRef.current = Date.now();
          tickAccumMsRef.current = 0;
          screenOffAtMsRef.current = 0;
          lastTenMinMilestoneRef.current = 0;
          setBgGuardActive(true);
          setBgStatusNote(`Screen reopened after 5+ min — counting new ${mins}-min timer.`);
          announceActivity(
            `Welcome back. Starting a new ${mins}-minute timer.`,
            data.settings.voiceAlertsEnabled
          );
          return;
        }
        if (saved.stoppedByScreenOff || awayMs >= SCREEN_OFF_GAP_THRESHOLD_MS) {
          const left = Math.max(1, Math.min(fullSecs, saved.secondsLeft || fullSecs));
          bgSecondsLeftRef.current = left;
          setBgSecondsLeft(left);
          setBgGuardActive(false);
          setBgStoppedByScreenOff(true);
          screenOffAtMsRef.current = saved.screenOffAtMs || saved.lastTickMs || Date.now();
          setBgStatusNote('Screen was turned off — timer stopped.');
          return;
        }
      }
      bgSecondsLeftRef.current = fullSecs;
      setBgSecondsLeft(fullSecs);
    }
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }

    apiFetch<{ user: AuthUser }>('/api/auth/me')
      .then(async (res) => {
        setUser(res.user);
        await loadDashboard();
      })
      .catch(() => {
        setStoredToken(null);
        setUser(null);
        setSnapshot(null);
      })
      .finally(() => {
        setCheckingAuth(false);
      });
  }, [loadDashboard]);

  // Monitor return after >= 5 minutes when stopped due to screen-off / sleep
  useEffect(() => {
    if (!bgStoppedByScreenOff || bgGuardActive || !snapshot) return;
    const mins =
      snapshot.settings.reminderFrequencyMinutes || snapshot.user.preferredBreakIntervalMinutes || 30;

    const checkReturnAfterFiveMin = () => {
      if (!document.hidden && screenOffAtMsRef.current > 0) {
        const awayMs = Date.now() - screenOffAtMsRef.current;
        if (awayMs >= NEW_TIMER_AWAY_MS) {
          const fullSecs = mins * 60;
          bgSecondsLeftRef.current = fullSecs;
          setBgSecondsLeft(fullSecs);
          setBgBreakDue(false);
          setBgStoppedByScreenOff(false);
          screenOffAtMsRef.current = 0;
          lastTenMinMilestoneRef.current = 0;
          lastWorkerTickMsRef.current = Date.now();
          tickAccumMsRef.current = 0;
          setBgGuardActive(true);
          setBgStatusNote(`Screen reopened after 5+ min — counting new ${mins}-min timer.`);
          announceActivity(
            `Welcome back. Starting a new ${mins}-minute timer.`,
            snapshot.settings.voiceAlertsEnabled
          );
        }
      }
    };

    document.addEventListener('visibilitychange', checkReturnAfterFiveMin);
    window.addEventListener('focus', checkReturnAfterFiveMin);
    return () => {
      document.removeEventListener('visibilitychange', checkReturnAfterFiveMin);
      window.removeEventListener('focus', checkReturnAfterFiveMin);
    };
  }, [bgStoppedByScreenOff, bgGuardActive, snapshot]);

  // Active Desktop & Background Timer Engine (stops on screen-off/sleep, new timer after 5+ min away, announces on completion)
  useEffect(() => {
    if (!bgGuardActive || !snapshot) {
      if (!bgBreakDue) {
        document.title = 'EYE GUARD AI — Digital Eye Wellness Intelligence Lab';
      }
      return;
    }

    const intervalMinutes =
      snapshot.settings.reminderFrequencyMinutes || snapshot.user.preferredBreakIntervalMinutes || 30;
    const fullSecs = intervalMinutes * 60;

    if (!lastWorkerTickMsRef.current) {
      lastWorkerTickMsRef.current = Date.now();
    }

    const triggerScreenOffStop = (offAtMs: number) => {
      setBgGuardActive(false);
      setBgStoppedByScreenOff(true);
      screenOffAtMsRef.current = offAtMs;
      setBgStatusNote('Screen turned off — timer stopped.');
      document.title = 'STOPPED · EYE GUARD AI';
      writePersistedTimer({
        wasRunning: false,
        stoppedByScreenOff: true,
        secondsLeft: bgSecondsLeftRef.current,
        lastTickMs: offAtMs,
        screenOffAtMs: offAtMs,
        reminderMinutes: intervalMinutes,
      });
    };

    const startFreshNewTimerAfterAway = () => {
      bgSecondsLeftRef.current = fullSecs;
      tickAccumMsRef.current = 0;
      lastWorkerTickMsRef.current = Date.now();
      screenOffAtMsRef.current = 0;
      lastTenMinMilestoneRef.current = 0;
      setBgSecondsLeft(fullSecs);
      setBgBreakDue(false);
      setBgStoppedByScreenOff(false);
      setBgStatusNote(`Screen reopened after 5+ min — counting new ${intervalMinutes}-min timer.`);
      announceActivity(
        `Welcome back. Starting a new ${intervalMinutes}-minute timer.`,
        snapshot.settings.voiceAlertsEnabled
      );
      writePersistedTimer({
        wasRunning: true,
        stoppedByScreenOff: false,
        secondsLeft: fullSecs,
        lastTickMs: Date.now(),
        screenOffAtMs: 0,
        reminderMinutes: intervalMinutes,
      });
    };

    const handleHeartbeat = () => {
      const now = Date.now();
      const deltaMs = Math.max(0, now - lastWorkerTickMsRef.current);
      lastWorkerTickMsRef.current = now;

      // If OS/screen suspended for >= 5 minutes, stop old timer & count a brand new timer
      if (deltaMs >= NEW_TIMER_AWAY_MS) {
        startFreshNewTimerAfterAway();
        return;
      }

      // If OS/screen suspended (>= 20s worker gap), stop timer immediately instead of counting off-screen time
      if (deltaMs >= SCREEN_OFF_GAP_THRESHOLD_MS) {
        triggerScreenOffStop(now - deltaMs);
        return;
      }

      tickAccumMsRef.current += deltaMs;
      const wholeSecs = Math.floor(tickAccumMsRef.current / 1000);
      if (wholeSecs <= 0) return;
      tickAccumMsRef.current -= wholeSecs * 1000;

      const remaining = Math.max(0, bgSecondsLeftRef.current - wholeSecs);
      bgSecondsLeftRef.current = remaining;
      setBgSecondsLeft(remaining);

      if (remaining > 0) {
        const elapsedSecs = Math.max(0, fullSecs - remaining);
        const tenMinBlock = Math.floor(elapsedSecs / 600);
        if (tenMinBlock >= 1 && tenMinBlock > lastTenMinMilestoneRef.current) {
          lastTenMinMilestoneRef.current = tenMinBlock;
          fireTenMinuteCheckIn({
            elapsedMinutes: tenMinBlock * 10,
            voiceEnabled: snapshot.settings.voiceAlertsEnabled,
            browserNotifEnabled: snapshot.settings.browserNotificationsEnabled,
          });
        }
        const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
        const ss = String(remaining % 60).padStart(2, '0');
        document.title = `${mm}:${ss} · EYE GUARD AI`;
        writePersistedTimer({
          wasRunning: true,
          stoppedByScreenOff: false,
          secondsLeft: remaining,
          lastTickMs: now,
          screenOffAtMs: 0,
          reminderMinutes: intervalMinutes,
        });
      } else {
        lastTenMinMilestoneRef.current = 0;
        document.title = 'TIME COMPLETED · EYE GUARD AI';
        setBgGuardActive(false);
        setBgBreakDue(true);
        setBgStatusNote(`${intervalMinutes}-minute timer completed.`);
        writePersistedTimer(null);
        fireBackgroundBreakAlert({
          intervalMinutes,
          voiceEnabled: snapshot.settings.voiceAlertsEnabled,
          browserNotifEnabled: snapshot.settings.browserNotificationsEnabled,
        });
      }
    };

    const onFreeze = () => {
      screenOffAtMsRef.current = Date.now();
      writePersistedTimer({
        wasRunning: true,
        stoppedByScreenOff: true,
        secondsLeft: bgSecondsLeftRef.current,
        lastTickMs: screenOffAtMsRef.current,
        screenOffAtMs: screenOffAtMsRef.current,
        reminderMinutes: intervalMinutes,
      });
    };

    const onResume = () => {
      const offMs = screenOffAtMsRef.current || lastWorkerTickMsRef.current;
      const awayMs = Date.now() - offMs;
      if (awayMs >= NEW_TIMER_AWAY_MS) {
        startFreshNewTimerAfterAway();
      } else if (awayMs >= SCREEN_OFF_GAP_THRESHOLD_MS) {
        triggerScreenOffStop(offMs);
      }
    };

    const stopWorker = startBackgroundWorkerHeartbeat(handleHeartbeat);
    document.addEventListener('freeze', onFreeze);
    document.addEventListener('resume', onResume);

    return () => {
      stopWorker();
      document.removeEventListener('freeze', onFreeze);
      document.removeEventListener('resume', onResume);
    };
  }, [bgGuardActive, bgBreakDue, snapshot]);

  // Cleanup IdleDetector on unmount
  useEffect(() => {
    return () => {
      idleStopRef.current?.();
      idleStopRef.current = null;
    };
  }, []);

  // Pre-warm offscreen canvas video stream so PiP opens instantly on user click
  useEffect(() => {
    if (!snapshot) return;
    const mins =
      snapshot.settings.reminderFrequencyMinutes ?? snapshot.user.preferredBreakIntervalMinutes ?? 30;
    prepareFloatingVideo({
      active: bgGuardActive,
      breakDue: bgBreakDue,
      secondsLeft: bgSecondsLeft,
      totalSeconds: mins * 60,
      reminderMinutes: mins,
    });
  }, [snapshot, bgGuardActive, bgBreakDue, bgSecondsLeft]);

  // Keep Always-on-Top floating timer synced every second & show BREAK alert
  useEffect(() => {
    const mins =
      snapshot?.settings.reminderFrequencyMinutes ?? snapshot?.user.preferredBreakIntervalMinutes ?? 30;
    updateFloatingTimer({
      active: bgGuardActive,
      breakDue: bgBreakDue,
      secondsLeft: bgSecondsLeft,
      totalSeconds: mins * 60,
      reminderMinutes: mins,
    });
  }, [bgGuardActive, bgBreakDue, bgSecondsLeft, snapshot]);

  async function launchFloatingWindow(overrideState?: {
    active: boolean;
    breakDue: boolean;
    secondsLeft: number;
    reminderMinutes: number;
  }) {
    const mins =
      overrideState?.reminderMinutes ??
      snapshot?.settings.reminderFrequencyMinutes ??
      snapshot?.user.preferredBreakIntervalMinutes ??
      30;
    const result = await openFloatingTimer(
      {
        active: overrideState?.active ?? bgGuardActive,
        breakDue: overrideState?.breakDue ?? bgBreakDue,
        secondsLeft: overrideState?.secondsLeft ?? bgSecondsLeft,
        totalSeconds: mins * 60,
        reminderMinutes: mins,
      },
      {
        onCompleteBreak: () => {
          void handleCompleteBreakAndRestart();
        },
        onDismissBreak: () => {
          setBgBreakDue(false);
        },
        onClose: () => {
          setFloatingPinned(false);
        },
      }
    );

    if (result.mode === 'document-pip' || result.mode === 'video-pip') {
      setFloatingPinned(true);
      setFloatingNotice('');
      announceActivity(
        'Floating timer pinned on screen.',
        snapshot?.settings.voiceAlertsEnabled ?? true
      );
    } else {
      setFloatingPinned(false);
      setFloatingNotice(
        'Main-screen desktop timer widget is active at the bottom right. Open in a standalone browser tab if you also want OS Picture-in-Picture over external apps.'
      );
    }
  }

  function handleToggleFloatingTimer() {
    if (floatingPinned) {
      closeFloatingTimer();
      setFloatingPinned(false);
    } else {
      void launchFloatingWindow();
    }
  }

  async function startBackgroundGuard(customMinutes?: number, forceResetNew = false) {
    const mins =
      customMinutes ??
      snapshot?.settings.reminderFrequencyMinutes ??
      snapshot?.user.preferredBreakIntervalMinutes ??
      30;
    const fullSecs = mins * 60;
    const startSecs =
      !forceResetNew && bgStoppedByScreenOff && bgSecondsLeft > 0 && bgSecondsLeft < fullSecs
        ? bgSecondsLeft
        : fullSecs;

    const floatPromise = launchFloatingWindow({
      active: true,
      breakDue: false,
      secondsLeft: startSecs,
      reminderMinutes: mins,
    });

    bgSecondsLeftRef.current = startSecs;
    tickAccumMsRef.current = 0;
    lastWorkerTickMsRef.current = Date.now();
    screenOffAtMsRef.current = 0;
    if (forceResetNew || startSecs === fullSecs) {
      lastTenMinMilestoneRef.current = 0;
    }
    setBgSecondsLeft(startSecs);
    setBgBreakDue(false);
    setBgStoppedByScreenOff(false);
    setBgStatusNote('');
    setBgGuardActive(true);
    playGentleChime();
    announceActivity(
      forceResetNew
        ? `New timer started for ${mins} minutes.`
        : `Screen timer started for ${mins} minutes.`,
      snapshot?.settings.voiceAlertsEnabled ?? true
    );
    writePersistedTimer({
      wasRunning: true,
      stoppedByScreenOff: false,
      secondsLeft: startSecs,
      lastTickMs: Date.now(),
      screenOffAtMs: 0,
      reminderMinutes: mins,
    });

    if (!idleStopRef.current) {
      idleStopRef.current = await observeScreenLockState((locked) => {
        if (locked) {
          // User turned off / locked their desktop screen -> stop timer immediately
          setBgGuardActive(false);
          setBgStoppedByScreenOff(true);
          screenOffAtMsRef.current = Date.now();
          setBgStatusNote('Screen turned off — timer stopped.');
          writePersistedTimer({
            wasRunning: false,
            stoppedByScreenOff: true,
            secondsLeft: bgSecondsLeftRef.current,
            lastTickMs: Date.now(),
            screenOffAtMs: screenOffAtMsRef.current,
            reminderMinutes: mins,
          });
        } else {
          // User opened screen back -> if away >= 5 min, start counting a new timer!
          const awayMs = Date.now() - (screenOffAtMsRef.current || lastWorkerTickMsRef.current || Date.now());
          if (awayMs >= NEW_TIMER_AWAY_MS) {
            bgSecondsLeftRef.current = fullSecs;
            tickAccumMsRef.current = 0;
            lastWorkerTickMsRef.current = Date.now();
            screenOffAtMsRef.current = 0;
            setBgSecondsLeft(fullSecs);
            setBgBreakDue(false);
            setBgStoppedByScreenOff(false);
            setBgGuardActive(true);
            setBgStatusNote(`Screen reopened after 5+ min — counting new ${mins}-min timer.`);
            announceActivity(
              `Welcome back. Starting a new ${mins}-minute timer.`,
              snapshot?.settings.voiceAlertsEnabled ?? true
            );
          }
        }
      });
    }

    const perm = await requestDesktopNotificationPermission();
    setNotifPermission(perm);
    await floatPromise;
  }

  function stopBackgroundGuard() {
    // Manual stop/pause is silent (per user preference)
    setBgGuardActive(false);
    setBgStoppedByScreenOff(false);
    setBgBreakDue(false);
    setBgStatusNote('');
    lastTenMinMilestoneRef.current = 0;
    closeFloatingTimer();
    setFloatingPinned(false);
    const mins =
      snapshot?.settings.reminderFrequencyMinutes ?? snapshot?.user.preferredBreakIntervalMinutes ?? 30;
    bgSecondsLeftRef.current = mins * 60;
    setBgSecondsLeft(mins * 60);
    writePersistedTimer(null);
    document.title = 'EYE GUARD AI — Digital Eye Wellness Intelligence Lab';
  }

  async function handleCompleteBreakAndRestart() {
    await handleQuickBreak();
    await startBackgroundGuard(undefined, true);
  }

  function handleNavigate(page: NavPageId) {
    setActivePage(page);
    if (page === 'monitoring' || page === 'calibration') {
      setLastMonitorSubPage(page);
    }
    announceActivity(
      `Opened ${PAGE_LABELS[page] ?? page}.`,
      snapshot?.settings.voiceAlertsEnabled ?? true
    );
  }

  async function handleAuthenticated(authUser: AuthUser) {
    restoredFromStorageRef.current = false;
    setUser(authUser);
    setActivePage('dashboard');
    await loadDashboard();
  }

  async function handleLogout() {
    const voiceOk = snapshot?.settings.voiceAlertsEnabled ?? true;
    setBgGuardActive(false);
    setBgStoppedByScreenOff(false);
    setBgBreakDue(false);
    setBgStatusNote('');
    writePersistedTimer(null);
    closeFloatingTimer();
    setFloatingPinned(false);
    document.title = 'EYE GUARD AI — Digital Eye Wellness Intelligence Lab';
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setStoredToken(null);
    setUser(null);
    setSnapshot(null);
    setIsCameraLive(false);
    announceActivity('Signed out of Eye Guard AI.', voiceOk);
  }

  async function handleToggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    announceActivity(
      `Switched to ${next} theme.`,
      snapshot?.settings.voiceAlertsEnabled ?? true
    );
    if (user && snapshot) {
      apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          ...snapshot.settings,
          theme: next,
        }),
      }).catch(() => {});
    }
  }

  async function handleQuickBreak() {
    const dur = Math.max(10, snapshot?.settings.breakDurationSeconds ?? 30);
    await apiFetch('/api/breaks', {
      method: 'POST',
      body: JSON.stringify({ breakType: 'screen_rest', durationSeconds: dur }),
    });
    speakWellnessAlert(
      'Eye rest break logged. Great job resting your eyes.',
      snapshot?.settings.voiceAlertsEnabled ?? true
    );
    await loadDashboard();
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#090D16] text-slate-600 dark:text-slate-300 text-sm">
        Loading EYE GUARD AI...
      </div>
    );
  }

  if (!user || !snapshot) {
    return (
      <AuthScreen
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const reminderMins =
    snapshot.settings.reminderFrequencyMinutes || snapshot.user.preferredBreakIntervalMinutes || 30;

  return (
    <SidebarLayout
      activePage={activePage}
      onNavigate={handleNavigate}
      theme={theme}
      onToggleTheme={handleToggleTheme}
      userName={snapshot.user.fullName}
      userEmail={snapshot.user.email}
      userAvatarUrl={snapshot.user.avatarDataUrl}
      isCameraLive={isCameraLive}
      bgGuardActive={bgGuardActive}
      bgSecondsLeft={bgSecondsLeft}
      bgBreakDue={bgBreakDue}
      floatingPinned={floatingPinned}
      reminderMinutes={reminderMins}
      onToggleBgGuard={() => (bgGuardActive ? stopBackgroundGuard() : void startBackgroundGuard())}
      onToggleFloatingTimer={handleToggleFloatingTimer}
      onCompleteBgBreak={handleCompleteBreakAndRestart}
      onDismissBgBreak={() => setBgBreakDue(false)}
      onQuickBreak={handleQuickBreak}
      onLogout={handleLogout}
    >
      {activePage === 'dashboard' && (
        <DashboardPage
          snapshot={snapshot}
          theme={theme}
          bgGuardActive={bgGuardActive}
          bgStoppedByScreenOff={bgStoppedByScreenOff}
          bgSecondsLeft={bgSecondsLeft}
          bgStatusNote={bgStatusNote}
          floatingPinned={floatingPinned}
          floatingNotice={floatingNotice}
          notifPermission={notifPermission}
          onStartBgGuard={() => void startBackgroundGuard()}
          onStopBgGuard={stopBackgroundGuard}
          onResetNewTimer={() => void startBackgroundGuard(undefined, true)}
          onToggleFloatingTimer={handleToggleFloatingTimer}
          onTestNotification={async () => {
            const perm = await requestDesktopNotificationPermission();
            setNotifPermission(perm);
            fireBackgroundBreakAlert({
              intervalMinutes: reminderMins,
              voiceEnabled: snapshot.settings.voiceAlertsEnabled,
              browserNotifEnabled: true,
            });
          }}
          onNavigate={handleNavigate}
          onRefresh={loadDashboard}
        />
      )}

      <div
        className={
          activePage === 'monitoring' || activePage === 'calibration'
            ? 'block'
            : 'fixed -left-[9999px] top-0 w-[960px] opacity-0 pointer-events-none'
        }
        aria-hidden={activePage !== 'monitoring' && activePage !== 'calibration'}
      >
        <MonitorHubPage
          activeSubPage={
            activePage === 'monitoring' || activePage === 'calibration'
              ? activePage
              : lastMonitorSubPage
          }
          snapshot={snapshot}
          theme={theme}
          onCameraLiveChange={setIsCameraLive}
          onNavigate={handleNavigate}
          onRefresh={loadDashboard}
        />
      </div>

      {(activePage === 'breaks' || activePage === 'clutter') && (
        <BreakComfortHubPage
          activeSubPage={activePage}
          snapshot={snapshot}
          theme={theme}
          onNavigate={handleNavigate}
          onRefresh={loadDashboard}
        />
      )}

      {(activePage === 'reports' ||
        activePage === 'digital-twin' ||
        activePage === 'detective' ||
        activePage === 'weather' ||
        activePage === 'replay') && (
        <InsightsReportsHubPage
          activeSubPage={activePage}
          snapshot={snapshot}
          theme={theme}
          onNavigate={handleNavigate}
        />
      )}

      {(activePage === 'assistant' ||
        activePage === 'experiments' ||
        activePage === 'classroom' ||
        activePage === 'challenges') && (
        <LabCommunityHubPage
          activeSubPage={activePage}
          snapshot={snapshot}
          theme={theme}
          onNavigate={handleNavigate}
          onRefresh={loadDashboard}
        />
      )}

      {(activePage === 'profile' || activePage === 'privacy') && (
        <SettingsPrivacyHubPage
          activeSubPage={activePage}
          snapshot={snapshot}
          onNavigate={handleNavigate}
          onRefresh={loadDashboard}
          onAccountDeleted={() => {
            setBgGuardActive(false);
            setBgBreakDue(false);
            closeFloatingTimer();
            setFloatingPinned(false);
            setStoredToken(null);
            setUser(null);
            setSnapshot(null);
            announceActivity('Account permanently deleted.', true);
          }}
        />
      )}
    </SidebarLayout>
  );
}
