import { sendBrowserNotification, speakWellnessAlert } from './api';

export function playGentleChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 soft triad
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.45);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.48);
    });

    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1500);
  } catch {
    // ignore Web Audio errors
  }
}

export async function requestDesktopNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function fireBackgroundBreakAlert(options: {
  intervalMinutes: number;
  voiceEnabled: boolean;
  browserNotifEnabled: boolean;
}): void {
  const { intervalMinutes, voiceEnabled, browserNotifEnabled } = options;
  const title = 'EYE GUARD AI — Time Completed';
  const body = `Time completed! Your ${intervalMinutes}-minute screen timer is complete. Please take a break and rest your eyes.`;

  playGentleChime();
  speakWellnessAlert(body, voiceEnabled);

  if (browserNotifEnabled && typeof window !== 'undefined' && 'Notification' in window) {
    if (Notification.permission === 'granted') {
      try {
        const notif = new Notification(title, {
          body,
          tag: `eyeguard-break-${Date.now()}`,
          requireInteraction: true,
        });
        notif.onclick = () => {
          window.focus();
          notif.close();
        };
      } catch {
        void sendBrowserNotification(title, body, true);
      }
    }
  }
}

export function fireBackgroundWellnessNotice(options: {
  title: string;
  body: string;
  tag: string;
  browserNotifEnabled: boolean;
}): void {
  if (!options.browserNotifEnabled || typeof window === 'undefined' || !('Notification' in window)) {
    return;
  }
  if (!document.hidden && document.hasFocus()) {
    return;
  }
  if (Notification.permission !== 'granted') {
    return;
  }
  try {
    const notif = new Notification(options.title, {
      body: options.body,
      tag: options.tag,
    });
    notif.onclick = () => {
      window.focus();
      notif.close();
    };
  } catch {
    void sendBrowserNotification(options.title, options.body, true);
  }
}

export function fireTenMinuteCheckIn(options: {
  elapsedMinutes: number;
  voiceEnabled: boolean;
  browserNotifEnabled: boolean;
}): void {
  const { elapsedMinutes, voiceEnabled, browserNotifEnabled } = options;
  const body = `${elapsedMinutes} minutes completed. Remember to blink naturally and sit straight.`;

  playGentleChime();
  speakWellnessAlert(body, voiceEnabled, 'normal');
  fireBackgroundWellnessNotice({
    title: `EYE GUARD AI — ${elapsedMinutes}-Minute Check-In`,
    body,
    tag: 'eyeguard-10min-checkin',
    browserNotifEnabled,
  });
}

/**
 * Uses the Chromium IdleDetector API (when supported & permitted on user gesture)
 * to immediately detect when the user turns off or locks their desktop screen.
 */
export async function observeScreenLockState(
  onScreenLockChange: (locked: boolean) => void
): Promise<() => void> {
  if (typeof window === 'undefined') return () => {};
  const IdleDet = (
    window as unknown as {
      IdleDetector?: {
        requestPermission: () => Promise<PermissionState>;
        new (): {
          userState: string;
          screenState: string;
          addEventListener: (type: string, cb: () => void) => void;
          start: (opts: { threshold: number; signal?: AbortSignal }) => Promise<void>;
        };
      };
    }
  ).IdleDetector;

  if (!IdleDet) return () => {};

  try {
    const state = await IdleDet.requestPermission();
    if (state !== 'granted') return () => {};

    const controller = new AbortController();
    const detector = new IdleDet();
    let prevLocked = detector.screenState === 'locked';

    detector.addEventListener('change', () => {
      const nowLocked = detector.screenState === 'locked';
      if (nowLocked !== prevLocked) {
        prevLocked = nowLocked;
        onScreenLockChange(nowLocked);
      }
    });

    await detector.start({
      threshold: 60000,
      signal: controller.signal,
    });

    return () => controller.abort();
  } catch {
    return () => {};
  }
}

/**
 * Creates a lightweight Web Worker using a Blob URL so background ticks
 * keep firing accurately even when the browser tab is hidden or behind other apps.
 */
export function startBackgroundWorkerHeartbeat(onTick: () => void, intervalMs = 1000): () => void {
  const safeInterval = Math.max(120, Math.min(5000, Math.round(intervalMs)));
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
    try {
      const workerCode = `
        let timer = null;
        self.onmessage = (e) => {
          if (e.data === 'start') {
            if (timer) clearInterval(timer);
            timer = setInterval(() => self.postMessage('tick'), ${safeInterval});
          } else if (e.data === 'stop') {
            if (timer) clearInterval(timer);
            timer = null;
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      worker.onmessage = () => onTick();
      worker.postMessage('start');

      return () => {
        worker.postMessage('stop');
        worker.terminate();
        URL.revokeObjectURL(url);
      };
    } catch {
      // Fallback to regular interval if Worker blocked by CSP
    }
  }

  const id = window.setInterval(onTick, safeInterval);
  return () => window.clearInterval(id);
}
