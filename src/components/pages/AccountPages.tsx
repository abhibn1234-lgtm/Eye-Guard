import React, { useState } from 'react';
import { Download, Shield, Trash2, Upload, UserCircle } from 'lucide-react';
import { announceActivity, apiFetch } from '../../lib/api';
import { processReferencePhotoFile } from '../../lib/vision';
import type { DashboardSnapshot } from '../../types';

interface AccountProps {
  page: 'profile' | 'privacy';
  snapshot: DashboardSnapshot;
  onRefresh: () => Promise<void>;
  onAccountDeleted: () => void;
}

export function AccountPages({ page, snapshot, onRefresh, onAccountDeleted }: AccountProps) {
  const [fullName, setFullName] = useState(snapshot.user.fullName);
  const [roleTitle, setRoleTitle] = useState(snapshot.user.roleTitle);
  const [institution, setInstitution] = useState(snapshot.user.institution);
  const [dailyGoal, setDailyGoal] = useState(String(snapshot.user.dailyScreenGoalMinutes));
  const [breakInterval, setBreakInterval] = useState(String(snapshot.user.preferredBreakIntervalMinutes));
  const [targetBlinkRate, setTargetBlinkRate] = useState(
    String(Math.max(15, Math.min(20, snapshot.user.targetBlinkRatePerMin || 18)))
  );
  const [voiceAlertsEnabled, setVoiceAlertsEnabled] = useState(snapshot.settings.voiceAlertsEnabled);
  const [avatarDataUrl, setAvatarDataUrl] = useState(snapshot.user.avatarDataUrl || '');
  const [faceSignature, setFaceSignature] = useState<number[]>(snapshot.user.faceSignature ?? []);
  const [photoNote, setPhotoNote] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);

  if (page === 'profile') {
    async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
      const file = e.target.files?.[0];
      if (!file) return;
      setPhotoNote('Scanning facial geometry...');
      try {
        const res = await processReferencePhotoFile(file);
        if (res.avatarDataUrl) {
          setAvatarDataUrl(res.avatarDataUrl);
          setFaceSignature(res.faceSignature);
          setPhotoNote(
            res.faceDetected
              ? 'New photo processed & face signature ready — click Save Profile Changes.'
              : 'Photo loaded, though face was unclear. Use a front-facing photo for person matching.'
          );
          announceActivity(
            res.faceDetected ? 'Reference photo updated and face matched.' : 'Reference photo updated.',
            snapshot.settings.voiceAlertsEnabled
          );
        }
      } catch {
        setPhotoNote('Could not read selected image file.');
      }
    }

    async function handleSaveProfile(e: React.FormEvent) {
      e.preventDefault();
      setSavedMsg('');
      const goalMins = Math.max(30, Math.min(960, Number(dailyGoal) || 360));
      const intervalMins = Math.max(10, Math.min(180, Number(breakInterval) || 30));
      const blinkTarget = Math.max(15, Math.min(20, Number(targetBlinkRate) || 18));
      await apiFetch('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName,
          roleTitle,
          institution,
          dailyScreenGoalMinutes: goalMins,
          preferredBreakIntervalMinutes: intervalMins,
          targetBlinkRatePerMin: blinkTarget,
          avatarDataUrl: avatarDataUrl || undefined,
          faceSignature: faceSignature.length > 0 ? faceSignature : undefined,
        }),
      });
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ voiceAlertsEnabled }),
      });
      setSavedMsg('Profile, voice alert preference, and screen timing targets updated.');
      setPhotoNote('');
      announceActivity(
        `Profile saved. Daily screen target is ${goalMins} minutes with breaks every ${intervalMins} minutes.`,
        voiceAlertsEnabled
      );
      await onRefresh();
    }

    return (
      <div className="max-w-3xl space-y-6">
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {avatarDataUrl ? (
              <img
                src={avatarDataUrl}
                alt={fullName}
                className="w-14 h-14 rounded-full object-cover border-2 border-violet-500/40 shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-violet-600/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                <UserCircle className="w-8 h-8" />
              </div>
            )}
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                Personal Profile &amp; Screen Timing
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{snapshot.user.email}</p>
              {photoNote && (
                <p className="text-[11px] text-violet-600 dark:text-violet-300 mt-1">{photoNote}</p>
              )}
            </div>
          </div>

          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{avatarDataUrl ? 'Update Face Photo' : 'Upload Face Photo'}</span>
            <input type="file" accept="image/*" onChange={handleAvatarChange} className="hidden" />
          </label>
        </div>

        <form
          onSubmit={handleSaveProfile}
          className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Role / Profile
              </label>
              <input
                type="text"
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                College / Organization
              </label>
              <input
                type="text"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder="Optional"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Average Daily Screen Time (minutes)
              </label>
              <input
                type="number"
                min={30}
                max={960}
                value={dailyGoal}
                onChange={(e) => setDailyGoal(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Break Reminder Interval (minutes)
              </label>
              <input
                type="number"
                min={10}
                max={180}
                value={breakInterval}
                onChange={(e) => setBreakInterval(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Blink Rate (15–20 /min)
              </label>
              <input
                type="number"
                min={15}
                max={20}
                value={targetBlinkRate}
                onChange={(e) => setTargetBlinkRate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 pt-1 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={voiceAlertsEnabled}
              onChange={(e) => setVoiceAlertsEnabled(e.target.checked)}
              className="rounded border-slate-300 text-violet-600"
            />
            <span>Enable English Voice Alerts &amp; Eye Irritation Announcements</span>
          </label>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
            >
              Save Profile Changes
            </button>
            {savedMsg && <span className="text-xs text-emerald-600 dark:text-emerald-400">{savedMsg}</span>}
          </div>
        </form>
      </div>
    );
  }

  // Privacy Settings Page
  async function handleExportJson() {
    const data = await apiFetch('/api/privacy/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eyeguard-data-export-${snapshot.todayDate}.json`;
    a.click();
    URL.revokeObjectURL(url);
    announceActivity('Personal wellness data exported as JSON.', snapshot.settings.voiceAlertsEnabled);
  }

  async function handleClearActivity() {
    await apiFetch('/api/privacy/activity', { method: 'DELETE' });
    setConfirmClear(false);
    setSavedMsg('All recorded sessions, breaks, calibrations, and experiment logs were deleted.');
    announceActivity('All activity logs deleted.', snapshot.settings.voiceAlertsEnabled);
    await onRefresh();
  }

  async function handleDeleteAccount() {
    await apiFetch('/api/privacy/account', { method: 'DELETE' });
    onAccountDeleted();
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Privacy Centre & Data Controls
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Manage how your derived wellness measurements are stored, exported, or permanently removed.
          </p>
        </div>
        <Shield className="w-7 h-7 text-violet-500 shrink-0" />
      </div>

      {savedMsg && (
        <div className="p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-700 dark:text-emerald-300">
          {savedMsg}
        </div>
      )}

      <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3 text-sm text-slate-600 dark:text-slate-300">
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Mandatory Privacy & Scope Guarantees
        </h3>
        <ul className="space-y-2 text-xs leading-relaxed">
          <li>· Webcam frames are analyzed strictly in browser memory and are never saved to disk or transmitted to servers.</li>
          <li>· Only derived session durations, break timestamps, calibration scores, and reliable blink summaries are stored.</li>
          <li>· Measurements are educational estimates affected by lighting, glasses, and camera angle; they are not medical diagnostics.</li>
          <li>· Classroom Wellness cohorts never reveal individual student stats and require a minimum group opt-in threshold.</li>
        </ul>
      </div>

      <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Your Data Rights
        </h3>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download My Data (JSON)</span>
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete All Activity Logs</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClearActivity}
                className="px-3 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold"
              >
                Confirm Delete Logs
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
            </div>
          )}

          {!confirmDeleteAccount ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteAccount(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 text-xs font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Account</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDeleteAccount}
                className="px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold"
              >
                Permanently Delete Account
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteAccount(false)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
