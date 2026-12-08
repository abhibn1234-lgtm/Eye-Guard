import React, { useEffect, useRef, useState } from 'react';
import { Line } from 'react-chartjs-2';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Droplets,
  Eye,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { analyzeLandmarksFrame, getFaceLandmarker, type FrameVisionMetrics } from '../../lib/vision';
import { announceActivity, apiFetch, speakWellnessAlert } from '../../lib/api';
import {
  fireBackgroundBreakAlert,
  fireBackgroundWellnessNotice,
  fireTenMinuteCheckIn,
  playGentleChime,
  requestDesktopNotificationPermission,
  startBackgroundWorkerHeartbeat,
} from '../../lib/backgroundGuard';
import { chartThemeColors, ensureChartsRegistered } from '../ChartSetup';
import type { DashboardSnapshot, NavPageId } from '../../types';

const IRRITATION_VOICE_MESSAGE =
  'Attention! Your eyes may be experiencing irritation. Please take a break.';
const IRRITATION_COOLDOWN_MS = 45000;

ensureChartsRegistered();

interface MonitoringProps {
  mode: 'monitoring' | 'calibration';
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
  onCameraLiveChange: (live: boolean) => void;
  onNavigate: (page: NavPageId) => void;
  onRefresh: () => Promise<void>;
}

export function MonitoringAndCalibrationPage({
  mode,
  snapshot,
  theme,
  onCameraLiveChange,
  onNavigate,
  onRefresh,
}: MonitoringProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const bgCameraWorkerStopRef = useRef<(() => void) | null>(null);
  const lastLandmarkerTsRef = useRef<number>(0);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [modelLoading, setModelLoading] = useState(false);
  const [metrics, setMetrics] = useState<FrameVisionMetrics | null>(null);

  // Calibration state
  const [calibrating, setCalibrating] = useState(false);
  const [calibrationProgress, setCalibrationProgress] = useState(0);
  const [calibrationSamples, setCalibrationSamples] = useState<{
    ears: number[];
    iors: number[];
    light: number[];
    stab: number[];
    faces: number;
    total: number;
  }>({ ears: [], iors: [], light: [], stab: [], faces: 0, total: 0 });
  const [calibrationResult, setCalibrationResult] = useState<{
    status: string;
    lighting: number;
    stability: number;
  } | null>(null);

  // Live focus-gated monitoring session state
  const [sessionActive, setSessionActive] = useState(false); // session open (counting or paused)
  const [sessionCounting, setSessionCounting] = useState(false); // actively counting focused seconds
  const [pauseReasonMsg, setPauseReasonMsg] = useState('');
  const [autoFocusGate, setAutoFocusGate] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [totalBlinks, setTotalBlinks] = useState(0);
  const [reliableSec, setReliableSec] = useState(0);
  const [blinkHistory, setBlinkHistory] = useState<Array<{ label: string; blinks: number; confidence: number }>>([]);
  const [savingSession, setSavingSession] = useState(false);
  const [sessionSavedMsg, setSessionSavedMsg] = useState('');
  const [minDistanceCm, setMinDistanceCm] = useState<number | null>(null);
  const [distanceAlertMsg, setDistanceAlertMsg] = useState('');
  const [postureAlertMsg, setPostureAlertMsg] = useState('');

  // Eye redness identification (Step 1: check if eyes are red or not)
  const [rednessCheck, setRednessCheck] = useState<{
    status: 'idle' | 'scanning' | 'not_red' | 'red_detected';
    samplesCollected: number;
    avgRednessScore: number;
  }>({ status: 'idle', samplesCollected: 0, avgRednessScore: 0 });

  // Eye irritation (redness / watering) alert & cooldown state
  const [irritationAlert, setIrritationAlert] = useState<{
    active: boolean;
    reasons: string[];
    source: 'camera' | 'manual';
    triggeredAtMs: number;
  } | null>(null);
  const [manualSymptomRedness, setManualSymptomRedness] = useState(true);
  const [manualSymptomWatering, setManualSymptomWatering] = useState(false);
  const [manualSymptomDryness, setManualSymptomDryness] = useState(false);
  const [cooldownRemainingSec, setCooldownRemainingSec] = useState(0);

  // Manual fallback form
  const [manualMinutes, setManualMinutes] = useState('30');
  const [manualPosture, setManualPosture] = useState<'aligned' | 'forward_lean' | 'tilted' | 'untracked'>('aligned');
  const [manualNotes, setManualNotes] = useState('');

  const prevCenterRef = useRef<{ x: number; y: number } | null>(null);
  const wasBlinkFrameRef = useRef(false);
  const sessionStartRef = useRef<string>('');
  const intervalBlinksRef = useRef(0);
  const intervalConfSumRef = useRef(0);
  const intervalConfCountRef = useRef(0);
  const latestMetricsRef = useRef<FrameVisionMetrics | null>(null);

  // Segment-based elapsed timing so paused/unfocused time is NEVER counted
  const accumulatedSecRef = useRef<number>(0);
  const activeSegmentStartMsRef = useRef<number>(0);
  const lastElapsedTickRef = useRef<number>(0);
  const lastBucketNumberRef = useRef<number>(0);
  const breakTriggeredAtBlockRef = useRef<number>(0);
  const tenMinTriggeredAtBlockRef = useRef<number>(0);

  const sessionActiveRef = useRef(false);
  const sessionCountingRef = useRef(false);
  const autoFocusGateRef = useRef(true);
  const modeRef = useRef(mode);
  sessionActiveRef.current = sessionActive;
  sessionCountingRef.current = sessionCounting;
  autoFocusGateRef.current = autoFocusGate;
  modeRef.current = mode;

  const focusPendingRef = useRef<{ focusing: boolean | null; sinceMs: number; reason: string }>({
    focusing: null,
    sinceMs: 0,
    reason: '',
  });

  const distancePendingRef = useRef<{ category: 'too_close' | 'too_far' | 'optimal' | null; sinceMs: number }>({
    category: null,
    sinceMs: 0,
  });
  const lastDistanceAnnouncedRef = useRef<{ category: 'too_close' | 'too_far' | null; atMs: number }>({
    category: null,
    atMs: 0,
  });
  const posturePendingRef = useRef<{ label: string | null; sinceMs: number }>({ label: null, sinceMs: 0 });
  const lastPostureAnnouncedMsRef = useRef<number>(0);
  const wasPoorPostureRef = useRef<boolean>(false);

  const irritationPendingSinceRef = useRef<number>(0);
  const lastIrritationAnnouncedMsRef = useRef<number>(0);
  const rednessSamplesRef = useRef<{ scores: number[]; redCount: number }>({ scores: [], redCount: 0 });
  const rednessScanDoneRef = useRef<boolean>(false);

  const unrecognizedPendingSinceRef = useRef<number>(0);
  const lastUnrecognizedAnnouncedMsRef = useRef<number>(0);
  const wasUnrecognizedFaceRef = useRef<boolean>(false);
  const extraOtherFacePendingSinceRef = useRef<number>(0);
  const lastExtraOtherFaceAnnouncedMsRef = useRef<number>(0);

  const voiceEnabledRef = useRef(snapshot.settings.voiceAlertsEnabled);
  voiceEnabledRef.current = snapshot.settings.voiceAlertsEnabled;

  const browserNotifEnabledRef = useRef(snapshot.settings.browserNotificationsEnabled);
  browserNotifEnabledRef.current = snapshot.settings.browserNotificationsEnabled;

  const userFaceSignatureRef = useRef<number[]>(snapshot.user.faceSignature ?? []);
  userFaceSignatureRef.current = snapshot.user.faceSignature ?? [];

  const baselineEar = snapshot.latestCalibration?.baseline_ear ?? 0.24;
  const baselineIor = snapshot.latestCalibration?.baseline_inter_ocular_ratio ?? 0;

  function triggerIrritationAlert(reasons: string[], source: 'camera' | 'manual', forceSpeak = false) {
    const nowMs = Date.now();
    const inCooldown = nowMs - lastIrritationAnnouncedMsRef.current < IRRITATION_COOLDOWN_MS;
    setIrritationAlert({
      active: true,
      reasons: reasons.length > 0 ? reasons : ['Possible signs of eye irritation'],
      source,
      triggeredAtMs: nowMs,
    });

    if (forceSpeak || !inCooldown) {
      lastIrritationAnnouncedMsRef.current = nowMs;
      setCooldownRemainingSec(Math.ceil(IRRITATION_COOLDOWN_MS / 1000));
      playGentleChime();
      speakWellnessAlert(IRRITATION_VOICE_MESSAGE, voiceEnabledRef.current, 'urgent');
      fireBackgroundWellnessNotice({
        title: 'EYE GUARD AI — Eye Irritation Warning',
        body: IRRITATION_VOICE_MESSAGE,
        tag: 'eyeguard-irritation',
        browserNotifEnabled: browserNotifEnabledRef.current,
      });
    }
  }

  function handleRepeatIrritationVoice() {
    lastIrritationAnnouncedMsRef.current = Date.now();
    setCooldownRemainingSec(Math.ceil(IRRITATION_COOLDOWN_MS / 1000));
    playGentleChime();
    speakWellnessAlert(IRRITATION_VOICE_MESSAGE, true, 'urgent');
  }

  async function handleEnableVoiceAndRepeat() {
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ voiceAlertsEnabled: true }),
      });
      await onRefresh();
    } catch {
      // still speak below
    }
    handleRepeatIrritationVoice();
  }

  async function handleTakeIrritationBreak() {
    const durationSec = snapshot.settings.breakDurationSeconds || 25;
    try {
      await apiFetch('/api/breaks', {
        method: 'POST',
        body: JSON.stringify({
          breakType: 'irritation_relief_break',
          durationSeconds: durationSec,
          completed: true,
          notes: irritationAlert?.reasons.join(', ') || 'Irritation relief break',
        }),
      });
      setIrritationAlert(null);
      setSessionSavedMsg('Rest break logged. Take a moment away from the display until your eyes feel comfortable.');
      await onRefresh();
    } catch {
      setIrritationAlert(null);
    }
  }

  function handleManualSymptomSubmit(e: React.FormEvent) {
    e.preventDefault();
    const chosen: string[] = [];
    if (manualSymptomRedness) chosen.push('Reported eye redness');
    if (manualSymptomWatering) chosen.push('Reported eye watering');
    if (manualSymptomDryness) chosen.push('Reported dryness or discomfort');
    if (chosen.length === 0) {
      chosen.push('Reported general eye irritation');
    }
    triggerIrritationAlert(chosen, 'manual', true);
  }

  function handleRestartRednessCheck() {
    rednessSamplesRef.current = { scores: [], redCount: 0 };
    rednessScanDoneRef.current = false;
    irritationPendingSinceRef.current = 0;
    setRednessCheck({ status: 'scanning', samplesCollected: 0, avgRednessScore: 0 });
  }

  function flushActiveSegment() {
    if (activeSegmentStartMsRef.current > 0) {
      const segSec = Math.max(0, Math.floor((Date.now() - activeSegmentStartMsRef.current) / 1000));
      accumulatedSecRef.current += segSec;
      activeSegmentStartMsRef.current = 0;
      setElapsedSec(accumulatedSecRef.current);
      lastElapsedTickRef.current = accumulatedSecRef.current;
    }
  }

  function pauseCountingForFocus(reason: string, speakNotice = true) {
    if (!sessionCountingRef.current) return;
    flushActiveSegment();
    sessionCountingRef.current = false;
    setSessionCounting(false);
    setPauseReasonMsg(reason);
    if (speakNotice) {
      announceActivity(`Timer paused. ${reason}`, voiceEnabledRef.current);
    }
  }

  function startOrResumeCounting(isAuto: boolean) {
    if (!sessionActiveRef.current) {
      accumulatedSecRef.current = 0;
      lastElapsedTickRef.current = 0;
      lastBucketNumberRef.current = 0;
      breakTriggeredAtBlockRef.current = 0;
      tenMinTriggeredAtBlockRef.current = 0;
      intervalBlinksRef.current = 0;
      intervalConfSumRef.current = 0;
      intervalConfCountRef.current = 0;
      sessionStartRef.current = new Date().toISOString();
      setSessionSavedMsg('');
      setElapsedSec(0);
      setTotalBlinks(0);
      setReliableSec(0);
      setBlinkHistory([]);
      setMinDistanceCm(null);
      sessionActiveRef.current = true;
      setSessionActive(true);
      activeSegmentStartMsRef.current = Date.now();
      sessionCountingRef.current = true;
      setSessionCounting(true);
      setPauseReasonMsg('');
      announceActivity(
        isAuto ? 'Focus detected. Screen timer started.' : 'Monitoring session started.',
        voiceEnabledRef.current
      );
      return;
    }

    if (!sessionCountingRef.current) {
      activeSegmentStartMsRef.current = Date.now();
      sessionCountingRef.current = true;
      setSessionCounting(true);
      setPauseReasonMsg('');
      announceActivity(
        isAuto ? 'Focus resumed. Screen timer running.' : 'Monitoring session resumed.',
        voiceEnabledRef.current
      );
    }
  }

  function stopCamera(announce = true) {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (bgCameraWorkerStopRef.current) {
      bgCameraWorkerStopRef.current();
      bgCameraWorkerStopRef.current = null;
    }
    lastLandmarkerTsRef.current = 0;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (sessionCountingRef.current) {
      pauseCountingForFocus('Camera stopped.', false);
    }
    setCameraActive(false);
    setCalibrating(false);
    setDistanceAlertMsg('');
    setPostureAlertMsg('');
    posturePendingRef.current = { label: null, sinceMs: 0 };
    lastPostureAnnouncedMsRef.current = 0;
    wasPoorPostureRef.current = false;
    irritationPendingSinceRef.current = 0;
    rednessSamplesRef.current = { scores: [], redCount: 0 };
    rednessScanDoneRef.current = false;
    setRednessCheck({ status: 'idle', samplesCollected: 0, avgRednessScore: 0 });
    unrecognizedPendingSinceRef.current = 0;
    lastUnrecognizedAnnouncedMsRef.current = 0;
    wasUnrecognizedFaceRef.current = false;
    extraOtherFacePendingSinceRef.current = 0;
    lastExtraOtherFaceAnnouncedMsRef.current = 0;
    distancePendingRef.current = { category: null, sinceMs: 0 };
    lastDistanceAnnouncedRef.current = { category: null, atMs: 0 };
    focusPendingRef.current = { focusing: null, sinceMs: 0, reason: '' };
    onCameraLiveChange(false);
    if (announce) {
      announceActivity('Camera monitoring stopped.', voiceEnabledRef.current);
    }
  }

  useEffect(() => {
    return () => {
      stopCamera(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update visible cooldown countdown when an irritation warning banner is showing
  useEffect(() => {
    if (!irritationAlert?.active) return;
    const id = window.setInterval(() => {
      const rem = Math.max(
        0,
        Math.ceil((IRRITATION_COOLDOWN_MS - (Date.now() - lastIrritationAnnouncedMsRef.current)) / 1000)
      );
      setCooldownRemainingSec(rem);
    }, 1000);
    return () => window.clearInterval(id);
  }, [irritationAlert]);

  async function startCamera() {
    setCameraError('');
    setSessionSavedMsg('');
    setMinDistanceCm(null);
    setDistanceAlertMsg('');
    setPostureAlertMsg('');
    setPauseReasonMsg('');
    distancePendingRef.current = { category: null, sinceMs: 0 };
    lastDistanceAnnouncedRef.current = { category: null, atMs: 0 };
    posturePendingRef.current = { label: null, sinceMs: 0 };
    lastPostureAnnouncedMsRef.current = 0;
    wasPoorPostureRef.current = false;
    focusPendingRef.current = { focusing: null, sinceMs: 0, reason: '' };

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Webcam API is unavailable in this browser context. Use Manual Monitoring Mode below.');
      return;
    }

    setModelLoading(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const landmarker = await getFaceLandmarker();
      rednessSamplesRef.current = { scores: [], redCount: 0 };
      rednessScanDoneRef.current = false;
      setRednessCheck({ status: 'scanning', samplesCollected: 0, avgRednessScore: 0 });
      lastLandmarkerTsRef.current = 0;
      if (
        browserNotifEnabledRef.current &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
      ) {
        void requestDesktopNotificationPermission();
      }
      setCameraActive(true);
      onCameraLiveChange(true);
      setModelLoading(false);
      announceActivity(
        modeRef.current === 'calibration'
          ? 'Camera enabled. Run calibration while facing your screen.'
          : 'Camera enabled. Checking whether your eyes are red first.',
        voiceEnabledRef.current
      );

      let lastProcessed = 0;
      const processVideoFrame = () => {
        if (!videoRef.current || !streamRef.current) return;
        if (videoRef.current.paused) {
          void videoRef.current.play().catch(() => {});
        }
        const frameNow = performance.now();
        if (frameNow - lastProcessed >= 110 && videoRef.current.readyState >= 2) {
          lastProcessed = frameNow;
          const monotonicTs = Math.max(lastLandmarkerTsRef.current + 1, Math.round(frameNow));
          lastLandmarkerTsRef.current = monotonicTs;
          try {
            const { metrics: frameMetrics, nextCenter } = analyzeLandmarksFrame({
              landmarker,
              video: videoRef.current,
              sampleCanvas: sampleCanvasRef.current,
              timestampMs: monotonicTs,
              prevCenter: prevCenterRef.current,
              baselineEar,
              baselineInterOcular: baselineIor,
              userFaceSignature: userFaceSignatureRef.current,
            });
            prevCenterRef.current = nextCenter;
            latestMetricsRef.current = frameMetrics;
            setMetrics(frameMetrics);

            const nowMs = Date.now();

            // Unrecognized / other face voice announcement (works in both monitoring and standby)
            if (frameMetrics.faceDetected && !frameMetrics.isLoggedInUserPresent) {
              extraOtherFacePendingSinceRef.current = 0;
              if (unrecognizedPendingSinceRef.current === 0) {
                unrecognizedPendingSinceRef.current = nowMs;
              } else if (nowMs - unrecognizedPendingSinceRef.current >= 1100) {
                if (
                  !wasUnrecognizedFaceRef.current ||
                  nowMs - lastUnrecognizedAnnouncedMsRef.current >= 25000
                ) {
                  wasUnrecognizedFaceRef.current = true;
                  lastUnrecognizedAnnouncedMsRef.current = nowMs;
                  speakWellnessAlert('Face not recognised.', voiceEnabledRef.current, 'urgent');
                  fireBackgroundWellnessNotice({
                    title: 'EYE GUARD AI — Identity Alert',
                    body: 'Face not recognised.',
                    tag: 'eyeguard-identity',
                    browserNotifEnabled: browserNotifEnabledRef.current,
                  });
                }
              }
            } else if (
              frameMetrics.faceDetected &&
              frameMetrics.isLoggedInUserPresent &&
              frameMetrics.numFacesDetected > 1
            ) {
              unrecognizedPendingSinceRef.current = 0;
              wasUnrecognizedFaceRef.current = false;
              if (extraOtherFacePendingSinceRef.current === 0) {
                extraOtherFacePendingSinceRef.current = nowMs;
              } else if (
                nowMs - extraOtherFacePendingSinceRef.current >= 1500 &&
                nowMs - lastExtraOtherFaceAnnouncedMsRef.current >= 30000
              ) {
                lastExtraOtherFaceAnnouncedMsRef.current = nowMs;
                announceActivity(
                  'Other face not recognised. Tracking logged-in user only.',
                  voiceEnabledRef.current
                );
              }
            } else {
              unrecognizedPendingSinceRef.current = 0;
              extraOtherFacePendingSinceRef.current = 0;
              if (frameMetrics.faceDetected && frameMetrics.isLoggedInUserPresent) {
                wasUnrecognizedFaceRef.current = false;
              }
            }

            // Focus-gated automatic timer (Monitoring mode only)
            if (modeRef.current === 'monitoring' && autoFocusGateRef.current) {
              const canCountNow =
                frameMetrics.faceDetected &&
                frameMetrics.isLoggedInUserPresent &&
                frameMetrics.isFocusingOnScreen;

              const currentReason = !frameMetrics.faceDetected
                ? 'No face in front of camera.'
                : !frameMetrics.isLoggedInUserPresent
                  ? 'Face not recognised — ignoring other viewer.'
                  : !frameMetrics.isFocusingOnScreen
                    ? 'You are not focusing on the screen.'
                    : '';

              if (focusPendingRef.current.focusing !== canCountNow) {
                focusPendingRef.current = {
                  focusing: canCountNow,
                  sinceMs: nowMs,
                  reason: currentReason,
                };
              } else {
                const heldMs = nowMs - focusPendingRef.current.sinceMs;
                if (canCountNow && heldMs >= 1200 && !sessionCountingRef.current) {
                  startOrResumeCounting(true);
                } else if (!canCountNow && heldMs >= 1500 && sessionCountingRef.current) {
                  // When unrecognized face already announced 'Face not recognised.', pause quietly without cutting off that speech
                  pauseCountingForFocus(
                    currentReason || 'You are not focusing on the screen.',
                    frameMetrics.isLoggedInUserPresent
                  );
                }
              }
            }

            // Distance alerts only for the logged-in user
            if (
              frameMetrics.faceDetected &&
              frameMetrics.isLoggedInUserPresent &&
              frameMetrics.confidenceLevel !== 'low' &&
              frameMetrics.estimatedDistanceCm !== null
            ) {
              const cm = frameMetrics.estimatedDistanceCm;
              setMinDistanceCm((prev) => (prev === null ? cm : Math.min(prev, cm)));

              const cat = frameMetrics.distanceCategory;
              if (cat === 'too_close' || cat === 'too_far') {
                if (distancePendingRef.current.category !== cat) {
                  distancePendingRef.current = { category: cat, sinceMs: nowMs };
                } else if (nowMs - distancePendingRef.current.sinceMs >= 1500) {
                  const bannerText =
                    cat === 'too_close'
                      ? `Too close to display (~${cm} cm). Minimum safe distance is 30 cm — please move back.`
                      : `Too far from display (~${cm} cm). Please move slightly closer for comfortable viewing.`;
                  setDistanceAlertMsg(bannerText);

                  if (
                    lastDistanceAnnouncedRef.current.category !== cat ||
                    nowMs - lastDistanceAnnouncedRef.current.atMs >= 20000
                  ) {
                    lastDistanceAnnouncedRef.current = { category: cat, atMs: nowMs };
                    const spokenText =
                      cat === 'too_close'
                        ? `You are too close to the display, about ${cm} centimeters. Minimum safe distance is 30 centimeters. Please move back.`
                        : `You are too far from the display, about ${cm} centimeters. Please move slightly closer.`;
                    speakWellnessAlert(spokenText, voiceEnabledRef.current);
                    fireBackgroundWellnessNotice({
                      title: 'EYE GUARD AI — Screen Distance Alert',
                      body: bannerText,
                      tag: 'eyeguard-distance',
                      browserNotifEnabled: browserNotifEnabledRef.current,
                    });
                  }
                }
              } else {
                if (lastDistanceAnnouncedRef.current.category !== null) {
                  if (distancePendingRef.current.category !== 'optimal') {
                    distancePendingRef.current = { category: 'optimal', sinceMs: nowMs };
                  } else if (nowMs - distancePendingRef.current.sinceMs >= 1500) {
                    lastDistanceAnnouncedRef.current = { category: null, atMs: nowMs };
                    announceActivity('Screen distance is comfortable again.', voiceEnabledRef.current);
                  }
                } else {
                  distancePendingRef.current = { category: null, sinceMs: 0 };
                }
                setDistanceAlertMsg('');
              }

              // Posture announcement when sitting slanted, tilted, slouched, or leaning forward (sustained >= 1.8s, 20s cooldown)
              if (frameMetrics.postureLabel === 'tilted' || frameMetrics.postureLabel === 'forward_lean') {
                if (posturePendingRef.current.label !== frameMetrics.postureLabel) {
                  posturePendingRef.current = { label: frameMetrics.postureLabel, sinceMs: nowMs };
                } else if (nowMs - posturePendingRef.current.sinceMs >= 1800) {
                  const reasonMsg =
                    frameMetrics.postureWarningReason || 'Sitting slanted — please sit straight.';
                  setPostureAlertMsg(reasonMsg);
                  if (
                    !wasPoorPostureRef.current ||
                    nowMs - lastPostureAnnouncedMsRef.current >= 20000
                  ) {
                    wasPoorPostureRef.current = true;
                    lastPostureAnnouncedMsRef.current = nowMs;
                    speakWellnessAlert('Please sit straight.', voiceEnabledRef.current, 'urgent');
                    fireBackgroundWellnessNotice({
                      title: 'EYE GUARD AI — Posture Alert',
                      body: `Please sit straight. ${reasonMsg}`,
                      tag: 'eyeguard-posture',
                      browserNotifEnabled: browserNotifEnabledRef.current,
                    });
                  }
                }
              } else {
                if (wasPoorPostureRef.current) {
                  if (posturePendingRef.current.label !== 'aligned') {
                    posturePendingRef.current = { label: 'aligned', sinceMs: nowMs };
                  } else if (nowMs - posturePendingRef.current.sinceMs >= 1000) {
                    wasPoorPostureRef.current = false;
                    setPostureAlertMsg('');
                  }
                } else {
                  posturePendingRef.current = { label: null, sinceMs: 0 };
                  setPostureAlertMsg('');
                }
              }
            } else {
              distancePendingRef.current = { category: null, sinceMs: 0 };
              setDistanceAlertMsg('');
              posturePendingRef.current = { label: null, sinceMs: 0 };
              setPostureAlertMsg('');
            }

            // Step 1: Identify whether user's eyes are red or not across 12 clean open-eye frames
            if (!rednessScanDoneRef.current) {
              if (
                frameMetrics.faceDetected &&
                frameMetrics.isLoggedInUserPresent &&
                frameMetrics.confidenceLevel !== 'low' &&
                frameMetrics.eyeRednessStatus !== 'unclear'
              ) {
                rednessSamplesRef.current.scores.push(frameMetrics.rednessScore);
                if (frameMetrics.eyesRed) {
                  rednessSamplesRef.current.redCount += 1;
                }
                const count = rednessSamplesRef.current.scores.length;
                const avg = Math.round(
                  rednessSamplesRef.current.scores.reduce((a, b) => a + b, 0) / count
                );
                if (count >= 12) {
                  rednessScanDoneRef.current = true;
                  const eyesAreRed = rednessSamplesRef.current.redCount >= 7 || avg >= 60;
                  if (eyesAreRed) {
                    setRednessCheck({
                      status: 'red_detected',
                      samplesCollected: 12,
                      avgRednessScore: avg,
                    });
                    triggerIrritationAlert(
                      ['Eye redness identified during eye check'],
                      'camera',
                      true
                    );
                  } else {
                    setRednessCheck({
                      status: 'not_red',
                      samplesCollected: 12,
                      avgRednessScore: avg,
                    });
                    announceActivity(
                      'Eye check complete. Your eyes appear clear and not red.',
                      voiceEnabledRef.current
                    );
                  }
                } else {
                  setRednessCheck({
                    status: 'scanning',
                    samplesCollected: count,
                    avgRednessScore: avg,
                  });
                }
              }
            } else {
              // Ongoing redness / watering irritation detection (sustained >= 2.2s, 45s cooldown)
              if (
                frameMetrics.faceDetected &&
                frameMetrics.isLoggedInUserPresent &&
                frameMetrics.confidenceLevel !== 'low' &&
                frameMetrics.irritationDetected
              ) {
                if (irritationPendingSinceRef.current === 0) {
                  irritationPendingSinceRef.current = nowMs;
                } else if (nowMs - irritationPendingSinceRef.current >= 2200) {
                  if (frameMetrics.eyesRed) {
                    setRednessCheck((prev) => ({
                      status: 'red_detected',
                      samplesCollected: prev.samplesCollected || 12,
                      avgRednessScore: frameMetrics.rednessScore,
                    }));
                  }
                  if (nowMs - lastIrritationAnnouncedMsRef.current >= IRRITATION_COOLDOWN_MS) {
                    triggerIrritationAlert(frameMetrics.irritationReasons, 'camera', false);
                  }
                }
              } else {
                irritationPendingSinceRef.current = 0;
              }
            }

            // Draw local landmark overlay (never stored)
            const canvas = overlayRef.current;
            if (canvas && videoRef.current && !document.hidden) {
              canvas.width = videoRef.current.videoWidth || 640;
              canvas.height = videoRef.current.videoHeight || 480;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                if (frameMetrics.landmarks) {
                  ctx.fillStyle = !frameMetrics.isLoggedInUserPresent
                    ? '#EF4444'
                    : frameMetrics.isFocusingOnScreen
                      ? '#10B981'
                      : '#F59E0B';
                  for (const pt of frameMetrics.landmarks) {
                    ctx.beginPath();
                    ctx.arc((1 - pt.x) * canvas.width, pt.y * canvas.height, 3, 0, Math.PI * 2);
                    ctx.fill();
                  }
                }
              }
            }

            // Blink rising-edge counter ONLY for logged-in user when tracking confidence is acceptable
            if (
              frameMetrics.faceDetected &&
              frameMetrics.isLoggedInUserPresent &&
              frameMetrics.confidenceLevel !== 'low'
            ) {
              if (frameMetrics.isBlinkFrame && !wasBlinkFrameRef.current) {
                wasBlinkFrameRef.current = true;
                setTotalBlinks((c) => c + 1);
                intervalBlinksRef.current += 1;
              } else if (!frameMetrics.isBlinkFrame) {
                wasBlinkFrameRef.current = false;
              }
            } else {
              wasBlinkFrameRef.current = false;
            }
          } catch {
            // ignore transient frame read errors
          }
        }
      };

      const loop = () => {
        processVideoFrame();
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);

      // Web Worker heartbeat keeps posture, distance, redness, and focus tracking active even while using other apps or tabs
      bgCameraWorkerStopRef.current = startBackgroundWorkerHeartbeat(() => {
        processVideoFrame();
      }, 300);
    } catch (err: unknown) {
      setModelLoading(false);
      stopCamera(false);
      const msg =
        err instanceof Error
          ? err.message
          : 'Camera permission was denied or no webcam device was detected.';
      setCameraError(`${msg} You can continue using Manual Monitoring Mode.`);
    }
  }

  // Calibration sampling loop
  useEffect(() => {
    if (!calibrating || !cameraActive) return;
    const timer = window.setInterval(() => {
      const m = latestMetricsRef.current;
      setCalibrationSamples((prev) => {
        const total = prev.total + 1;
        const pct = Math.min(100, Math.round((total / 20) * 100));
        setCalibrationProgress(pct);
        return {
          ears: m?.faceDetected ? [...prev.ears, m.ear] : prev.ears,
          iors: m?.faceDetected ? [...prev.iors, m.interOcularRatio] : prev.iors,
          light: [...prev.light, m?.lightingScore ?? 0],
          stab: m?.faceDetected ? [...prev.stab, m.stabilityScore] : prev.stab,
          faces: prev.faces + (m?.faceDetected ? 1 : 0),
          total,
        };
      });
    }, 200);
    return () => window.clearInterval(timer);
  }, [calibrating, cameraActive]);

  // Finalize calibration once 20 samples collected
  useEffect(() => {
    if (!calibrating || calibrationSamples.total < 20) return;
    setCalibrating(false);

    const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
    const faceOk = calibrationSamples.faces >= 14;
    const lightingScore = Math.round(avg(calibrationSamples.light));
    const stabilityScore = Math.round(avg(calibrationSamples.stab));
    const avgEar = avg(calibrationSamples.ears) || 0.24;
    const avgIor = avg(calibrationSamples.iors) || 0;

    apiFetch<{ readinessStatus: string }>('/api/calibration', {
      method: 'POST',
      body: JSON.stringify({
        faceDetected: faceOk,
        lightingScore,
        stabilityScore,
        baselineEar: Number(avgEar.toFixed(4)),
        baselineInterOcularRatio: Number(avgIor.toFixed(5)),
        notes: faceOk
          ? `Calibrated across ${calibrationSamples.faces}/20 frames`
          : 'Face visibility was unstable during calibration',
      }),
    })
      .then(async (res) => {
        setCalibrationResult({ status: res.readinessStatus, lighting: lightingScore, stability: stabilityScore });
        announceActivity(
          `Calibration complete. Camera status is ${res.readinessStatus.replace(/_/g, ' ')}.`,
          voiceEnabledRef.current
        );
        await onRefresh();
      })
      .catch(() => {
        setCameraError('Could not save calibration to server.');
      });
  }, [calibrating, calibrationSamples, onRefresh]);

  function startCalibrationRun() {
    setCalibrationResult(null);
    setCalibrationProgress(0);
    setCalibrationSamples({ ears: [], iors: [], light: [], stab: [], faces: 0, total: 0 });
    setCalibrating(true);
    announceActivity('Camera calibration started. Look steadily at your screen.', voiceEnabledRef.current);
  }

  // Active counting heartbeat (ticks ONLY when sessionCounting === true)
  useEffect(() => {
    if (!sessionCounting) return;

    const syncElapsed = () => {
      if (!activeSegmentStartMsRef.current) return;
      const segSec = Math.max(0, Math.floor((Date.now() - activeSegmentStartMsRef.current) / 1000));
      const next = accumulatedSecRef.current + segSec;
      const delta = Math.max(0, next - lastElapsedTickRef.current);
      if (delta === 0) return;
      lastElapsedTickRef.current = next;
      setElapsedSec(next);

      const m = latestMetricsRef.current;
      if (m?.faceDetected && m.isLoggedInUserPresent && m.confidenceLevel !== 'low') {
        setReliableSec((r) => r + delta);
        intervalConfSumRef.current += m.confidenceScore;
        intervalConfCountRef.current += 1;
      }

      const bucket = Math.floor(next / 10);
      if (bucket > lastBucketNumberRef.current) {
        lastBucketNumberRef.current = bucket;
        const blinksInBucket = intervalBlinksRef.current;
        const avgConf =
          intervalConfCountRef.current > 0
            ? Math.round(intervalConfSumRef.current / intervalConfCountRef.current)
            : 0;
        intervalBlinksRef.current = 0;
        intervalConfSumRef.current = 0;
        intervalConfCountRef.current = 0;
        const bucketSec = bucket * 10;
        setBlinkHistory((hist) => [
          ...hist.slice(-17),
          {
            label: `${Math.floor(bucketSec / 60)}:${String(bucketSec % 60).padStart(2, '0')}`,
            blinks: blinksInBucket,
            confidence: avgConf,
          },
        ]);
      }

      const intervalMin = snapshot.settings.reminderFrequencyMinutes || snapshot.user.preferredBreakIntervalMinutes || 30;
      const currentBlock = Math.floor(next / (intervalMin * 60));
      const breakFiredNow = currentBlock >= 1 && currentBlock > breakTriggeredAtBlockRef.current;
      if (breakFiredNow) {
        breakTriggeredAtBlockRef.current = currentBlock;
        fireBackgroundBreakAlert({
          intervalMinutes: intervalMin,
          voiceEnabled: snapshot.settings.voiceAlertsEnabled,
          browserNotifEnabled: snapshot.settings.browserNotificationsEnabled,
        });
      }

      const tenMinBlock = Math.floor(next / 600);
      if (tenMinBlock >= 1 && tenMinBlock > tenMinTriggeredAtBlockRef.current) {
        tenMinTriggeredAtBlockRef.current = tenMinBlock;
        if (!breakFiredNow) {
          fireTenMinuteCheckIn({
            elapsedMinutes: tenMinBlock * 10,
            voiceEnabled: snapshot.settings.voiceAlertsEnabled,
            browserNotifEnabled: snapshot.settings.browserNotificationsEnabled,
          });
        }
      }
    };

    const stopWorker = startBackgroundWorkerHeartbeat(syncElapsed);
    const onVis = () => syncElapsed();
    document.addEventListener('visibilitychange', onVis);

    return () => {
      stopWorker();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [sessionCounting, snapshot.settings, snapshot.user.preferredBreakIntervalMinutes]);

  async function stopAndSaveMonitoringSession() {
    flushActiveSegment();
    const totalDuration = Math.max(1, accumulatedSecRef.current);
    sessionCountingRef.current = false;
    sessionActiveRef.current = false;
    setSessionCounting(false);
    setSessionActive(false);
    setPauseReasonMsg('');
    setSavingSession(true);

    try {
      const m = latestMetricsRef.current;
      const avgConf = m ? m.confidenceScore : 0;
      const confLevel = m ? m.confidenceLevel : 'low';
      await apiFetch('/api/monitoring/sessions', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'camera',
          startedAt: sessionStartRef.current || new Date().toISOString(),
          endedAt: new Date().toISOString(),
          durationSeconds: totalDuration,
          totalBlinks,
          reliableBlinkSeconds: reliableSec,
          avgConfidenceScore: avgConf,
          confidenceLevel: confLevel,
          postureStatus: m?.postureLabel ?? 'untracked',
          distanceCategory: m?.distanceCategory ?? 'uncalibrated',
          headTiltDeg: m?.headTiltDeg ?? 0,
          blinkTimeline: blinkHistory.map((b) => ({
            loggedAt: new Date().toISOString(),
            blinks: b.blinks,
            ratePerMin: b.blinks * 6,
            confidence: b.confidence,
            isReliable: b.confidence >= 52,
          })),
        }),
      });
      setSessionSavedMsg(
        reliableSec >= 15
          ? `Focused session saved (${totalDuration}s active screen time, ${totalBlinks} blinks).`
          : `Focused session saved (${totalDuration}s active screen time). Reliable tracking was under 15s, so blink rate was excluded from averages.`
      );
      announceActivity(
        `Session saved. ${totalDuration} seconds of focused screen time recorded.`,
        voiceEnabledRef.current
      );
      await onRefresh();
    } finally {
      setSavingSession(false);
    }
  }

  async function handleSaveManual(e: React.FormEvent) {
    e.preventDefault();
    const mins = Math.max(1, Math.min(480, Number(manualMinutes) || 30));
    setSavingSession(true);
    try {
      const now = new Date();
      const start = new Date(now.getTime() - mins * 60000);
      await apiFetch('/api/monitoring/sessions', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'manual',
          startedAt: start.toISOString(),
          endedAt: now.toISOString(),
          durationSeconds: Math.round(mins * 60),
          postureStatus: manualPosture,
          confidenceLevel: 'manual',
          notes: manualNotes.trim() || 'Manual mode entry',
        }),
      });
      setManualNotes('');
      setSessionSavedMsg(`Manual session (${mins} minutes) recorded to your history.`);
      announceActivity(`Manual screen session of ${mins} minutes saved.`, voiceEnabledRef.current);
      await onRefresh();
    } finally {
      setSavingSession(false);
    }
  }

  const colors = chartThemeColors(theme);
  const blinkTimelineData = {
    labels: blinkHistory.length > 0 ? blinkHistory.map((b) => b.label) : ['0:00'],
    datasets: [
      {
        label: 'Blinks (per 10s bucket)',
        data: blinkHistory.length > 0 ? blinkHistory.map((b) => b.blinks) : [0],
        borderColor: colors.violet,
        backgroundColor: colors.violetSoft,
        fill: true,
        tension: 0.3,
      },
    ],
  };

  const formattedTimer = `${String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:${String(elapsedSec % 60).padStart(2, '0')}`;
  const isCalibrated = snapshot.latestCalibration?.readiness_status === 'ready';
  const hasFaceSignature = Boolean(snapshot.user.faceSignature && snapshot.user.faceSignature.length > 0);

  return (
    <div className="space-y-6">
      {/* Header & Camera Controls */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            {mode === 'calibration' ? 'Smart Camera Calibration' : 'Face-Matched Focus Eye Monitor'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monitors {snapshot.user.fullName} continuously — posture ("Please sit straight"), distance, redness, and focus alerts stay active even while you use other apps or pages.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!cameraActive ? (
            <button
              type="button"
              onClick={startCamera}
              disabled={modelLoading}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
            >
              <Camera className="w-4 h-4" />
              <span>{modelLoading ? 'Initializing Vision Model...' : 'Enable Camera'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => stopCamera(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors"
            >
              <Square className="w-4 h-4" />
              <span>Stop Camera</span>
            </button>
          )}
        </div>
      </div>

      {cameraError && (
        <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{cameraError}</span>
        </div>
      )}

      {sessionSavedMsg && (
        <div className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{sessionSavedMsg}</span>
        </div>
      )}

      {/* Main Split: Video Viewport + Controls / Confidence Meter */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Local Camera Feed & Landmark Canvas */}
        <div className="lg:col-span-7 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col">
          {/* Identity & Focus Status Bar */}
          <div className="mb-3 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {snapshot.user.avatarDataUrl ? (
                <img
                  src={snapshot.user.avatarDataUrl}
                  alt={snapshot.user.fullName}
                  className="w-9 h-9 rounded-full object-cover border border-violet-500/40 shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-violet-600/15 text-violet-600 flex items-center justify-center shrink-0">
                  <UserCheck className="w-4 h-4" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  Account Holder: {snapshot.user.fullName}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {!hasFaceSignature
                    ? 'Upload a front-facing photo in Profile to enable multi-person face match'
                    : !cameraActive
                      ? 'Photo face signature ready for Eye Monitor'
                      : !metrics?.faceDetected
                        ? 'Waiting for you to sit in front of camera...'
                        : metrics.isLoggedInUserPresent
                          ? `Matched you${metrics.matchedUserSimilarity !== null ? ` (${metrics.matchedUserSimilarity}%)` : ''}${metrics.numFacesDetected > 1 ? ` · ${metrics.numFacesDetected} people visible (tracking you only)` : ''}`
                          : `Face not recognised (${metrics.numFacesDetected} in frame) — ignored`}
                </div>
              </div>
            </div>

            {mode === 'monitoring' && (
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                    sessionCounting
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : sessionActive
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      sessionCounting ? 'bg-emerald-500 animate-pulse' : sessionActive ? 'bg-amber-500' : 'bg-slate-400'
                    }`}
                  />
                  {sessionCounting
                    ? 'Focusing · Timer Counting'
                    : sessionActive
                      ? 'Paused · Not Focusing'
                      : 'Standby · Auto-Starts on Focus'}
                </span>
              </div>
            )}
          </div>

          <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-slate-900 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover -scale-x-100 ${cameraActive ? 'block' : 'hidden'}`}
            />
            <canvas
              ref={overlayRef}
              className={`absolute inset-0 w-full h-full pointer-events-none ${cameraActive ? 'block' : 'hidden'}`}
            />
            {!cameraActive && (
              <div className="text-center p-6 space-y-2">
                <Camera className="w-10 h-10 text-slate-500 mx-auto" />
                <p className="text-sm font-medium text-slate-300">Camera Preview Inactive</p>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  Enable Camera to verify your face, auto-start timing when you focus on screen, and pause automatically when you look away.
                </p>
              </div>
            )}
          </div>

          {/* Multi-Face / Focus / Tracking Warning */}
          {cameraActive && metrics && (!metrics.faceDetected || !metrics.isLoggedInUserPresent || !metrics.isFocusingOnScreen || metrics.confidenceLevel === 'low') && (
            <div className="mt-3 p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
              {metrics.numFacesDetected > 1 && !metrics.isLoggedInUserPresent ? (
                <Users className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <strong>
                  {!metrics.isLoggedInUserPresent
                    ? 'Other Viewer Ignored — Timer Paused:'
                    : !metrics.isFocusingOnScreen
                      ? 'Not Focusing on Laptop — Timer Paused:'
                      : 'Tracking Unreliable:'}
                </strong>{' '}
                {metrics.focusReason}. {pauseReasonMsg && pauseReasonMsg !== metrics.focusReason ? pauseReasonMsg : ''}
              </div>
            </div>
          )}

          {/* Step 1: Eye Redness Identification Result */}
          {cameraActive && rednessCheck.status !== 'idle' && (
            <div
              className={`mt-3 p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                rednessCheck.status === 'red_detected'
                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 text-rose-900 dark:text-rose-200'
                  : rednessCheck.status === 'not_red'
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                    : 'border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-900 dark:text-sky-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {rednessCheck.status === 'red_detected' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : rednessCheck.status === 'not_red' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <Eye className="w-4 h-4 shrink-0 animate-pulse" />
                )}
                <div>
                  <strong>
                    {rednessCheck.status === 'scanning'
                      ? `Step 1 · Identifying if eyes are red (${rednessCheck.samplesCollected}/12 frames)`
                      : rednessCheck.status === 'not_red'
                        ? 'Step 1 Complete · Eyes Are Not Red (Clear)'
                        : 'Step 1 Complete · Eye Redness Identified'}
                  </strong>
                  <span className="ml-1.5 opacity-85 tabular-nums">
                    {rednessCheck.status === 'scanning'
                      ? 'Look at the camera with eyes open in steady light.'
                      : `(Redness score: ${rednessCheck.avgRednessScore}%)`}
                  </span>
                </div>
              </div>
              {rednessCheck.status !== 'scanning' && (
                <button
                  type="button"
                  onClick={handleRestartRednessCheck}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-current/25 hover:bg-black/5 dark:hover:bg-white/10 text-[11px] font-semibold whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Re-check Eyes</span>
                </button>
              )}
            </div>
          )}

          {/* Distance Too Close (< 30 cm) / Too Far (> 80 cm) Alert */}
          {cameraActive && distanceAlertMsg && (
            <div className="mt-3 p-3 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong>Screen Distance Alert:</strong> {distanceAlertMsg}
              </div>
            </div>
          )}

          {/* Posture / Slanted Sitting Alert */}
          {cameraActive && postureAlertMsg && (
            <div className="mt-3 p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong>Posture Alert:</strong> {postureAlertMsg}
              </div>
            </div>
          )}

          {/* Eye Irritation (Redness / Watering) Visible Warning Notification */}
          {irritationAlert?.active && (
            <div
              role="alert"
              className="mt-3 p-4 rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Droplets className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="text-xs font-bold">
                      Eye Irritation Warning ({irritationAlert.source === 'camera' ? 'Webcam Signal' : 'Manual Report'})
                    </div>
                    <p className="text-xs leading-relaxed">
                      {IRRITATION_VOICE_MESSAGE}
                    </p>
                    <p className="text-[11px] text-amber-800/90 dark:text-amber-200/80">
                      Detected cues: {irritationAlert.reasons.join(' · ')}.{' '}
                      {cooldownRemainingSec > 0
                        ? `Auto-announcement cooldown: ${cooldownRemainingSec}s.`
                        : 'Ready for next check.'}
                    </p>
                    {!snapshot.settings.voiceAlertsEnabled && (
                      <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300 flex items-center gap-1.5 pt-0.5">
                        <VolumeX className="w-3.5 h-3.5 shrink-0" />
                        <span>Automatic voice alerts are muted in Settings.</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {snapshot.settings.voiceAlertsEnabled ? (
                  <button
                    type="button"
                    onClick={handleRepeatIrritationVoice}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Repeat Voice Alert</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleEnableVoiceAndRepeat}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Enable &amp; Speak Voice Alert</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleTakeIrritationBreak}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400/70 dark:border-amber-700 bg-white/80 dark:bg-slate-900/70 hover:bg-white dark:hover:bg-slate-900 text-xs font-semibold text-amber-900 dark:text-amber-100 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Log Rest Break</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIrritationAlert(null)}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-200/50 dark:hover:bg-amber-900/40 whitespace-nowrap"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Calibration Bar or Live Monitoring Controls */}
          {mode === 'calibration' ? (
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Calibration Readiness Progress
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-500">{calibrationProgress}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-violet-600 transition-all"
                  style={{ width: `${calibrationProgress}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={startCalibrationRun}
                  disabled={!cameraActive || calibrating}
                  className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                >
                  {calibrating ? 'Sampling 20 Frames...' : 'Run 4-Second Calibration'}
                </button>
                {calibrationResult && (
                  <button
                    type="button"
                    onClick={() => onNavigate('monitoring')}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Proceed to Live Monitoring
                  </button>
                )}
              </div>
              {calibrationResult && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-xs space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-white capitalize">
                    Result: {calibrationResult.status.replace(/_/g, ' ')}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                    Lighting Score: {calibrationResult.lighting}% · Stability Score: {calibrationResult.stability}%
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoFocusGate}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setAutoFocusGate(next);
                      announceActivity(
                        next
                          ? 'Auto focus timer enabled. Timer counts only when you focus on screen.'
                          : 'Auto focus timer turned off.',
                        voiceEnabledRef.current
                      );
                    }}
                    className="rounded border-slate-300 text-violet-600"
                  />
                  <span>Auto-Start &amp; Auto-Pause on Screen Focus</span>
                </label>
                {!isCalibrated && (
                  <button
                    type="button"
                    onClick={() => onNavigate('calibration')}
                    className="text-xs text-amber-600 dark:text-amber-400 underline font-semibold"
                  >
                    Run Calibration
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                {!sessionCounting ? (
                  <button
                    type="button"
                    onClick={() => startOrResumeCounting(false)}
                    disabled={!cameraActive}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{sessionActive ? 'Resume Timer' : 'Start Now'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => pauseCountingForFocus('Paused manually by user.', false)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause</span>
                  </button>
                )}

                {sessionActive && (
                  <button
                    type="button"
                    onClick={stopAndSaveMonitoringSession}
                    disabled={savingSession}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold transition-colors"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>{savingSession ? 'Saving...' : 'End & Save Session'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    speakWellnessAlert(
                      `Eye Guard reminder: sit at least 30 centimeters from your display and take regular breaks every ${snapshot.settings.reminderFrequencyMinutes || 30} minutes.`,
                      true
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Test Voice Alert</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right: AI Monitoring Confidence Meter & Live Metrics */}
        <div className="lg:col-span-5 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-5">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Live Focus &amp; Distance Telemetry
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Counts screen time only for {snapshot.user.fullName} while actively looking at the display
            </p>
          </div>

          {/* Live Numeric Telemetry */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Focused Timer {sessionActive && !sessionCounting ? '(Paused)' : ''}
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {formattedTimer}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Live Blink Count</div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5 flex items-center gap-1.5">
                <Eye className="w-4 h-4 text-violet-500" />
                <span>{totalBlinks}</span>
                {reliableSec >= 10 && (
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    ({(Math.round((totalBlinks / (reliableSec / 60)) * 10) / 10).toFixed(1)}/m)
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Target: 15–20 / min
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Focus &amp; Posture</div>
              <div className="text-xs font-semibold capitalize text-slate-900 dark:text-white mt-1">
                {metrics
                  ? `${metrics.isFocusingOnScreen ? 'Focusing' : 'Away'} · ${metrics.postureLabel.replace(/_/g, ' ')}`
                  : 'Untracked'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Minimum Distance</div>
              <div
                className={`font-mono text-base font-bold tabular-nums mt-1 ${
                  minDistanceCm !== null && minDistanceCm < 30
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {minDistanceCm !== null
                  ? `~${minDistanceCm} cm`
                  : metrics?.estimatedDistanceCm
                    ? `~${metrics.estimatedDistanceCm} cm`
                    : 'Min: 30 cm'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums capitalize">
                {metrics?.estimatedDistanceCm
                  ? `Now: ~${metrics.estimatedDistanceCm} cm · Safe: 30–80 cm (${metrics.distanceCategory.replace(/_/g, ' ')})`
                  : 'Safe range: 30–80 cm'}
              </div>
            </div>

            <div className="col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Eye Redness &amp; Irritation Check</div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white mt-0.5">
                  {!cameraActive || !metrics?.faceDetected
                    ? 'Camera inactive — enable camera or use manual check below'
                    : rednessCheck.status === 'scanning'
                      ? `Checking eye sclera (${rednessCheck.samplesCollected}/12)...`
                      : metrics.eyeRednessStatus === 'unclear'
                        ? 'Eyes blinking or low light — waiting for clear open eyes'
                        : metrics.eyesRed
                          ? 'Eyes appear red — irritation alert active'
                          : 'Eyes appear clear (Not red)'}
                </div>
              </div>
              <div className="font-mono text-xs tabular-nums text-right text-slate-600 dark:text-slate-300 shrink-0">
                <div>Redness: {metrics?.rednessScore ?? 0}%</div>
                <div>Watering: {metrics?.wateringScore ?? 0}%</div>
              </div>
            </div>
          </div>

          {/* Confidence Sub-indicators */}
          <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Overall Confidence</span>
              <span className="font-semibold capitalize text-slate-900 dark:text-white">
                {metrics ? `${metrics.confidenceLevel} (${metrics.confidenceScore}%)` : 'Camera off'}
              </span>
            </div>

            {[
              { label: 'Face Visibility', val: metrics?.faceDetected ? 100 : 0 },
              {
                label: 'User Identity Match',
                val: !metrics?.faceDetected
                  ? 0
                  : metrics.matchedUserSimilarity !== null
                    ? metrics.matchedUserSimilarity
                    : 100,
              },
              { label: 'Landmark Stability', val: metrics?.stabilityScore ?? 0 },
              { label: 'Lighting Quality', val: metrics?.lightingScore ?? 0 },
            ].map((item) => (
              <div key={item.label} className="space-y-1">
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>{item.label}</span>
                  <span className="font-mono tabular-nums">{item.val}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      item.val >= 70 ? 'bg-emerald-500' : item.val >= 45 ? 'bg-amber-500' : 'bg-red-500'
                    }`}
                    style={{ width: `${item.val}%` }}
                  />
                </div>
              </div>
            ))}

            <div className="text-xs text-slate-500 dark:text-slate-400 pt-1">
              {metrics ? metrics.confidenceReasons.join(' · ') : 'Enable camera to evaluate optical conditions.'}
            </div>
          </div>
        </div>
      </div>

      {/* Live Blink Activity Timeline + Manual Mode Fallback */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {mode === 'monitoring' && (
          <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
              Live Blink Activity Timeline
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Blinks counted per 10-second focused interval while {snapshot.user.fullName} is tracked clearly
            </p>
            <div className="h-56">
              <Line
                data={blinkTimelineData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  scales: {
                    x: { ticks: { color: colors.text }, grid: { color: colors.grid } },
                    y: { beginAtZero: true, ticks: { color: colors.text, stepSize: 1 }, grid: { color: colors.grid } },
                  },
                  plugins: { legend: { labels: { color: colors.text } } },
                }}
              />
            </div>
          </div>
        )}

        <div className={`${mode === 'monitoring' ? 'lg:col-span-5' : 'lg:col-span-12'} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]`}>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Manual Monitoring Mode
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
            Camera unavailable or working in a public study space? Log your screen block manually without camera tracking.
          </p>
          <form onSubmit={handleSaveManual} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Minutes
              </label>
              <input
                type="number"
                min={1}
                max={480}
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
                <option value="aligned">Aligned</option>
                <option value="forward_lean">Forward Lean</option>
                <option value="tilted">Tilted</option>
                <option value="untracked">Untracked</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Note
              </label>
              <input
                type="text"
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                placeholder="Study block"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="sm:col-span-3 flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingSession}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90"
              >
                Save Manual Session
              </button>
            </div>
          </form>

          {/* Manual Symptom Reporting when camera detection is unavailable or skipped */}
          <form
            onSubmit={handleManualSymptomSubmit}
            className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Droplets className="w-3.5 h-3.5 text-amber-500" />
                <span>Manual Eye Symptom Report (No Camera Needed)</span>
              </h4>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {snapshot.settings.voiceAlertsEnabled ? 'Voice alerts ON' : 'Voice alerts OFF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              If camera detection is unavailable or off, select any current eye discomfort to trigger the break chime and voice reminder.
            </p>
            <div className="flex flex-wrap gap-3 text-xs text-slate-700 dark:text-slate-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualSymptomRedness}
                  onChange={(e) => setManualSymptomRedness(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600"
                />
                <span>Redness</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualSymptomWatering}
                  onChange={(e) => setManualSymptomWatering(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600"
                />
                <span>Watering</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualSymptomDryness}
                  onChange={(e) => setManualSymptomDryness(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600"
                />
                <span>Dryness / Strain</span>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('breaks')}
                className="text-[11px] text-violet-600 dark:text-violet-400 underline font-medium"
              >
                Manage voice alert setting
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Report Symptoms &amp; Trigger Alert</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
