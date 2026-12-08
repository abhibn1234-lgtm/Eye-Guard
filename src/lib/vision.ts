import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

export interface FrameVisionMetrics {
  faceDetected: boolean;
  numFacesDetected: number;
  isLoggedInUserPresent: boolean;
  matchedUserSimilarity: number | null;
  isFocusingOnScreen: boolean;
  focusReason: string;
  ear: number;
  isBlinkFrame: boolean;
  lightingScore: number;
  stabilityScore: number;
  confidenceScore: number;
  confidenceLevel: 'high' | 'medium' | 'low';
  confidenceReasons: string[];
  headTiltDeg: number;
  postureLabel: 'aligned' | 'forward_lean' | 'tilted' | 'untracked';
  postureWarningReason: string;
  interOcularRatio: number;
  estimatedDistanceCm: number | null;
  recommendedMinDistanceCm: number;
  distanceCategory: 'optimal' | 'too_close' | 'too_far' | 'uncalibrated';
  rednessScore: number;
  wateringScore: number;
  eyesRed: boolean;
  eyeRednessStatus: 'normal' | 'red' | 'unclear';
  irritationDetected: boolean;
  irritationReasons: string[];
  landmarks?: Array<{ x: number; y: number }>;
}

type LandmarkPoint = { x: number; y: number; z?: number };

let cachedVideoLandmarker: FaceLandmarker | null = null;
let loadVideoPromise: Promise<FaceLandmarker> | null = null;

let cachedImageLandmarker: FaceLandmarker | null = null;
let loadImagePromise: Promise<FaceLandmarker> | null = null;

async function createLandmarkerWithCleanLogs(runningMode: 'VIDEO' | 'IMAGE', numFaces: number) {
  const vision = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
  );

  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    const first = typeof args[0] === 'string' ? args[0] : '';
    if (first.startsWith('INFO:') || first.includes('Created TensorFlow Lite XNNPACK delegate')) {
      console.info(...args);
      return;
    }
    originalConsoleError.apply(console, args);
  };

  try {
    return await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        delegate: 'CPU',
      },
      outputFaceBlendshapes: false,
      runningMode,
      numFaces,
    });
  } finally {
    console.error = originalConsoleError;
  }
}

export async function getFaceLandmarker(): Promise<FaceLandmarker> {
  if (cachedVideoLandmarker) return cachedVideoLandmarker;
  if (loadVideoPromise) return loadVideoPromise;

  loadVideoPromise = createLandmarkerWithCleanLogs('VIDEO', 4)
    .then((landmarker) => {
      cachedVideoLandmarker = landmarker;
      return landmarker;
    })
    .catch((err) => {
      loadVideoPromise = null;
      throw err;
    });

  return loadVideoPromise;
}

export async function getImageFaceLandmarker(): Promise<FaceLandmarker> {
  if (cachedImageLandmarker) return cachedImageLandmarker;
  if (loadImagePromise) return loadImagePromise;

  loadImagePromise = createLandmarkerWithCleanLogs('IMAGE', 1)
    .then((landmarker) => {
      cachedImageLandmarker = landmarker;
      return landmarker;
    })
    .catch((err) => {
      loadImagePromise = null;
      throw err;
    });

  return loadImagePromise;
}

function dist(a: LandmarkPoint, b: LandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function dist3d(a: LandmarkPoint, b: LandmarkPoint): number {
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.hypot(a.x - b.x, a.y - b.y, dz);
}

/**
 * Computes a compact 14-dimensional normalized facial geometry descriptor
 * for browser-local identity matching across multiple faces in frame.
 */
export function computeFaceSignature(lm: LandmarkPoint[]): number[] {
  if (!lm || lm.length < 400) return [];
  const leftOuter = lm[33];
  const leftInner = lm[133];
  const rightInner = lm[362];
  const rightOuter = lm[263];
  const noseTip = lm[1];
  const noseBridge = lm[168];
  const noseLeft = lm[98];
  const noseRight = lm[327];
  const mouthLeft = lm[61];
  const mouthRight = lm[291];
  const upperLip = lm[13];
  const forehead = lm[10];
  const chin = lm[152];
  const leftCheek = lm[234];
  const rightCheek = lm[454];
  const leftJaw = lm[172];
  const rightJaw = lm[397];
  const leftBrow = lm[105];
  const leftEyeTop = lm[159];
  const rightBrow = lm[334];
  const rightEyeTop = lm[386];

  const outerEyeDist = Math.max(1e-4, dist3d(leftOuter, rightOuter));
  const faceHeight = Math.max(1e-4, dist3d(forehead, chin));
  const eyeMid: LandmarkPoint = {
    x: (leftOuter.x + rightOuter.x) / 2,
    y: (leftOuter.y + rightOuter.y) / 2,
    z: ((leftOuter.z ?? 0) + (rightOuter.z ?? 0)) / 2,
  };
  const cheekWidth = Math.max(1e-4, dist3d(leftCheek, rightCheek));

  const raw = [
    dist3d(leftInner, rightInner) / outerEyeDist,
    dist3d(leftOuter, leftInner) / outerEyeDist,
    dist3d(rightInner, rightOuter) / outerEyeDist,
    dist3d(noseBridge, noseTip) / faceHeight,
    dist3d(noseLeft, noseRight) / outerEyeDist,
    dist3d(mouthLeft, mouthRight) / outerEyeDist,
    dist3d(eyeMid, noseTip) / faceHeight,
    dist3d(eyeMid, upperLip) / faceHeight,
    dist3d(noseTip, chin) / faceHeight,
    cheekWidth / outerEyeDist,
    dist3d(leftJaw, rightJaw) / cheekWidth,
    dist3d(leftBrow, leftEyeTop) / outerEyeDist,
    dist3d(rightBrow, rightEyeTop) / outerEyeDist,
    cheekWidth / faceHeight,
  ];

  return raw.map((v) => Math.round(v * 10000) / 10000);
}

export function compareFaceSignatures(sigA: number[], sigB: number[]): number {
  if (!sigA.length || !sigB.length) return 0;
  const n = Math.min(sigA.length, sigB.length);
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const scale = Math.max(0.08, Math.abs(sigA[i] + sigB[i]) / 2);
    const diff = (sigA[i] - sigB[i]) / scale;
    sumSq += diff * diff;
  }
  const rms = Math.sqrt(sumSq / n);
  return Math.max(0, Math.min(100, Math.round(100 * Math.exp(-rms * 1.8))));
}

/**
 * Resizes an uploaded image or canvas into a compact JPEG data URL and extracts
 * the facial geometry signature locally using MediaPipe IMAGE mode.
 */
export async function processReferencePhoto(
  source: HTMLImageElement | HTMLCanvasElement
): Promise<{ avatarDataUrl: string; faceSignature: number[]; faceDetected: boolean }> {
  const size = 240;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { avatarDataUrl: '', faceSignature: [], faceDetected: false };
  }

  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  const cropSide = Math.max(1, Math.min(srcW, srcH));
  const sx = Math.max(0, (srcW - cropSide) / 2);
  const sy = Math.max(0, (srcH - cropSide) / 2);
  ctx.drawImage(source, sx, sy, cropSide, cropSide, 0, 0, size, size);

  const avatarDataUrl = canvas.toDataURL('image/jpeg', 0.82);

  try {
    const landmarker = await getImageFaceLandmarker();
    const res = landmarker.detect(canvas);
    const face = res.faceLandmarks?.[0];
    if (face && face.length >= 400) {
      const sig = computeFaceSignature(face);
      return { avatarDataUrl, faceSignature: sig, faceDetected: sig.length > 0 };
    }
  } catch {
    // fallback if image detector fails
  }

  return { avatarDataUrl, faceSignature: [], faceDetected: false };
}

export async function processReferencePhotoFile(file: File): Promise<{
  avatarDataUrl: string;
  faceSignature: number[];
  faceDetected: boolean;
}> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read uploaded image file.'));
      el.src = url;
    });
    return await processReferencePhoto(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Standard 6-point Eye Aspect Ratio on MediaPipe 468/478 landmark indices
function computeEAR(
  lm: LandmarkPoint[],
  idx: [number, number, number, number, number, number]
): number {
  const [p1, p2, p3, p4, p5, p6] = idx.map((i) => lm[i]);
  if (!p1 || !p2 || !p3 || !p4 || !p5 || !p6) return 0.3;
  const v1 = dist(p2, p6);
  const v2 = dist(p3, p5);
  const h = dist(p1, p4);
  if (h < 1e-5) return 0.3;
  return (v1 + v2) / (2.0 * h);
}

function evaluateScreenFocus(lm: LandmarkPoint[]): { focusing: boolean; reason: string } {
  const noseTip = lm[1];
  const leftCheek = lm[234];
  const rightCheek = lm[454];
  const forehead = lm[10];
  const chin = lm[152];
  const leftOuter = lm[33];
  const leftInner = lm[133];
  const rightInner = lm[362];
  const rightOuter = lm[263];

  // 1. Head Yaw (horizontal turn away from screen)
  const dLeft = dist(noseTip, leftCheek);
  const dRight = dist(noseTip, rightCheek);
  const yawRatio = dLeft / Math.max(1e-4, dLeft + dRight);
  if (yawRatio < 0.31 || yawRatio > 0.69) {
    return { focusing: false, reason: 'Head turned away from screen' };
  }

  // 2. Head Pitch (looking down at phone / away or up)
  const eyeMidY = (leftOuter.y + rightOuter.y) / 2;
  const faceHeight = Math.max(1e-4, chin.y - forehead.y);
  const pitchRatio = (noseTip.y - eyeMidY) / faceHeight;
  if (pitchRatio > 0.42) {
    return { focusing: false, reason: 'Looking downward away from laptop' };
  }
  if (pitchRatio < 0.05) {
    return { focusing: false, reason: 'Looking upward away from laptop' };
  }

  // 3. Iris gaze check (MediaPipe iris centers 468, 473 when available)
  const leftIris = lm[468];
  const rightIris = lm[473];
  if (leftIris && rightIris) {
    const lSpan = Math.max(1e-4, Math.abs(leftInner.x - leftOuter.x));
    const lPos = (leftIris.x - Math.min(leftOuter.x, leftInner.x)) / lSpan;
    const rSpan = Math.max(1e-4, Math.abs(rightOuter.x - rightInner.x));
    const rPos = (rightIris.x - Math.min(rightInner.x, rightOuter.x)) / rSpan;
    const avgIris = (lPos + rPos) / 2;
    if (avgIris < 0.22 || avgIris > 0.78) {
      return { focusing: false, reason: 'Eyes looking sideways off-screen' };
    }
  }

  return { focusing: true, reason: 'Actively focusing on laptop screen' };
}

interface SampledPatchStats {
  count: number;
  avgLuma: number;
  normRedIndex: number;
  redMinusGreen: number;
  specularFraction: number;
}

function samplePatch(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  brightCutoff = 195,
  minLumaFilter = 0
): SampledPatchStats {
  const minX = Math.max(0, Math.min(width - 1, Math.floor(Math.min(x0, x1) * width)));
  const maxX = Math.max(minX + 1, Math.min(width, Math.ceil(Math.max(x0, x1) * width)));
  const minY = Math.max(0, Math.min(height - 1, Math.floor(Math.min(y0, y1) * height)));
  const maxY = Math.max(minY + 1, Math.min(height, Math.ceil(Math.max(y0, y1) * height)));

  let count = 0;
  let lumaSum = 0;
  let normRedSum = 0;
  let rMinusGSum = 0;
  let specCount = 0;

  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma < minLumaFilter) continue;

      const total = Math.max(40, r + g + b);
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);

      lumaSum += luma;
      normRedSum += (2 * r - g - b) / total;
      rMinusGSum += Math.max(0, r - g);
      if (luma >= brightCutoff && maxC - minC <= 42) {
        specCount++;
      }
      count++;
    }
  }

  if (count === 0) {
    return { count: 0, avgLuma: 0, normRedIndex: 0, redMinusGreen: 0, specularFraction: 0 };
  }

  return {
    count,
    avgLuma: lumaSum / count,
    normRedIndex: normRedSum / count,
    redMinusGreen: rMinusGSum / count,
    specularFraction: specCount / count,
  };
}

function combinePatchStats(patches: SampledPatchStats[]): SampledPatchStats {
  let totalCount = 0;
  let lumaSum = 0;
  let normRedSum = 0;
  let rMinusGSum = 0;
  let specSum = 0;

  for (const p of patches) {
    if (p.count <= 0) continue;
    totalCount += p.count;
    lumaSum += p.avgLuma * p.count;
    normRedSum += p.normRedIndex * p.count;
    rMinusGSum += p.redMinusGreen * p.count;
    specSum += p.specularFraction * p.count;
  }

  if (totalCount === 0) {
    return { count: 0, avgLuma: 0, normRedIndex: 0, redMinusGreen: 0, specularFraction: 0 };
  }

  return {
    count: totalCount,
    avgLuma: lumaSum / totalCount,
    normRedIndex: normRedSum / totalCount,
    redMinusGreen: rMinusGSum / totalCount,
    specularFraction: specSum / totalCount,
  };
}

function estimateEyeIrritation(params: {
  frameData: Uint8ClampedArray;
  width: number;
  height: number;
  face: LandmarkPoint[];
  ear: number;
  baselineEar: number;
  isBlinkFrame: boolean;
  lightingScore: number;
}): {
  rednessScore: number;
  wateringScore: number;
  eyesRed: boolean;
  eyeRednessStatus: 'normal' | 'red' | 'unclear';
  irritationDetected: boolean;
  irritationReasons: string[];
} {
  const { frameData, width, height, face, ear, baselineEar, isBlinkFrame, lightingScore } = params;
  const eyesOpen = !isBlinkFrame && ear >= Math.max(0.18, baselineEar * 0.78);
  if (lightingScore < 45 || !eyesOpen) {
    return {
      rednessScore: 0,
      wateringScore: 0,
      eyesRed: false,
      eyeRednessStatus: 'unclear',
      irritationDetected: false,
      irritationReasons: [],
    };
  }

  // Neutral upper-cheek skin reference patches to normalize skin tone & ambient room warmth
  const lCheek = face[118];
  const rCheek = face[347];
  const lCheekPatch = samplePatch(
    frameData,
    width,
    height,
    lCheek.x - 0.02,
    lCheek.y - 0.015,
    lCheek.x + 0.02,
    lCheek.y + 0.015,
    225
  );
  const rCheekPatch = samplePatch(
    frameData,
    width,
    height,
    rCheek.x - 0.02,
    rCheek.y - 0.015,
    rCheek.x + 0.02,
    rCheek.y + 0.015,
    225
  );
  const cheekStats = combinePatchStats([lCheekPatch, rCheekPatch]);
  const baseLuma = Math.max(45, cheekStats.avgLuma);
  const scleraMinLuma = Math.max(48, baseLuma * 0.58);
  const specCutoff = Math.min(235, Math.max(175, baseLuma * 1.28));

  // Sample strictly inside open sclera regions (temporal & nasal sides of the iris)
  const sampleEyeSclera = (
    outerIdx: number,
    innerIdx: number,
    topIdx: number,
    botIdx: number,
    irisIdx: number
  ) => {
    const outer = face[outerIdx];
    const inner = face[innerIdx];
    const top = face[topIdx];
    const bot = face[botIdx];
    const iris = face[irisIdx];

    const xMin = Math.min(outer.x, inner.x);
    const xMax = Math.max(outer.x, inner.x);
    const eyeW = Math.max(0.008, xMax - xMin);
    const yMin = Math.min(top.y, bot.y);
    const yMax = Math.max(top.y, bot.y);
    const eyeH = Math.max(0.004, yMax - yMin);

    // Middle 50% vertical slice inside open eyelids to avoid lashes/skin
    const bandY0 = yMin + eyeH * 0.25;
    const bandY1 = yMax - eyeH * 0.25;
    const irisX = iris ? iris.x : (xMin + xMax) / 2;
    const irisHalfW = eyeW * 0.19;

    const temporalLeft = samplePatch(
      frameData,
      width,
      height,
      xMin + eyeW * 0.09,
      bandY0,
      Math.max(xMin + eyeW * 0.14, irisX - irisHalfW),
      bandY1,
      specCutoff,
      scleraMinLuma
    );
    const nasalRight = samplePatch(
      frameData,
      width,
      height,
      Math.min(xMax - eyeW * 0.14, irisX + irisHalfW),
      bandY0,
      xMax - eyeW * 0.09,
      bandY1,
      specCutoff,
      scleraMinLuma
    );
    const lowerMargin = samplePatch(
      frameData,
      width,
      height,
      xMin + eyeW * 0.1,
      yMax - eyeH * 0.15,
      xMax - eyeW * 0.1,
      yMax + eyeH * 0.45,
      specCutoff,
      0
    );

    return {
      sclera: combinePatchStats([temporalLeft, nasalRight]),
      lowerMargin,
    };
  };

  const leftEye = sampleEyeSclera(33, 133, 159, 145, 468);
  const rightEye = sampleEyeSclera(362, 263, 386, 374, 473);
  const scleraStats = combinePatchStats([leftEye.sclera, rightEye.sclera]);

  if (scleraStats.count < 4) {
    return {
      rednessScore: 0,
      wateringScore: 0,
      eyesRed: false,
      eyeRednessStatus: 'unclear',
      irritationDetected: false,
      irritationReasons: [],
    };
  }

  // Healthy sclera keeps normRedIndex low (~0.00 - 0.11) and R-G small; bloodshot sclera rises >= 0.16 & R-G >= 14
  const normRedComponent = Math.max(0, (scleraStats.normRedIndex - 0.055) * 320);
  const rMinusGComponent = Math.max(0, (scleraStats.redMinusGreen - 5) * 2.1);
  const skinRelativeFactor =
    cheekStats.normRedIndex > 0.08
      ? Math.max(0, (scleraStats.normRedIndex / cheekStats.normRedIndex - 0.45) * 65)
      : 0;

  const rednessScore = Math.max(
    0,
    Math.min(100, Math.round(normRedComponent * 0.55 + rMinusGComponent * 0.3 + skinRelativeFactor * 0.35))
  );
  const eyesRed = rednessScore >= 60 && scleraStats.normRedIndex >= 0.15 && scleraStats.redMinusGreen >= 12;

  // Lower lid tear-film specular sheen + mild squinting clue
  const eyeSpec = Math.max(leftEye.lowerMargin.specularFraction, rightEye.lowerMargin.specularFraction);
  const specDiff = Math.max(0, eyeSpec - cheekStats.specularFraction * 0.75);
  const squintBoost = ear < Math.max(0.18, baselineEar * 0.88) ? 16 : 0;
  const wateringScore = Math.max(0, Math.min(100, Math.round(specDiff * 360 + squintBoost)));

  const irritationReasons: string[] = [];
  if (eyesRed) {
    irritationReasons.push('Redness detected in eye sclera');
  }
  if (wateringScore >= 66) {
    irritationReasons.push('Possible eye watering');
  }

  return {
    rednessScore,
    wateringScore,
    eyesRed,
    eyeRednessStatus: eyesRed ? 'red' : 'normal',
    irritationDetected: irritationReasons.length > 0,
    irritationReasons,
  };
}

function captureSampleFrame(
  video: HTMLVideoElement,
  sampleCanvas: HTMLCanvasElement
): { lightingScore: number; data: Uint8ClampedArray | null; width: number; height: number } {
  const w = 320;
  const h = 240;
  sampleCanvas.width = w;
  sampleCanvas.height = h;
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { lightingScore: 70, data: null, width: w, height: h };
  ctx.drawImage(video, 0, 0, w, h);
  const frame = ctx.getImageData(0, 0, w, h).data;
  let sum = 0;
  for (let i = 0; i < frame.length; i += 4) {
    sum += 0.299 * frame[i] + 0.587 * frame[i + 1] + 0.114 * frame[i + 2];
  }
  const avgLuma = sum / (w * h);
  let lightingScore = 72;
  if (avgLuma < 35) lightingScore = Math.max(10, Math.round((avgLuma / 35) * 40));
  else if (avgLuma > 235) lightingScore = 55;
  else if (avgLuma >= 75 && avgLuma <= 195) lightingScore = 92;
  return { lightingScore, data: frame, width: w, height: h };
}

export function estimateVideoBrightness(
  video: HTMLVideoElement,
  sampleCanvas: HTMLCanvasElement
): number {
  return captureSampleFrame(video, sampleCanvas).lightingScore;
}

export function analyzeLandmarksFrame(params: {
  landmarker: FaceLandmarker;
  video: HTMLVideoElement;
  sampleCanvas: HTMLCanvasElement;
  timestampMs: number;
  prevCenter: { x: number; y: number } | null;
  baselineEar: number;
  baselineInterOcular: number;
  userFaceSignature?: number[];
}): { metrics: FrameVisionMetrics; nextCenter: { x: number; y: number } | null } {
  const {
    landmarker,
    video,
    sampleCanvas,
    timestampMs,
    prevCenter,
    baselineEar,
    baselineInterOcular,
    userFaceSignature,
  } = params;
  const { lightingScore, data: framePixels, width: sampleW, height: sampleH } = captureSampleFrame(
    video,
    sampleCanvas
  );
  const result = landmarker.detectForVideo(video, timestampMs);

  const faces = (result.faceLandmarks ?? []).filter((f) => f && f.length >= 400);
  if (faces.length === 0) {
    const reasons = ['No face detected in camera frame'];
    if (lightingScore < 55) reasons.push('Low ambient lighting detected');
    return {
      nextCenter: null,
      metrics: {
        faceDetected: false,
        numFacesDetected: 0,
        isLoggedInUserPresent: false,
        matchedUserSimilarity: null,
        isFocusingOnScreen: false,
        focusReason: 'No person seated in front of device',
        ear: 0,
        isBlinkFrame: false,
        lightingScore,
        stabilityScore: 0,
        confidenceScore: Math.round(lightingScore * 0.2),
        confidenceLevel: 'low',
        confidenceReasons: reasons,
        headTiltDeg: 0,
        postureLabel: 'untracked',
        postureWarningReason: '',
        interOcularRatio: 0,
        estimatedDistanceCm: null,
        recommendedMinDistanceCm: 30,
        distanceCategory: 'uncalibrated',
        rednessScore: 0,
        wateringScore: 0,
        eyesRed: false,
        eyeRednessStatus: 'unclear',
        irritationDetected: false,
        irritationReasons: [],
      },
    };
  }

  // Multi-face identity selection: isolate only the logged-in user's face if faceSignature exists
  let face = faces[0];
  let isLoggedInUserPresent = true;
  let matchedUserSimilarity: number | null = null;

  if (userFaceSignature && userFaceSignature.length > 0) {
    let bestIdx = 0;
    let bestSim = -1;
    for (let i = 0; i < faces.length; i++) {
      const sim = compareFaceSignatures(computeFaceSignature(faces[i]), userFaceSignature);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }
    face = faces[bestIdx];
    matchedUserSimilarity = bestSim;
    isLoggedInUserPresent = bestSim >= 64;
  }

  // Left & Right eye EAR
  const leftEar = computeEAR(face, [33, 160, 158, 133, 153, 144]);
  const rightEar = computeEAR(face, [362, 385, 387, 263, 373, 380]);
  const ear = (leftEar + rightEar) / 2;
  const earThreshold = Math.max(0.16, Math.min(0.24, baselineEar * 0.78));
  const isBlinkFrame = ear < earThreshold;

  // Eye centers & inter-ocular distance (normalized 0..1)
  const leftOuter = face[33];
  const rightOuter = face[263];
  const noseTip = face[1];
  const interOcularRatio = dist(leftOuter, rightOuter);

  const center = { x: noseTip.x, y: noseTip.y };
  const motionDelta = prevCenter ? dist(center, prevCenter) : 0;
  const stabilityScore = Math.max(25, Math.min(100, Math.round(100 - motionDelta * 1400)));

  // Head tilt angle in degrees between eye corners
  const dy = rightOuter.y - leftOuter.y;
  const dx = rightOuter.x - leftOuter.x;
  const headTiltDeg = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI) * 10) / 10;

  // Centering check
  const offCenter = Math.abs(center.x - 0.5) > 0.28 || Math.abs(center.y - 0.5) > 0.28;

  // Distance category & approximate cm distance (safe minimum: 30 cm)
  const recommendedMinDistanceCm = 30;
  let estimatedDistanceCm: number | null = null;
  let distanceCategory: FrameVisionMetrics['distanceCategory'] = 'uncalibrated';
  if (baselineInterOcular > 0.02 && interOcularRatio > 0.01) {
    const ratio = interOcularRatio / baselineInterOcular;
    estimatedDistanceCm = Math.max(15, Math.min(150, Math.round(55 / ratio)));
    if (estimatedDistanceCm < recommendedMinDistanceCm) distanceCategory = 'too_close';
    else if (estimatedDistanceCm > 80 || ratio < 0.72) distanceCategory = 'too_far';
    else distanceCategory = 'optimal';
  } else if (interOcularRatio > 0.01) {
    estimatedDistanceCm = Math.max(15, Math.min(150, Math.round(8.0 / interOcularRatio)));
    if (estimatedDistanceCm < recommendedMinDistanceCm) distanceCategory = 'too_close';
    else if (estimatedDistanceCm > 80 || interOcularRatio < 0.1) distanceCategory = 'too_far';
    else distanceCategory = 'optimal';
  }

  const leftCheek = face[234];
  const rightCheek = face[454];
  const dLeftCheek = dist(noseTip, leftCheek);
  const dRightCheek = dist(noseTip, rightCheek);
  const yawRatio = dLeftCheek / Math.max(1e-4, dLeftCheek + dRightCheek);

  const isHeadSlanted = Math.abs(headTiltDeg) >= 8;
  const isSidewaysOrOffCenter = yawRatio < 0.37 || yawRatio > 0.63 || Math.abs(center.x - 0.5) > 0.21;
  const isSlumpedVertical = center.y > 0.66 || center.y < 0.26;

  let postureLabel: FrameVisionMetrics['postureLabel'] = 'aligned';
  let postureWarningReason = '';
  if (isHeadSlanted) {
    postureLabel = 'tilted';
    postureWarningReason = 'Head tilted/slanted — please sit straight.';
  } else if (isSidewaysOrOffCenter) {
    postureLabel = 'tilted';
    postureWarningReason = 'Sitting slanted or off to one side — please sit straight.';
  } else if (isSlumpedVertical) {
    postureLabel = 'tilted';
    postureWarningReason = 'Slouched posture detected — please sit straight.';
  } else if (distanceCategory === 'too_close') {
    postureLabel = 'forward_lean';
    postureWarningReason = 'Leaning forward — please sit straight.';
  }

  // Evaluate focus on laptop screen
  const focusCheck = isLoggedInUserPresent
    ? evaluateScreenFocus(face)
    : {
        focusing: false,
        reason:
          faces.length > 1
            ? `Logged-in user not matched across ${faces.length} people in frame`
            : 'Different person detected — screen timer paused',
      };

  const reasons: string[] = [];
  if (!isLoggedInUserPresent) reasons.push('Logged-in user photo did not match current viewer');
  if (lightingScore < 55) reasons.push('Low lighting reduces eye landmark precision');
  if (stabilityScore < 60) reasons.push('Rapid head movement lowers tracking stability');
  if (offCenter) reasons.push('Face is near edge of camera frame — center yourself');
  if (faces.length > 1 && isLoggedInUserPresent) {
    reasons.push(`Tracking logged-in user only (${faces.length} faces in frame)`);
  }

  let confidenceScore = Math.round(
    0.38 * 100 + 0.28 * lightingScore + 0.24 * stabilityScore + 0.1 * (offCenter ? 35 : 95)
  );
  confidenceScore = Math.max(15, Math.min(99, confidenceScore));

  const confidenceLevel: FrameVisionMetrics['confidenceLevel'] =
    confidenceScore >= 75 && !offCenter && lightingScore >= 55
      ? 'high'
      : confidenceScore >= 52
      ? 'medium'
      : 'low';

  if (reasons.length === 0) {
    reasons.push('Face centered, lighting adequate, landmarks stable');
  }

  const keyIndices = [33, 133, 159, 145, 362, 263, 386, 374, 1, 10, 152, 234, 454];
  const landmarks = keyIndices.map((idx) => ({ x: face[idx].x, y: face[idx].y }));

  const irritation =
    isLoggedInUserPresent && framePixels
      ? estimateEyeIrritation({
          frameData: framePixels,
          width: sampleW,
          height: sampleH,
          face,
          ear,
          baselineEar,
          isBlinkFrame,
          lightingScore,
        })
      : {
          rednessScore: 0,
          wateringScore: 0,
          eyesRed: false,
          eyeRednessStatus: 'unclear' as const,
          irritationDetected: false,
          irritationReasons: [],
        };

  return {
    nextCenter: center,
    metrics: {
      faceDetected: true,
      numFacesDetected: faces.length,
      isLoggedInUserPresent,
      matchedUserSimilarity,
      isFocusingOnScreen: isLoggedInUserPresent && focusCheck.focusing,
      focusReason: focusCheck.reason,
      ear,
      isBlinkFrame,
      lightingScore,
      stabilityScore,
      confidenceScore,
      confidenceLevel,
      confidenceReasons: reasons,
      headTiltDeg,
      postureLabel,
      postureWarningReason,
      interOcularRatio,
      estimatedDistanceCm,
      recommendedMinDistanceCm,
      distanceCategory,
      rednessScore: irritation.rednessScore,
      wateringScore: irritation.wateringScore,
      eyesRed: irritation.eyesRed,
      eyeRednessStatus: irritation.eyeRednessStatus,
      irritationDetected: irritation.irritationDetected,
      irritationReasons: irritation.irritationReasons,
      landmarks,
    },
  };
}
