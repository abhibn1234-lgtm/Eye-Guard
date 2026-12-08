import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Camera,
  Check,
  Clock,
  Eye,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  Upload,
  User,
} from 'lucide-react';
import { announceActivity, apiFetch, setStoredToken } from '../lib/api';
import { processReferencePhoto, processReferencePhotoFile } from '../lib/vision';
import type { AuthUser } from '../types';

interface AuthScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthScreen({ theme, onToggleTheme, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [roleTitle, setRoleTitle] = useState('College Student');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // User reference photo & face signature for Eye Monitor identity matching
  const [avatarDataUrl, setAvatarDataUrl] = useState('');
  const [faceSignature, setFaceSignature] = useState<number[]>([]);
  const [photoStatus, setPhotoStatus] = useState<'idle' | 'processing' | 'matched' | 'no_face'>('idle');
  const [camCaptureOpen, setCamCaptureOpen] = useState(false);
  const [camError, setCamError] = useState('');

  // Custom average daily screen timing & break interval (replaces fixed 20-20-20 rule)
  const [dailyScreenGoalMinutes, setDailyScreenGoalMinutes] = useState('360');
  const [preferredBreakIntervalMinutes, setPreferredBreakIntervalMinutes] = useState('30');

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);

  const passwordRules = [
    { label: '8+ characters', met: password.length >= 8 },
    { label: '1 uppercase', met: /[A-Z]/.test(password) },
    { label: '1 lowercase', met: /[a-z]/.test(password) },
    { label: '1 number', met: /[0-9]/.test(password) },
  ];

  function stopCaptureStream() {
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    if (camVideoRef.current) {
      camVideoRef.current.srcObject = null;
    }
    setCamCaptureOpen(false);
  }

  useEffect(() => {
    return () => {
      stopCaptureStream();
    };
  }, []);

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setCamError('');
    setPhotoStatus('processing');
    try {
      const processed = await processReferencePhotoFile(file);
      if (!processed.avatarDataUrl) {
        setPhotoStatus('idle');
        setError('Could not process that image. Please pick a JPG or PNG photo.');
        return;
      }
      setAvatarDataUrl(processed.avatarDataUrl);
      setFaceSignature(processed.faceSignature);
      setPhotoStatus(processed.faceDetected ? 'matched' : 'no_face');
      announceActivity(
        processed.faceDetected
          ? 'Profile photo uploaded and face verified for Eye Monitor.'
          : 'Photo uploaded, though face landmarks were unclear. Use a front-facing photo for multi-person tracking.',
        true
      );
    } catch {
      setPhotoStatus('idle');
      setError('Could not read the selected photo file.');
    }
  }

  async function openQuickCamera() {
    setCamError('');
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError('Camera is unavailable here. Please upload a photo file instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 } },
        audio: false,
      });
      camStreamRef.current = stream;
      setCamCaptureOpen(true);
      requestAnimationFrame(() => {
        if (camVideoRef.current) {
          camVideoRef.current.srcObject = stream;
          void camVideoRef.current.play();
        }
      });
    } catch {
      setCamError('Camera permission denied. Please upload a photo file instead.');
    }
  }

  async function captureCameraPhoto() {
    const video = camVideoRef.current;
    if (!video || video.readyState < 2) return;
    setPhotoStatus('processing');
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 480;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    stopCaptureStream();
    const processed = await processReferencePhoto(canvas);
    setAvatarDataUrl(processed.avatarDataUrl);
    setFaceSignature(processed.faceSignature);
    setPhotoStatus(processed.faceDetected ? 'matched' : 'no_face');
    announceActivity(
      processed.faceDetected
        ? 'Current photo captured and face matched for Eye Monitor.'
        : 'Photo captured, though face was unclear. Retake facing the camera if needed.',
      true
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (mode === 'register') {
      if (fullName.trim().length < 2) {
        setError('Please enter your name (at least 2 characters).');
        return;
      }
      if (!avatarDataUrl) {
        setError('Please upload or capture your current photo so Eye Monitor recognizes you.');
        return;
      }
      if (!passwordRules.every((r) => r.met)) {
        setError('Please meet all password requirements.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const goalMins = Math.max(30, Math.min(960, Number(dailyScreenGoalMinutes) || 360));
      const breakMins = Math.max(10, Math.min(180, Number(preferredBreakIntervalMinutes) || 30));

      const payload =
        mode === 'login'
          ? { email, password }
          : {
              email,
              password,
              fullName,
              roleTitle,
              avatarDataUrl,
              faceSignature,
              dailyScreenGoalMinutes: goalMins,
              preferredBreakIntervalMinutes: breakMins,
            };

      const data = await apiFetch<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setStoredToken(data.token);
      announceActivity(
        mode === 'login'
          ? `Welcome back, ${data.user.fullName}. Signed in to Eye Guard AI.`
          : `Account created for ${data.user.fullName}. Your daily screen target is ${goalMins} minutes.`,
        true
      );
      onAuthenticated(data.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Main Ambient Optical Theme Background */}
      <div className="fixed inset-0 -z-10 pointer-events-none">
        <img
          src="/src/assets/images/eyeguard_theme_bg_1796709035988.jpg"
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-50/88 via-slate-50/80 to-slate-100/92 dark:from-[#070B14]/76 dark:via-[#090D16]/70 dark:to-[#070B14]/90" />
      </div>

      {/* Minimal Top Bar */}
      <header className="flex items-center justify-between gap-8 px-6 lg:px-12 py-4 border-b border-slate-200/70 dark:border-slate-800/70 bg-white/80 dark:bg-[#090E1A]/80 backdrop-blur-md">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-8 h-8 rounded-lg bg-violet-600 flex items-center justify-center text-white">
            <Eye className="w-4 h-4" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight">EYE GUARD AI</span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-600 dark:text-slate-300">
          <span className="whitespace-nowrap">Face-ID Focus Monitor</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">Custom Screen Timing</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">Habit Reports</span>
        </nav>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle color theme"
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          {theme === 'dark' ? (
            <Sun className="w-4 h-4 text-amber-400" />
          ) : (
            <Moon className="w-4 h-4 text-violet-600" />
          )}
          <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </header>

      {/* Clean Hero + Auth Card */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 lg:px-10 py-8 lg:py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        {/* Visual Showcase */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-6 space-y-6"
        >
          <div className="space-y-2.5">
            <h1 className="font-display text-[clamp(2rem,3.6vw,3.1rem)] font-bold tracking-tight text-slate-900 dark:text-white leading-[1.1] [text-wrap:balance]">
              Protect your eyes at your screen
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 max-w-lg">
              Smart focus-gated timer tuned to your own photo, custom daily screen timing, and voice wellness alerts.
            </p>
          </div>

          <div className="relative rounded-2xl overflow-hidden border border-slate-200/80 dark:border-slate-700/70 bg-slate-950 aspect-[16/9]">
            <img
              src="/src/assets/images/eyeguard_study_workspace_1796710354772.jpg"
              alt="Calm study desk setup"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#070B14]/80 via-transparent to-transparent" />
          </div>

          <div className="grid grid-cols-3 gap-4 pt-1 text-xs font-medium text-slate-700 dark:text-slate-300">
            <div className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-violet-500 shrink-0" />
              <span>Multi-Face Match</span>
            </div>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-violet-500 shrink-0" />
              <span>Your Screen Timing</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-violet-500 shrink-0" />
              <span>Private Data</span>
            </div>
          </div>
        </motion.section>

        {/* Auth Card */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-6"
        >
          <div className="w-full rounded-2xl border border-slate-200/90 dark:border-slate-700/70 bg-white/95 dark:bg-[#0F172A]/92 backdrop-blur-xl p-6 sm:p-7">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 mb-5">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  stopCaptureStream();
                }}
                className={`py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Create Account
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 p-3 rounded-lg border border-red-300 dark:border-red-800/80 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  {/* Required Reference Photo Upload / Capture */}
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-900/60 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Your Current Photo (Used to Identify You in Eye Monitor)
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="w-14 h-14 rounded-full overflow-hidden border-2 border-violet-500/40 bg-slate-200 dark:bg-slate-800 flex items-center justify-center shrink-0">
                        {avatarDataUrl ? (
                          <img src={avatarDataUrl} alt="Your reference" className="w-full h-full object-cover" />
                        ) : (
                          <User className="w-6 h-6 text-slate-400" />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 flex-1">
                        <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{avatarDataUrl ? 'Change Photo' : 'Upload Photo'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handlePhotoUpload}
                            className="hidden"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={camCaptureOpen ? stopCaptureStream : openQuickCamera}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>{camCaptureOpen ? 'Cancel Camera' : 'Take Photo'}</span>
                        </button>
                      </div>
                    </div>

                    {camCaptureOpen && (
                      <div className="space-y-2 pt-1">
                        <video
                          ref={camVideoRef}
                          playsInline
                          muted
                          className="w-full max-h-40 rounded-lg object-cover bg-slate-950 -scale-x-100"
                        />
                        <button
                          type="button"
                          onClick={captureCameraPhoto}
                          className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          Capture Current Photo
                        </button>
                      </div>
                    )}

                    {camError && <p className="text-[11px] text-amber-600 dark:text-amber-400">{camError}</p>}

                    {photoStatus === 'processing' && (
                      <p className="text-[11px] text-violet-600 dark:text-violet-300">
                        Scanning facial landmarks locally...
                      </p>
                    )}
                    {photoStatus === 'matched' && (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                        Face matched &amp; ready for Eye Monitor (multi-person tracking enabled).
                      </p>
                    )}
                    {photoStatus === 'no_face' && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-300">
                        Photo saved, but face wasn&apos;t clearly visible. Try a front-facing photo for accurate person matching.
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Name
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Your name"
                          className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Profile
                      </label>
                      <select
                        value={roleTitle}
                        onChange={(e) => setRoleTitle(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
                      >
                        <option value="College Student">College Student</option>
                        <option value="Developer">Developer</option>
                        <option value="Researcher">Researcher</option>
                        <option value="Remote Worker">Remote Worker</option>
                      </select>
                    </div>
                  </div>

                  {/* Custom Average Daily Screen Timing & Break Interval */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Avg Daily Screen Time (min)
                      </label>
                      <input
                        type="number"
                        min={30}
                        max={960}
                        required
                        value={dailyScreenGoalMinutes}
                        onChange={(e) => setDailyScreenGoalMinutes(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
                      />
                      <div className="flex gap-1.5 mt-1">
                        {[180, 360, 480].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setDailyScreenGoalMinutes(String(m))}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                              Number(dailyScreenGoalMinutes) === m
                                ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500'
                            }`}
                          >
                            {m / 60}h
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Break Reminder Every (min)
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={180}
                        required
                        value={preferredBreakIntervalMinutes}
                        onChange={(e) => setPreferredBreakIntervalMinutes(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
                      />
                      <div className="flex gap-1.5 mt-1">
                        {[10, 25, 30, 45].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setPreferredBreakIntervalMinutes(String(m))}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                              Number(preferredBreakIntervalMinutes) === m
                                ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500'
                            }`}
                          >
                            {m}m
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={emailInputRef}
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="text-xs text-violet-600 dark:text-violet-400 hover:underline"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
              </div>

              {mode === 'register' && (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    {passwordRules.map((rule) => (
                      <div
                        key={rule.label}
                        className={`flex items-center gap-1.5 text-xs ${
                          rule.met ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Check className={`w-3.5 h-3.5 shrink-0 ${rule.met ? 'opacity-100' : 'opacity-30'}`} />
                        <span>{rule.label}</span>
                      </div>
                    ))}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Confirm Password
                    </label>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={submitting || photoStatus === 'processing'}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
              >
                <span>{submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </motion.section>
      </main>

      <footer className="px-6 lg:px-12 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
        Webcam frames stay in your browser · Educational wellness awareness only
      </footer>
    </div>
  );
}
