import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { db, initDatabase } from './src/server/db.ts';
import {
  type AuthRequest,
  createSessionToken,
  hashPassword,
  requireAuth,
  validatePasswordStrength,
  verifyPassword,
} from './src/server/auth.ts';
import { buildDashboardSnapshot, recomputeBaselinesAndChallenges } from './src/server/analytics.ts';

initDatabase();

const app = express();
app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// ======================== AUTHENTICATION ROUTES ========================

app.post('/api/auth/register', (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const fullName = String(req.body?.fullName ?? '').trim();
    const roleTitle = String(req.body?.roleTitle ?? 'College Student').trim() || 'College Student';
    const dailyScreenGoalMinutes = Math.max(
      30,
      Math.min(960, Math.round(Number(req.body?.dailyScreenGoalMinutes ?? 360)))
    );
    const preferredBreakIntervalMinutes = Math.max(
      10,
      Math.min(180, Math.round(Number(req.body?.preferredBreakIntervalMinutes ?? 30)))
    );
    const rawAvatar = String(req.body?.avatarDataUrl ?? '');
    const avatarDataUrl =
      rawAvatar.startsWith('data:image/') && rawAvatar.length <= 160000 ? rawAvatar : '';
    const rawSig = Array.isArray(req.body?.faceSignature)
      ? req.body.faceSignature.filter((n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)).slice(0, 32)
      : [];
    const faceSignatureJson = rawSig.length > 0 ? JSON.stringify(rawSig) : '';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    if (!avatarDataUrl) {
      res.status(400).json({ error: 'Please upload or capture your current photo for eye monitor identity matching.' });
      return;
    }
    const passwordErr = validatePasswordStrength(password);
    if (passwordErr) {
      res.status(400).json({ error: passwordErr });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = hashPassword(password);
    const result = db
      .prepare('INSERT INTO users (email, password_hash, full_name) VALUES (?, ?, ?)')
      .run(email, passwordHash, fullName);
    const userId = Number(result.lastInsertRowid);

    db.prepare(
      `INSERT INTO user_profiles
       (user_id, role_title, daily_screen_goal_minutes, preferred_break_interval_minutes, avatar_data_url, face_signature_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(userId, roleTitle, dailyScreenGoalMinutes, preferredBreakIntervalMinutes, avatarDataUrl, faceSignatureJson);
    db.prepare(
      'INSERT INTO user_settings (user_id, reminder_frequency_minutes) VALUES (?, ?)'
    ).run(userId, preferredBreakIntervalMinutes);
    db.prepare('INSERT INTO personal_baselines (user_id) VALUES (?)').run(userId);
    db.prepare('INSERT INTO notifications (user_id, category, title, message) VALUES (?, ?, ?, ?)').run(
      userId,
      'system',
      'Welcome to EYE GUARD AI',
      `Your average daily screen timing is set to ${dailyScreenGoalMinutes} minutes. Open Eye Monitor to track your active focus time.`
    );

    const token = createSessionToken(userId);
    res.status(201).json({
      token,
      user: { id: userId, email, fullName },
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed due to a server error.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = db
      .prepare('SELECT id, email, password_hash, full_name FROM users WHERE email = ?')
      .get(email) as { id: number; email: string; password_hash: string; full_name: string } | undefined;

    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = createSessionToken(user.id);
    res.json({
      token,
      user: { id: user.id, email: user.email, fullName: user.full_name },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Sign in failed due to a server error.' });
  }
});

app.post('/api/auth/logout', requireAuth, (req: AuthRequest, res) => {
  if (req.authToken) {
    db.prepare('DELETE FROM auth_sessions WHERE token = ?').run(req.authToken);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

// ======================== DASHBOARD & SNAPSHOT ========================

app.get('/api/dashboard', requireAuth, (req: AuthRequest, res) => {
  try {
    const snapshot = buildDashboardSnapshot(req.user!.id);
    res.json(snapshot);
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'Failed to load dashboard data.' });
  }
});

// ======================== CAMERA CALIBRATION ========================

app.post('/api/calibration', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const faceDetected = req.body?.faceDetected ? 1 : 0;
    const lightingScore = Math.max(0, Math.min(100, Number(req.body?.lightingScore ?? 0)));
    const stabilityScore = Math.max(0, Math.min(100, Number(req.body?.stabilityScore ?? 0)));
    const baselineInterOcularRatio = Number(req.body?.baselineInterOcularRatio ?? 0);
    const baselineEar = Number(req.body?.baselineEar ?? 0.24);
    const notes = String(req.body?.notes ?? '').slice(0, 240);

    let readinessStatus = 'failed';
    if (faceDetected && lightingScore >= 55 && stabilityScore >= 60) {
      readinessStatus = 'ready';
    } else if (faceDetected) {
      readinessStatus = 'needs_adjustment';
    }

    const result = db
      .prepare(
        `INSERT INTO camera_calibrations
         (user_id, face_detected, lighting_score, stability_score, baseline_inter_ocular_ratio, baseline_ear, readiness_status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(userId, faceDetected, lightingScore, stabilityScore, baselineInterOcularRatio, baselineEar, readinessStatus, notes);

    recomputeBaselinesAndChallenges(userId);
    res.status(201).json({
      id: Number(result.lastInsertRowid),
      readinessStatus,
      lightingScore,
      stabilityScore,
      baselineInterOcularRatio,
      baselineEar,
    });
  } catch (err) {
    console.error('Calibration save error:', err);
    res.status(500).json({ error: 'Failed to save calibration profile.' });
  }
});

// ======================== MONITORING & BREAKS ========================

app.get('/api/monitoring/sessions', requireAuth, (req: AuthRequest, res) => {
  const sessions = db
    .prepare('SELECT * FROM activity_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT 30')
    .all(req.user!.id);
  res.json({ sessions });
});

app.post('/api/monitoring/sessions', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const mode = req.body?.mode === 'camera' ? 'camera' : 'manual';
    const startedAt = String(req.body?.startedAt ?? new Date().toISOString());
    const endedAt = String(req.body?.endedAt ?? new Date().toISOString());
    const durationSeconds = Math.max(1, Math.round(Number(req.body?.durationSeconds ?? 60)));
    const totalBlinks = Math.max(0, Math.round(Number(req.body?.totalBlinks ?? 0)));
    const reliableBlinkSeconds = Math.max(0, Math.round(Number(req.body?.reliableBlinkSeconds ?? 0)));
    const avgConfidenceScore = Math.max(0, Math.min(100, Number(req.body?.avgConfidenceScore ?? (mode === 'manual' ? 0 : 75))));
    const confidenceLevel = ['high', 'medium', 'low', 'manual'].includes(req.body?.confidenceLevel)
      ? String(req.body.confidenceLevel)
      : mode === 'manual'
      ? 'manual'
      : 'medium';
    const postureStatus = ['aligned', 'forward_lean', 'tilted', 'untracked'].includes(req.body?.postureStatus)
      ? String(req.body.postureStatus)
      : 'untracked';
    const distanceCategory = ['optimal', 'too_close', 'too_far', 'uncalibrated'].includes(req.body?.distanceCategory)
      ? String(req.body.distanceCategory)
      : 'uncalibrated';
    const notes = String(req.body?.notes ?? '').slice(0, 250);

    // Only record avg_blink_rate when camera tracking was reliable for >= 15 seconds
    const avgBlinkRate =
      mode === 'camera' && reliableBlinkSeconds >= 15
        ? Math.round((totalBlinks / (reliableBlinkSeconds / 60)) * 10) / 10
        : null;

    const result = db
      .prepare(
        `INSERT INTO activity_sessions
         (user_id, mode, started_at, ended_at, duration_seconds, total_blinks, reliable_blink_seconds, avg_blink_rate, avg_confidence_score, confidence_level, posture_status, distance_category, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        mode,
        startedAt,
        endedAt,
        durationSeconds,
        totalBlinks,
        reliableBlinkSeconds,
        avgBlinkRate,
        avgConfidenceScore,
        confidenceLevel,
        postureStatus,
        distanceCategory,
        notes
      );

    const sessionId = Number(result.lastInsertRowid);

    // Optional blink interval logs
    if (Array.isArray(req.body?.blinkTimeline)) {
      const insertBlink = db.prepare(
        `INSERT INTO blink_logs (session_id, user_id, logged_at, blinks_in_interval, estimated_rate_per_min, tracking_confidence, is_reliable)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of req.body.blinkTimeline.slice(0, 120)) {
        insertBlink.run(
          sessionId,
          userId,
          String(item.loggedAt ?? endedAt),
          Math.max(0, Number(item.blinks ?? 0)),
          Math.max(0, Number(item.ratePerMin ?? 0)),
          Math.max(0, Math.min(100, Number(item.confidence ?? 0))),
          item.isReliable ? 1 : 0
        );
      }
    }

    if (mode === 'camera') {
      db.prepare(
        `INSERT INTO posture_logs (session_id, user_id, logged_at, head_tilt_deg, posture_label, distance_category)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(sessionId, userId, endedAt, Number(req.body?.headTiltDeg ?? 0), postureStatus, distanceCategory);
    }

    if (durationSeconds >= 3600) {
      db.prepare('INSERT INTO notifications (user_id, category, title, message) VALUES (?, ?, ?, ?)').run(
        userId,
        'habit',
        'Long Screen Session Recorded',
        `Your ${Math.round(durationSeconds / 60)}-minute session ended. Consider a 5-minute away-from-screen reset.`
      );
    }

    recomputeBaselinesAndChallenges(userId);
    res.status(201).json({ id: sessionId, avgBlinkRate });
  } catch (err) {
    console.error('Session save error:', err);
    res.status(500).json({ error: 'Failed to save monitoring session.' });
  }
});

app.post('/api/breaks', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const breakType = ['screen_rest', '20_20_20', 'stretch', 'hydration', 'focus_rest'].includes(req.body?.breakType)
      ? String(req.body.breakType)
      : 'screen_rest';
    const durationSeconds = Math.max(10, Math.min(3600, Math.round(Number(req.body?.durationSeconds ?? 30))));

    const result = db
      .prepare('INSERT INTO break_logs (user_id, break_type, duration_seconds, completed) VALUES (?, ?, ?, 1)')
      .run(userId, breakType, durationSeconds);

    db.prepare('INSERT INTO notifications (user_id, category, title, message) VALUES (?, ?, ?, ?)').run(
      userId,
      'break',
      'Eye Rest Break Logged',
      `Completed a ${durationSeconds}s ${breakType.replace(/_/g, ' ')} rest interval.`
    );

    recomputeBaselinesAndChallenges(userId);
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  } catch (err) {
    console.error('Break save error:', err);
    res.status(500).json({ error: 'Failed to record break.' });
  }
});

// ======================== SCREEN HABIT REPLAY ========================

app.get('/api/replay', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const dateParam = String(req.query.date ?? new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    return;
  }

  const sessions = db
    .prepare('SELECT * FROM activity_sessions WHERE user_id = ? AND date(started_at) = ? ORDER BY started_at ASC')
    .all(userId, dateParam);
  const breaks = db
    .prepare('SELECT * FROM break_logs WHERE user_id = ? AND date(logged_at) = ? ORDER BY logged_at ASC')
    .all(userId, dateParam);
  const notifications = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? AND date(created_at) = ? ORDER BY created_at ASC')
    .all(userId, dateParam);
  const blinkLogs = db
    .prepare('SELECT * FROM blink_logs WHERE user_id = ? AND date(logged_at) = ? ORDER BY logged_at ASC')
    .all(userId, dateParam);

  res.json({ date: dateParam, sessions, breaks, notifications, blinkLogs });
});

// ======================== SCREEN CLUTTER DETECTOR ========================

app.get('/api/clutter/audits', requireAuth, (req: AuthRequest, res) => {
  const audits = db
    .prepare('SELECT * FROM clutter_audits WHERE user_id = ? ORDER BY created_at DESC LIMIT 15')
    .all(req.user!.id);
  res.json({ audits });
});

app.post('/api/clutter/analyze', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const sourceLabel = String(req.body?.sourceLabel ?? 'Reading Layout Check').slice(0, 120);
    const htmlOrText = String(req.body?.content ?? '');
    const fontSizePx = Math.max(8, Math.min(36, Number(req.body?.fontSizePx ?? 14)));
    const contrastLevel = String(req.body?.contrastLevel ?? 'moderate'); // high | moderate | low
    const visiblePanelCount = Math.max(1, Math.min(30, Number(req.body?.visiblePanelCount ?? 4)));

    // Estimate metadata metrics from supplied text/HTML markup (user-submitted only)
    const strippedText = htmlOrText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const wordCount = strippedText ? strippedText.split(' ').length : 0;
    const tagMatches = htmlOrText.match(/<(div|span|p|li|a|button|input|td|th|h[1-6])\b/gi);
    const estimatedElements = tagMatches ? tagMatches.length + visiblePanelCount * 8 : visiblePanelCount * 14 + Math.round(wordCount / 18);

    const textDensityScore = Math.min(100, Math.round((wordCount / 3.5) + visiblePanelCount * 4));
    const smallTextRatio = fontSizePx < 13 ? 75 : fontSizePx < 15 ? 40 : 10;
    const contrastScore = contrastLevel === 'high' ? 88 : contrastLevel === 'moderate' ? 62 : 34;

    const complexityIndex = Math.min(
      100,
      Math.round(textDensityScore * 0.35 + Math.min(100, estimatedElements * 0.55) * 0.35 + smallTextRatio * 0.15 + (100 - contrastScore) * 0.15)
    );

    const suggestions: string[] = [];
    if (fontSizePx < 15) {
      suggestions.push(`Increase body text size from ${fontSizePx}px to at least 15–16px for lower reading strain.`);
    }
    if (contrastLevel !== 'high') {
      suggestions.push('Switch to a higher-contrast theme or adjust ambient display brightness to match room lighting.');
    }
    if (visiblePanelCount >= 6 || estimatedElements > 90) {
      suggestions.push('Simplify the layout by closing unused sidebars, floating toolbars, or split tabs while reading.');
    }
    if (textDensityScore > 65) {
      suggestions.push('Enable Reader View or add line spacing (1.5x–1.7x) to break up dense text blocks.');
    }
    if (suggestions.length === 0) {
      suggestions.push('Current layout density and typography fall within comfortable reading parameters.');
    }

    const result = db
      .prepare(
        `INSERT INTO clutter_audits
         (user_id, source_label, text_density_score, element_count, small_text_ratio, contrast_score, complexity_index, suggestions_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        sourceLabel,
        textDensityScore,
        estimatedElements,
        smallTextRatio,
        contrastScore,
        complexityIndex,
        JSON.stringify(suggestions)
      );

    recomputeBaselinesAndChallenges(userId);
    res.status(201).json({
      id: Number(result.lastInsertRowid),
      sourceLabel,
      textDensityScore,
      elementCount: estimatedElements,
      smallTextRatio,
      contrastScore,
      complexityIndex,
      suggestions,
    });
  } catch (err) {
    console.error('Clutter analyze error:', err);
    res.status(500).json({ error: 'Failed to run screen clutter audit.' });
  }
});

// ======================== RESEARCH EXPERIMENT LAB ========================

app.get('/api/experiments', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const experiments = db
    .prepare('SELECT * FROM habit_experiments WHERE user_id = ? ORDER BY started_at DESC')
    .all(userId) as Array<Record<string, unknown>>;

  const enriched = experiments.map((exp) => {
    const logs = db
      .prepare('SELECT * FROM experiment_results WHERE experiment_id = ? AND user_id = ? ORDER BY log_date ASC')
      .all(exp.id as number, userId);
    return { ...exp, logs };
  });

  res.json({ experiments: enriched });
});

app.post('/api/experiments', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const title = String(req.body?.title ?? '').trim();
    const hypothesis = String(req.body?.hypothesis ?? '').trim();
    const habitTarget = String(req.body?.habitTarget ?? 'Scheduled Break Routine').trim();
    const baselineDailyMinutes = Math.max(0, Number(req.body?.baselineDailyMinutes ?? 0));
    const baselineBreaksPerDay = Math.max(0, Number(req.body?.baselineBreaksPerDay ?? 0));

    if (title.length < 3 || hypothesis.length < 5) {
      res.status(400).json({ error: 'Please provide an experiment title and hypothesis.' });
      return;
    }

    const result = db
      .prepare(
        `INSERT INTO habit_experiments
         (user_id, title, hypothesis, habit_target, baseline_daily_minutes, baseline_breaks_per_day)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(userId, title, hypothesis, habitTarget, baselineDailyMinutes, baselineBreaksPerDay);

    recomputeBaselinesAndChallenges(userId);
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  } catch (err) {
    console.error('Experiment create error:', err);
    res.status(500).json({ error: 'Failed to create experiment.' });
  }
});

app.post('/api/experiments/:id/logs', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const expId = Number(req.params.id);
    const exp = db.prepare('SELECT id FROM habit_experiments WHERE id = ? AND user_id = ?').get(expId, userId);
    if (!exp) {
      res.status(404).json({ error: 'Experiment not found.' });
      return;
    }

    const logDate = String(req.body?.logDate ?? new Date().toISOString().slice(0, 10));
    const phase = req.body?.phase === 'baseline' ? 'baseline' : 'intervention';
    const screenMinutes = Math.max(0, Math.round(Number(req.body?.screenMinutes ?? 0)));
    const breaksTaken = Math.max(0, Math.round(Number(req.body?.breaksTaken ?? 0)));
    const comfortRating = Math.max(1, Math.min(5, Math.round(Number(req.body?.comfortRating ?? 3))));
    const notes = String(req.body?.notes ?? '').slice(0, 240);

    const result = db
      .prepare(
        `INSERT INTO experiment_results (experiment_id, user_id, log_date, phase, screen_minutes, breaks_taken, comfort_rating, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(expId, userId, logDate, phase, screenMinutes, breaksTaken, comfortRating, notes);

    res.status(201).json({ id: Number(result.lastInsertRowid) });
  } catch (err) {
    console.error('Experiment log error:', err);
    res.status(500).json({ error: 'Failed to log experiment observation.' });
  }
});

app.patch('/api/experiments/:id/status', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const expId = Number(req.params.id);
  const status = ['active', 'completed', 'paused'].includes(req.body?.status) ? String(req.body.status) : 'completed';
  db.prepare(
    `UPDATE habit_experiments SET status = ?, ended_at = CASE WHEN ? = 'completed' THEN datetime('now') ELSE NULL END WHERE id = ? AND user_id = ?`
  ).run(status, status, expId, userId);
  res.json({ ok: true });
});

// ======================== CLASSROOM WELLNESS (PRIVACY-SAFE) ========================

app.get('/api/classroom', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const memberships = db
    .prepare(
      `SELECT g.*, gm.opted_in, gm.joined_at
       FROM group_members gm
       JOIN classroom_groups g ON g.id = gm.group_id
       WHERE gm.user_id = ?`
    )
    .all(userId) as Array<{
    id: number;
    name: string;
    course_code: string;
    join_code: string;
    min_members_for_aggregation: number;
    opted_in: number;
    joined_at: string;
  }>;

  const groups = memberships.map((g) => {
    const memberCountRow = db
      .prepare('SELECT COUNT(*) as total, SUM(opted_in) as opted FROM group_members WHERE group_id = ?')
      .get(g.id) as { total: number; opted: number };

    const optedCount = Number(memberCountRow.opted ?? 0);
    const privacyMet = optedCount >= g.min_members_for_aggregation;

    let aggregated: {
      avgWeeklyMinutes: number;
      avgWeeklyBreaks: number;
      activeParticipants: number;
      dailySeries: Array<{ label: string; avgMinutes: number; avgBreaks: number }>;
    } | null = null;

    if (privacyMet) {
      const memberIds = (
        db.prepare('SELECT user_id FROM group_members WHERE group_id = ? AND opted_in = 1').all(g.id) as Array<{
          user_id: number;
        }>
      ).map((m) => m.user_id);

      const placeholders = memberIds.map(() => '?').join(',');
      const totalSecRow = db
        .prepare(
          `SELECT COALESCE(SUM(duration_seconds), 0) as sec
           FROM activity_sessions
           WHERE user_id IN (${placeholders}) AND date(started_at) >= date('now', '-6 days')`
        )
        .get(...memberIds) as { sec: number };
      const totalBreaksRow = db
        .prepare(
          `SELECT COUNT(*) as cnt
           FROM break_logs
           WHERE user_id IN (${placeholders}) AND date(logged_at) >= date('now', '-6 days')`
        )
        .get(...memberIds) as { cnt: number };

      const dailySeries: Array<{ label: string; avgMinutes: number; avgBreaks: number }> = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() - i);
        const iso = d.toISOString().slice(0, 10);
        const label = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
        const daySec = (
          db
            .prepare(
              `SELECT COALESCE(SUM(duration_seconds), 0) as sec FROM activity_sessions WHERE user_id IN (${placeholders}) AND date(started_at) = ?`
            )
            .get(...memberIds, iso) as { sec: number }
        ).sec;
        const dayBrk = (
          db
            .prepare(
              `SELECT COUNT(*) as cnt FROM break_logs WHERE user_id IN (${placeholders}) AND date(logged_at) = ?`
            )
            .get(...memberIds, iso) as { cnt: number }
        ).cnt;

        dailySeries.push({
          label,
          avgMinutes: Math.round((daySec / 60 / optedCount) * 10) / 10,
          avgBreaks: Math.round((dayBrk / optedCount) * 10) / 10,
        });
      }

      aggregated = {
        avgWeeklyMinutes: Math.round((totalSecRow.sec / 60 / optedCount) * 10) / 10,
        avgWeeklyBreaks: Math.round((totalBreaksRow.cnt / optedCount) * 10) / 10,
        activeParticipants: optedCount,
        dailySeries,
      };
    }

    return {
      id: g.id,
      name: g.name,
      courseCode: g.course_code,
      joinCode: g.join_code,
      totalMembers: memberCountRow.total,
      optedInMembers: optedCount,
      minMembersRequired: g.min_members_for_aggregation,
      userOptedIn: Boolean(g.opted_in),
      privacyMet,
      aggregated,
    };
  });

  res.json({ groups });
});

app.post('/api/classroom', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const name = String(req.body?.name ?? '').trim();
    const courseCode = String(req.body?.courseCode ?? '').trim().slice(0, 32);
    if (name.length < 3) {
      res.status(400).json({ error: 'Group name must be at least 3 characters.' });
      return;
    }

    const joinCode = crypto.randomBytes(3).toString('hex').toUpperCase();
    const result = db
      .prepare('INSERT INTO classroom_groups (name, course_code, join_code, created_by) VALUES (?, ?, ?, ?)')
      .run(name, courseCode, joinCode, userId);
    const groupId = Number(result.lastInsertRowid);

    db.prepare('INSERT INTO group_members (group_id, user_id, opted_in) VALUES (?, ?, 1)').run(groupId, userId);
    res.status(201).json({ id: groupId, joinCode });
  } catch (err) {
    console.error('Create classroom group error:', err);
    res.status(500).json({ error: 'Failed to create classroom group.' });
  }
});

app.post('/api/classroom/join', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const joinCode = String(req.body?.joinCode ?? '').trim().toUpperCase();
    const group = db.prepare('SELECT id FROM classroom_groups WHERE join_code = ?').get(joinCode) as
      | { id: number }
      | undefined;

    if (!group) {
      res.status(404).json({ error: 'No classroom group matches that invite code.' });
      return;
    }

    db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, opted_in) VALUES (?, ?, 1)').run(
      group.id,
      userId
    );
    res.json({ ok: true, groupId: group.id });
  } catch (err) {
    console.error('Join group error:', err);
    res.status(500).json({ error: 'Failed to join classroom group.' });
  }
});

app.post('/api/classroom/:id/opt-in', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const groupId = Number(req.params.id);
  const optedIn = req.body?.optedIn ? 1 : 0;
  db.prepare('UPDATE group_members SET opted_in = ? WHERE group_id = ? AND user_id = ?').run(optedIn, groupId, userId);
  res.json({ ok: true });
});

// ======================== CHALLENGES & REPORTS ========================

app.get('/api/challenges', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  recomputeBaselinesAndChallenges(userId);
  const items = db
    .prepare(
      `SELECT c.*, COALESCE(uc.progress_value, 0) as progress_value, COALESCE(uc.completed, 0) as completed, uc.completed_at
       FROM challenges c
       LEFT JOIN user_challenges uc ON uc.challenge_id = c.id AND uc.user_id = ?
       ORDER BY c.id ASC`
    )
    .all(userId);
  const transactions = db
    .prepare('SELECT * FROM reward_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(userId);
  res.json({ challenges: items, transactions });
});

app.get('/api/reports', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const range = req.query.range === 'monthly' ? 'monthly' : 'weekly';
  const daysBack = range === 'monthly' ? 29 : 6;

  const sessions = db
    .prepare(
      `SELECT * FROM activity_sessions
       WHERE user_id = ? AND date(started_at) >= date('now', ?)
       ORDER BY started_at ASC`
    )
    .all(userId, `-${daysBack} days`) as Array<{
    started_at: string;
    duration_seconds: number;
    total_blinks: number;
    reliable_blink_seconds: number;
    avg_blink_rate: number | null;
    posture_status: string;
    mode: string;
  }>;

  const breaks = db
    .prepare(
      `SELECT * FROM break_logs
       WHERE user_id = ? AND date(logged_at) >= date('now', ?)
       ORDER BY logged_at ASC`
    )
    .all(userId, `-${daysBack} days`) as Array<{ logged_at: string; duration_seconds: number; break_type: string }>;

  const totalMinutes = Math.round((sessions.reduce((s, x) => s + x.duration_seconds, 0) / 60) * 10) / 10;
  const avgSessionMinutes = sessions.length > 0 ? Math.round((totalMinutes / sessions.length) * 10) / 10 : 0;
  const reliableSessions = sessions.filter((s) => s.avg_blink_rate !== null && s.reliable_blink_seconds >= 15);
  const avgReliableBlinkRate =
    reliableSessions.length > 0
      ? Math.round((reliableSessions.reduce((s, x) => s + Number(x.avg_blink_rate), 0) / reliableSessions.length) * 10) / 10
      : null;

  const dailyBuckets: Record<string, { minutes: number; breaks: number; blinkRateSum: number; blinkRateCount: number }> = {};
  for (let i = daysBack; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    dailyBuckets[d.toISOString().slice(0, 10)] = { minutes: 0, breaks: 0, blinkRateSum: 0, blinkRateCount: 0 };
  }

  for (const s of sessions) {
    const day = s.started_at.slice(0, 10);
    if (dailyBuckets[day]) {
      dailyBuckets[day].minutes += s.duration_seconds / 60;
      if (s.avg_blink_rate !== null && s.reliable_blink_seconds >= 15) {
        dailyBuckets[day].blinkRateSum += Number(s.avg_blink_rate);
        dailyBuckets[day].blinkRateCount += 1;
      }
    }
  }
  for (const b of breaks) {
    const day = b.logged_at.slice(0, 10);
    if (dailyBuckets[day]) {
      dailyBuckets[day].breaks += 1;
    }
  }

  const dailySeries = Object.entries(dailyBuckets).map(([date, val]) => ({
    date,
    label: date.slice(5),
    minutes: Math.round(val.minutes * 10) / 10,
    breaks: val.breaks,
    avgBlinkRate: val.blinkRateCount > 0 ? Math.round((val.blinkRateSum / val.blinkRateCount) * 10) / 10 : null,
  }));

  const postureBreakdown: Record<string, number> = {};
  for (const s of sessions) {
    postureBreakdown[s.posture_status] = (postureBreakdown[s.posture_status] ?? 0) + 1;
  }

  const snapshot = buildDashboardSnapshot(userId);
  res.json({
    range,
    summary: {
      totalMinutes,
      totalSessions: sessions.length,
      avgSessionMinutes,
      totalBreaks: breaks.length,
      avgReliableBlinkRate,
    },
    dailySeries,
    postureBreakdown,
    recommendations: snapshot.recommendations,
  });
});

// ======================== PROFILE, SETTINGS & PRIVACY ========================

app.put('/api/profile', requireAuth, (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const fullName = String(req.body?.fullName ?? '').trim();
    const roleTitle = String(req.body?.roleTitle ?? 'College Student').trim();
    const institution = String(req.body?.institution ?? '').trim().slice(0, 150);
    const dailyScreenGoalMinutes = Math.max(30, Math.min(960, Math.round(Number(req.body?.dailyScreenGoalMinutes ?? 360))));
    const preferredBreakIntervalMinutes = Math.max(10, Math.min(180, Math.round(Number(req.body?.preferredBreakIntervalMinutes ?? 30))));
    const targetBlinkRatePerMin = Math.max(15, Math.min(20, Math.round(Number(req.body?.targetBlinkRatePerMin ?? 18))));

    const rawAvatar = typeof req.body?.avatarDataUrl === 'string' ? req.body.avatarDataUrl : '';
    const avatarDataUrl = rawAvatar.startsWith('data:image/') && rawAvatar.length <= 160000 ? rawAvatar : null;
    const rawSig = Array.isArray(req.body?.faceSignature)
      ? req.body.faceSignature.filter((n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)).slice(0, 32)
      : null;
    const faceSignatureJson = rawSig && rawSig.length > 0 ? JSON.stringify(rawSig) : null;

    if (fullName.length >= 2) {
      db.prepare("UPDATE users SET full_name = ?, updated_at = datetime('now') WHERE id = ?").run(fullName, userId);
    }

    db.prepare(
      `UPDATE user_profiles
       SET role_title = ?, institution = ?, daily_screen_goal_minutes = ?, preferred_break_interval_minutes = ?, target_blink_rate_per_min = ?,
           avatar_data_url = COALESCE(?, avatar_data_url),
           face_signature_json = COALESCE(?, face_signature_json)
       WHERE user_id = ?`
    ).run(
      roleTitle,
      institution,
      dailyScreenGoalMinutes,
      preferredBreakIntervalMinutes,
      targetBlinkRatePerMin,
      avatarDataUrl,
      faceSignatureJson,
      userId
    );

    db.prepare('UPDATE user_settings SET reminder_frequency_minutes = ? WHERE user_id = ?').run(
      preferredBreakIntervalMinutes,
      userId
    );

    res.json({ ok: true });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

app.put('/api/settings', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const theme = req.body?.theme === 'light' ? 'light' : 'dark';
  const voiceAlertsEnabled = req.body?.voiceAlertsEnabled ? 1 : 0;
  const browserNotificationsEnabled = req.body?.browserNotificationsEnabled ? 1 : 0;
  const reminderFrequencyMinutes = Math.max(10, Math.min(180, Math.round(Number(req.body?.reminderFrequencyMinutes ?? 30))));
  const breakDurationSeconds = Math.max(10, Math.min(300, Math.round(Number(req.body?.breakDurationSeconds ?? 30))));
  const focusModeDefault = req.body?.focusModeDefault ? 1 : 0;

  db.prepare(
    `UPDATE user_settings
     SET theme = ?, voice_alerts_enabled = ?, browser_notifications_enabled = ?, reminder_frequency_minutes = ?, break_duration_seconds = ?, focus_mode_default = ?
     WHERE user_id = ?`
  ).run(theme, voiceAlertsEnabled, browserNotificationsEnabled, reminderFrequencyMinutes, breakDurationSeconds, focusModeDefault, userId);
  db.prepare('UPDATE user_profiles SET preferred_break_interval_minutes = ? WHERE user_id = ?').run(
    reminderFrequencyMinutes,
    userId
  );

  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

app.get('/api/privacy/export', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const payload = {
    exportedAt: new Date().toISOString(),
    user: db.prepare('SELECT id, email, full_name, created_at FROM users WHERE id = ?').get(userId),
    profile: db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(userId),
    sessions: db.prepare('SELECT * FROM activity_sessions WHERE user_id = ?').all(userId),
    breaks: db.prepare('SELECT * FROM break_logs WHERE user_id = ?').all(userId),
    calibrations: db.prepare('SELECT * FROM camera_calibrations WHERE user_id = ?').all(userId),
    experiments: db.prepare('SELECT * FROM habit_experiments WHERE user_id = ?').all(userId),
  };
  res.json(payload);
});

app.delete('/api/privacy/activity', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  db.prepare('DELETE FROM activity_sessions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM break_logs WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM camera_calibrations WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM clutter_audits WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM habit_experiments WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM user_challenges WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM reward_transactions WHERE user_id = ?').run(userId);
  recomputeBaselinesAndChallenges(userId);
  res.json({ ok: true });
});

app.delete('/api/privacy/account', requireAuth, (req: AuthRequest, res) => {
  db.prepare('DELETE FROM users WHERE id = ?').run(req.user!.id);
  res.json({ ok: true });
});

// ======================== ASK MY SCREEN HABITS (GEMINI) ========================

app.post('/api/assistant/ask', requireAuth, async (req: AuthRequest, res) => {
  const question = String(req.body?.question ?? '').trim();
  if (!question) {
    res.status(400).json({ error: 'Please enter a question about your screen habits.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Secrets to enable AI habit Q&A.',
    });
    return;
  }

  try {
    const userId = req.user!.id;
    const snapshot = buildDashboardSnapshot(userId);
    const recentSessions = db
      .prepare(
        `SELECT mode, started_at, duration_seconds, total_blinks, avg_blink_rate, confidence_level, posture_status, distance_category
         FROM activity_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT 20`
      )
      .all(userId);
    const recentBreaks = db
      .prepare('SELECT break_type, duration_seconds, logged_at FROM break_logs WHERE user_id = ? ORDER BY logged_at DESC LIMIT 20')
      .all(userId);
    const experiments = db
      .prepare('SELECT title, habit_target, status, started_at FROM habit_experiments WHERE user_id = ? ORDER BY started_at DESC LIMIT 5')
      .all(userId);

    const groundedContext = JSON.stringify(
      {
        todayDate: snapshot.todayDate,
        userGoals: {
          dailyScreenGoalMinutes: snapshot.user.dailyScreenGoalMinutes,
          preferredBreakIntervalMinutes: snapshot.user.preferredBreakIntervalMinutes,
        },
        todayKpis: snapshot.kpis,
        weeklyUsageSeries: snapshot.weeklyUsageSeries,
        baseline: snapshot.baseline,
        wellnessWeather: snapshot.weather,
        unusualHabits: snapshot.unusualHabits,
        recentNotifications: snapshot.recentNotifications.slice(0, 8),
        recentSessions,
        recentBreaks,
        experiments,
      },
      null,
      2
    );

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `User question: ${question}\n\nRecorded User Database Context (JSON):\n${groundedContext}`,
      config: {
        systemInstruction:
          'You are the EYE GUARD AI Screen Habits Assistant. Answer ONLY using the provided JSON database records for this user. Never invent or hallucinate numbers, dates, blink rates, or sessions. If a metric is null, empty, or unavailable in the records, explicitly state that no recorded data exists yet and explain how the user can record it. Never make medical diagnoses or claim to treat eye diseases—frame all guidance strictly as digital wellness awareness and habit coaching. Keep answers concise, structured, and factual.',
      },
    });

    res.json({
      answer: response.text ?? 'No response generated.',
      groundedDataAvailable: snapshot.hasAnyData,
    });
  } catch (err: unknown) {
    console.error('Assistant Gemini error:', err);
    const message = err instanceof Error ? err.message : 'Failed to reach Gemini assistant.';
    res.status(502).json({ error: `Assistant error: ${message}` });
  }
});

// ======================== VITE / STATIC HOSTING ========================

async function startServer() {
  const PORT = 3000;
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // HMR is intentionally disabled in this preview environment; serve a clean
    // zero-WebSocket @vite/client module so CSS injection works without WS errors.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8').send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {
  close() { this.remove(); }
}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EYE GUARD AI server running on http://localhost:${PORT}`);
  });
}

startServer();
