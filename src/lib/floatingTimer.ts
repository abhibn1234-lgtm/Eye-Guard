export interface FloatingTimerState {
  active: boolean;
  breakDue: boolean;
  secondsLeft: number;
  totalSeconds: number;
  reminderMinutes: number;
}

export type FloatingTimerMode = 'none' | 'document-pip' | 'video-pip' | 'blocked';

interface DocumentPictureInPictureApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
  window?: Window | null;
}

interface FloatingCallbacks {
  onCompleteBreak: () => void;
  onDismissBreak: () => void;
  onClose: () => void;
}

let docPipWindow: Window | null = null;
let pipVideoEl: HTMLVideoElement | null = null;
let pipCanvasEl: HTMLCanvasElement | null = null;
let pipStream: MediaStream | null = null;
let currentMode: FloatingTimerMode = 'none';
let activeCallbacks: FloatingCallbacks | null = null;
let pipPumpStop: (() => void) | null = null;
let lastState: FloatingTimerState = {
  active: false,
  breakDue: false,
  secondsLeft: 30 * 60,
  totalSeconds: 30 * 60,
  reminderMinutes: 30,
};

function formatTime(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function pushStreamFrame() {
  if (!pipStream) return;
  const track = pipStream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  if (track && typeof track.requestFrame === 'function') {
    try {
      track.requestFrame();
    } catch {
      // ignore
    }
  }
}

function stopPipPump() {
  if (pipPumpStop) {
    pipPumpStop();
    pipPumpStop = null;
  }
}

function startPipPump() {
  stopPipPump();
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
    try {
      const code = `
        let t = setInterval(() => self.postMessage('draw'), 450);
        self.onmessage = (e) => { if (e.data === 'stop') clearInterval(t); };
      `;
      const blob = new Blob([code], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      worker.onmessage = () => {
        if (currentMode === 'video-pip' && document.pictureInPictureElement === pipVideoEl) {
          if (pipVideoEl?.paused) pipVideoEl.play().catch(() => {});
          renderCanvasFrame(lastState);
        }
      };
      pipPumpStop = () => {
        worker.postMessage('stop');
        worker.terminate();
        URL.revokeObjectURL(url);
      };
      return;
    } catch {
      // fall through
    }
  }
  const id = window.setInterval(() => {
    if (currentMode === 'video-pip' && document.pictureInPictureElement === pipVideoEl) {
      if (pipVideoEl?.paused) pipVideoEl.play().catch(() => {});
      renderCanvasFrame(lastState);
    }
  }, 450);
  pipPumpStop = () => window.clearInterval(id);
}

function renderCanvasFrame(state: FloatingTimerState) {
  if (!pipCanvasEl) return;
  const ctx = pipCanvasEl.getContext('2d', { alpha: false });
  if (!ctx) return;

  const w = pipCanvasEl.width;
  const h = pipCanvasEl.height;

  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (state.breakDue) {
    grad.addColorStop(0, '#1E1B4B');
    grad.addColorStop(1, '#451A03');
  } else {
    grad.addColorStop(0, '#090D18');
    grad.addColorStop(1, '#1A1336');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = state.breakDue ? 'rgba(245, 158, 11, 0.22)' : 'rgba(139, 92, 246, 0.22)';
  ctx.beginPath();
  ctx.arc(w * 0.85, h * 0.18, 150, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#C4B5FD';
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('EYE GUARD AI', 40, 56);

  if (state.breakDue) {
    ctx.fillStyle = '#FBBF24';
    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
    ctx.fillText('SCHEDULED EYE BREAK TIME', 40, 108);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 68px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('REST EYES', 40, 195);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '500 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${state.reminderMinutes}-minute interval reached.`, 40, 252);
    ctx.fillText('Relax your gaze and blink gently.', 40, 286);

    ctx.fillStyle = '#F59E0B';
    drawRoundedRect(ctx, 40, 314, w - 80, 12, 6);
    ctx.fill();
  } else {
    ctx.fillStyle = state.active ? '#34D399' : '#94A3B8';
    ctx.font = '600 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      state.active ? `Running · ${state.reminderMinutes}-Min Break Guard` : 'Guard Standby',
      40,
      94
    );

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 108px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(formatTime(state.secondsLeft), 40, 218);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 21px system-ui, -apple-system, sans-serif';
    ctx.fillText('Floating on screen while you use other apps', 40, 268);

    const trackX = 40;
    const trackY = 306;
    const trackW = w - 80;
    const trackH = 14;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
    drawRoundedRect(ctx, trackX, trackY, trackW, trackH, 7);
    ctx.fill();

    const pct =
      state.totalSeconds > 0
        ? Math.max(0, Math.min(1, (state.totalSeconds - state.secondsLeft) / state.totalSeconds))
        : 0;
    if (pct > 0) {
      ctx.fillStyle = '#8B5CF6';
      drawRoundedRect(ctx, trackX, trackY, Math.max(14, trackW * pct), trackH, 7);
      ctx.fill();
    }
  }

  pushStreamFrame();
}

function renderDocPipContent(state: FloatingTimerState) {
  if (!docPipWindow || docPipWindow.closed) return;
  const doc = docPipWindow.document;
  const timerEl = doc.getElementById('eg-pip-timer');
  const statusEl = doc.getElementById('eg-pip-status');
  const messageEl = doc.getElementById('eg-pip-msg');
  const barEl = doc.getElementById('eg-pip-bar');
  const actionsEl = doc.getElementById('eg-pip-actions');
  const cardEl = doc.getElementById('eg-pip-card');

  if (!timerEl || !statusEl || !messageEl || !barEl || !actionsEl || !cardEl) return;

  if (state.breakDue) {
    cardEl.style.background = 'linear-gradient(135deg, #1e1b4b 0%, #451a03 100%)';
    statusEl.textContent = 'EYE BREAK TIME';
    statusEl.style.color = '#fbbf24';
    timerEl.textContent = 'BREAK';
    messageEl.textContent = `${state.reminderMinutes}-minute screen interval reached. Rest your eyes and blink gently.`;
    barEl.style.width = '100%';
    barEl.style.background = '#f59e0b';
    actionsEl.style.display = 'flex';
  } else {
    cardEl.style.background = 'linear-gradient(135deg, #090d18 0%, #1a1336 100%)';
    statusEl.textContent = state.active ? `RUNNING · ${state.reminderMinutes}M GUARD` : 'STANDBY';
    statusEl.style.color = state.active ? '#34d399' : '#94a3b8';
    timerEl.textContent = formatTime(state.secondsLeft);
    messageEl.textContent = 'Stays visible while using other websites or apps.';
    const pct =
      state.totalSeconds > 0
        ? Math.max(0, Math.min(100, ((state.totalSeconds - state.secondsLeft) / state.totalSeconds) * 100))
        : 0;
    barEl.style.width = `${pct}%`;
    barEl.style.background = 'linear-gradient(90deg, #8b5cf6, #6366f1)';
    actionsEl.style.display = 'none';
  }
}

function buildDocPipDom(win: Window, state: FloatingTimerState) {
  const doc = win.document;
  doc.title = 'EYE GUARD AI — Floating Timer';
  doc.body.style.margin = '0';
  doc.body.style.fontFamily = 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  doc.body.style.background = '#090d18';
  doc.body.style.color = '#ffffff';
  doc.body.style.overflow = 'hidden';

  doc.body.innerHTML = `
    <div id="eg-pip-card" style="box-sizing:border-box;width:100vw;height:100vh;padding:16px 18px;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(135deg,#090d18 0%,#1a1336 100%);">
      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <span style="font-size:11px;font-weight:700;letter-spacing:0.06em;color:#c4b5fd;">EYE GUARD AI</span>
          <span id="eg-pip-status" style="font-size:11px;font-weight:700;color:#34d399;">RUNNING</span>
        </div>
        <div id="eg-pip-timer" style="margin-top:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:40px;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums;">20:00</div>
        <div id="eg-pip-msg" style="margin-top:6px;font-size:12px;line-height:1.35;color:#cbd5e1;">Stays visible while using other websites or apps.</div>
      </div>
      <div>
        <div id="eg-pip-actions" style="display:none;gap:8px;margin-bottom:10px;">
          <button id="eg-pip-complete" style="flex:1;padding:8px 10px;border:none;border-radius:8px;background:#10b981;color:#fff;font-size:12px;font-weight:700;cursor:pointer;">Log Break & Restart</button>
          <button id="eg-pip-dismiss" style="padding:8px 10px;border:1px solid rgba(255,255,255,0.25);border-radius:8px;background:transparent;color:#fde68a;font-size:12px;font-weight:600;cursor:pointer;">Dismiss</button>
        </div>
        <div style="width:100%;height:6px;border-radius:99px;background:rgba(148,163,184,0.22);overflow:hidden;">
          <div id="eg-pip-bar" style="height:100%;width:0%;border-radius:99px;background:linear-gradient(90deg,#8b5cf6,#6366f1);transition:width 0.3s ease;"></div>
        </div>
      </div>
    </div>
  `;

  doc.getElementById('eg-pip-complete')?.addEventListener('click', () => {
    activeCallbacks?.onCompleteBreak();
  });
  doc.getElementById('eg-pip-dismiss')?.addEventListener('click', () => {
    activeCallbacks?.onDismissBreak();
  });

  renderDocPipContent(state);
}

/**
 * Pre-warms the offscreen Canvas->Video stream so video.readyState >= 1 BEFORE
 * the user clicks "Pin Timer on Screen", allowing synchronous PiP activation.
 */
export function prepareFloatingVideo(initialState?: FloatingTimerState): void {
  if (typeof document === 'undefined') return;
  if (initialState) lastState = initialState;

  try {
    if (!pipCanvasEl) {
      pipCanvasEl = document.createElement('canvas');
      pipCanvasEl.width = 640;
      pipCanvasEl.height = 360;
      pipCanvasEl.style.position = 'fixed';
      pipCanvasEl.style.right = '0';
      pipCanvasEl.style.bottom = '0';
      pipCanvasEl.style.width = '2px';
      pipCanvasEl.style.height = '2px';
      pipCanvasEl.style.opacity = '0.01';
      pipCanvasEl.style.pointerEvents = 'none';
      pipCanvasEl.style.zIndex = '-1';
      document.body.appendChild(pipCanvasEl);
    }

    if (!pipVideoEl) {
      pipVideoEl = document.createElement('video');
      pipVideoEl.muted = true;
      pipVideoEl.playsInline = true;
      pipVideoEl.autoplay = true;
      // Keep inside viewport with minimal non-zero size & opacity so browser compositor decodes frames for PiP
      pipVideoEl.style.position = 'fixed';
      pipVideoEl.style.right = '0';
      pipVideoEl.style.bottom = '0';
      pipVideoEl.style.width = '4px';
      pipVideoEl.style.height = '4px';
      pipVideoEl.style.opacity = '0.01';
      pipVideoEl.style.pointerEvents = 'none';
      pipVideoEl.style.zIndex = '-1';
      document.body.appendChild(pipVideoEl);

      pipVideoEl.addEventListener('leavepictureinpicture', () => {
        stopPipPump();
        currentMode = 'none';
        activeCallbacks?.onClose();
      });
    }

    if (!pipStream && typeof pipCanvasEl.captureStream === 'function') {
      pipStream = pipCanvasEl.captureStream(10);
      pipVideoEl.srcObject = pipStream;
    }

    // Draw AFTER captureStream so a real frame enters the stream & triggers loadedmetadata
    renderCanvasFrame(lastState);
    pipVideoEl.play().catch(() => {});
  } catch {
    // ignore warmup errors
  }
}

async function ensureVideoReady(): Promise<void> {
  prepareFloatingVideo(lastState);
  if (!pipVideoEl) return;

  if (pipVideoEl.readyState >= 1) {
    renderCanvasFrame(lastState);
    await pipVideoEl.play().catch(() => {});
    return;
  }

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearInterval(pulse);
      window.clearTimeout(timeout);
      resolve();
    };
    const pulse = window.setInterval(() => {
      renderCanvasFrame(lastState);
      if (pipVideoEl && pipVideoEl.readyState >= 1) finish();
    }, 50);
    const timeout = window.setTimeout(finish, 1200);
    pipVideoEl?.addEventListener('loadedmetadata', finish, { once: true });
    renderCanvasFrame(lastState);
  });

  await pipVideoEl.play().catch(() => {});
}

export async function openFloatingTimer(
  initialState: FloatingTimerState,
  callbacks: FloatingCallbacks
): Promise<{ mode: FloatingTimerMode; error?: string }> {
  activeCallbacks = callbacks;
  lastState = initialState;

  if (currentMode === 'document-pip' && docPipWindow && !docPipWindow.closed) {
    renderDocPipContent(initialState);
    return { mode: 'document-pip' };
  }
  if (currentMode === 'video-pip' && document.pictureInPictureElement) {
    renderCanvasFrame(initialState);
    return { mode: 'video-pip' };
  }

  // Tier 1: Document Picture-in-Picture (top-level browser tab interactive window)
  const docPipApi = (window as unknown as { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
  const isTopLevel = typeof window !== 'undefined' && window.self === window.top;

  if (isTopLevel && docPipApi?.requestWindow) {
    try {
      const pipWin = await docPipApi.requestWindow({ width: 320, height: 196 });
      docPipWindow = pipWin;
      currentMode = 'document-pip';
      buildDocPipDom(pipWin, initialState);
      pipWin.addEventListener('pagehide', () => {
        if (docPipWindow === pipWin) {
          docPipWindow = null;
          currentMode = 'none';
          activeCallbacks?.onClose();
        }
      });
      return { mode: 'document-pip' };
    } catch {
      // Fall through to Video Picture-in-Picture
    }
  }

  // Tier 2: Canvas-to-Video Picture-in-Picture fallback
  if (typeof document !== 'undefined' && document.pictureInPictureEnabled) {
    try {
      if (!pipVideoEl || pipVideoEl.readyState < 1) {
        await ensureVideoReady();
      } else {
        renderCanvasFrame(initialState);
        if (pipVideoEl.paused) {
          await pipVideoEl.play().catch(() => {});
        }
      }
      if (!pipVideoEl) throw new Error('Video element unavailable');
      renderCanvasFrame(initialState);
      if (pipVideoEl.paused) {
        await pipVideoEl.play().catch(() => {});
      }
      await pipVideoEl.requestPictureInPicture();
      currentMode = 'video-pip';
      renderCanvasFrame(initialState);
      startPipPump();
      window.setTimeout(() => renderCanvasFrame(lastState), 120);
      window.setTimeout(() => renderCanvasFrame(lastState), 350);
      return { mode: 'video-pip' };
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Browser blocked Picture-in-Picture floating window in this frame.';
      currentMode = 'blocked';
      return { mode: 'blocked', error: msg };
    }
  }

  currentMode = 'blocked';
  return {
    mode: 'blocked',
    error: 'Picture-in-Picture is blocked or unsupported in this window.',
  };
}

export function updateFloatingTimer(state: FloatingTimerState): void {
  lastState = state;
  if (currentMode === 'document-pip') {
    if (docPipWindow && !docPipWindow.closed) {
      renderDocPipContent(state);
    } else {
      docPipWindow = null;
      currentMode = 'none';
    }
  } else if (currentMode === 'video-pip') {
    if (document.pictureInPictureElement === pipVideoEl) {
      renderCanvasFrame(state);
    } else {
      stopPipPump();
      currentMode = 'none';
    }
  }
}

export function closeFloatingTimer(): void {
  stopPipPump();
  if (docPipWindow && !docPipWindow.closed) {
    docPipWindow.close();
  }
  docPipWindow = null;

  if (typeof document !== 'undefined' && document.pictureInPictureElement === pipVideoEl) {
    document.exitPictureInPicture().catch(() => {});
  }
  currentMode = 'none';
}

export function getFloatingTimerMode(): FloatingTimerMode {
  return currentMode;
}
