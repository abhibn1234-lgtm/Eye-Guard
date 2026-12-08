import { db } from './db.ts';

export interface WeatherRuleResult {
  condition: 'sunny' | 'cloudy' | 'warning' | 'untracked';
  title: string;
  summary: string;
  factors: string[];
}

export function recomputeBaselinesAndChallenges(userId: number): void {
  const dayStats = db
    .prepare(
      `SELECT date(started_at) as day,
              SUM(duration_seconds) / 60.0 as minutes,
              COUNT(*) as sessions,
              AVG(duration_seconds) / 60.0 as avg_session_min
       FROM activity_sessions
       WHERE user_id = ?
       GROUP BY date(started_at)`
    )
    .all(userId) as Array<{ day: string; minutes: number; sessions: number; avg_session_min: number }>;

  const totalSessionsRow = db
    .prepare('SELECT COUNT(*) as cnt, COALESCE(SUM(duration_seconds), 0) as total_sec FROM activity_sessions WHERE user_id = ?')
    .get(userId) as { cnt: number; total_sec: number };

  const totalBreaksRow = db
    .prepare('SELECT COUNT(*) as cnt FROM break_logs WHERE user_id = ? AND completed = 1')
    .get(userId) as { cnt: number };

  const reliableBlinkRow = db
    .prepare(
      `SELECT AVG(avg_blink_rate) as avg_rate
       FROM activity_sessions
       WHERE user_id = ? AND avg_blink_rate IS NOT NULL AND reliable_blink_seconds >= 15`
    )
    .get(userId) as { avg_rate: number | null };

  const sampleDays = dayStats.length;
  const avgDailyMinutes =
    sampleDays > 0 ? dayStats.reduce((sum, d) => sum + Number(d.minutes || 0), 0) / sampleDays : 0;
  const avgSessionMinutes =
    totalSessionsRow.cnt > 0 ? totalSessionsRow.total_sec / 60.0 / totalSessionsRow.cnt : 0;
  const totalHours = totalSessionsRow.total_sec / 3600.0;
  const avgBreaksPerHour = totalHours > 0.05 ? totalBreaksRow.cnt / totalHours : totalBreaksRow.cnt;
  const avgReliableBlinkRate = reliableBlinkRow?.avg_rate ? Number(reliableBlinkRow.avg_rate) : 0;

  db.prepare(
    `INSERT INTO personal_baselines (user_id, avg_daily_minutes, avg_session_minutes, avg_breaks_per_hour, avg_reliable_blink_rate, sample_days, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       avg_daily_minutes = excluded.avg_daily_minutes,
       avg_session_minutes = excluded.avg_session_minutes,
       avg_breaks_per_hour = excluded.avg_breaks_per_hour,
       avg_reliable_blink_rate = excluded.avg_reliable_blink_rate,
       sample_days = excluded.sample_days,
       updated_at = datetime('now')`
  ).run(userId, avgDailyMinutes, avgSessionMinutes, avgBreaksPerHour, avgReliableBlinkRate, sampleDays);

  // Evaluate challenge progress from real counts
  const readyCalibrations = (
    db
      .prepare("SELECT COUNT(*) as cnt FROM camera_calibrations WHERE user_id = ? AND readiness_status = 'ready'")
      .get(userId) as { cnt: number }
  ).cnt;
  const experimentsTotal = (
    db.prepare('SELECT COUNT(*) as cnt FROM habit_experiments WHERE user_id = ?').get(userId) as { cnt: number }
  ).cnt;
  const auditsTotal = (
    db.prepare('SELECT COUNT(*) as cnt FROM clutter_audits WHERE user_id = ?').get(userId) as { cnt: number }
  ).cnt;

  const metricMap: Record<string, number> = {
    calibrations_ready: readyCalibrations,
    breaks_total: totalBreaksRow.cnt,
    sessions_total: totalSessionsRow.cnt,
    experiments_total: experimentsTotal,
    audits_total: auditsTotal,
  };

  const challenges = db.prepare('SELECT * FROM challenges').all() as Array<{
    id: number;
    code: string;
    title: string;
    target_value: number;
    metric_key: string;
    reward_points: number;
    badge_name: string;
  }>;

  for (const ch of challenges) {
    const progress = metricMap[ch.metric_key] ?? 0;
    const existing = db
      .prepare('SELECT * FROM user_challenges WHERE user_id = ? AND challenge_id = ?')
      .get(userId, ch.id) as { id: number; completed: number } | undefined;

    const isComplete = progress >= ch.target_value ? 1 : 0;

    if (!existing) {
      db.prepare(
        `INSERT INTO user_challenges (user_id, challenge_id, progress_value, completed, completed_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(userId, ch.id, Math.min(progress, ch.target_value), isComplete, isComplete ? new Date().toISOString() : null);

      if (isComplete) {
        db.prepare('INSERT INTO reward_transactions (user_id, points, reason) VALUES (?, ?, ?)').run(
          userId,
          ch.reward_points,
          `Unlocked badge: ${ch.badge_name}`
        );
        db.prepare('INSERT INTO notifications (user_id, category, title, message) VALUES (?, ?, ?, ?)').run(
          userId,
          'challenge',
          `Challenge Completed: ${ch.title}`,
          `You earned ${ch.reward_points} wellness points and the "${ch.badge_name}" badge.`
        );
      }
    } else {
      const newlyCompleted = existing.completed === 0 && isComplete === 1;
      db.prepare(
        `UPDATE user_challenges
         SET progress_value = ?, completed = ?, completed_at = COALESCE(completed_at, ?)
         WHERE id = ?`
      ).run(
        Math.min(progress, ch.target_value),
        isComplete,
        newlyCompleted ? new Date().toISOString() : null,
        existing.id
      );

      if (newlyCompleted) {
        db.prepare('INSERT INTO reward_transactions (user_id, points, reason) VALUES (?, ?, ?)').run(
          userId,
          ch.reward_points,
          `Unlocked badge: ${ch.badge_name}`
        );
        db.prepare('INSERT INTO notifications (user_id, category, title, message) VALUES (?, ?, ?, ?)').run(
          userId,
          'challenge',
          `Challenge Completed: ${ch.title}`,
          `You earned ${ch.reward_points} wellness points and the "${ch.badge_name}" badge.`
        );
      }
    }
  }
}

export function computeWellnessWeather(params: {
  todayMinutes: number;
  todayBreaks: number;
  longestTodaySessionMin: number;
  postureWarningsToday: number;
  goalMinutes: number;
  breakIntervalMinutes: number;
  hasAnyData: boolean;
}): WeatherRuleResult {
  const {
    todayMinutes,
    todayBreaks,
    longestTodaySessionMin,
    postureWarningsToday,
    goalMinutes,
    breakIntervalMinutes,
    hasAnyData,
  } = params;

  if (!hasAnyData || (todayMinutes === 0 && todayBreaks === 0)) {
    return {
      condition: 'untracked',
      title: 'Awaiting Today’s Screen Data',
      summary: 'Start a live camera session or log a manual study block to calculate today’s Wellness Weather.',
      factors: ['No screen sessions or breaks recorded yet for today.'],
    };
  }

  const interval = Math.max(10, breakIntervalMinutes || 30);
  const expectedBreaks = Math.floor(todayMinutes / interval);
  const factors: string[] = [];

  if (longestTodaySessionMin >= 60) {
    factors.push(`Longest continuous session today reached ${Math.round(longestTodaySessionMin)} minutes (>= 60 min threshold).`);
  }
  if (expectedBreaks >= 2 && todayBreaks < Math.ceil(expectedBreaks * 0.5)) {
    factors.push(`${todayBreaks} breaks logged vs ${expectedBreaks} expected at ${interval}-minute intervals.`);
  }
  if (todayMinutes > goalMinutes) {
    factors.push(`Today's screen duration (${Math.round(todayMinutes)} min) exceeded your ${goalMinutes} min average screen timing.`);
  }
  if (postureWarningsToday >= 2) {
    factors.push(`${postureWarningsToday} posture or proximity alerts recorded today.`);
  }

  if (longestTodaySessionMin >= 75 || (expectedBreaks >= 3 && todayBreaks === 0) || todayMinutes > goalMinutes * 1.15) {
    return {
      condition: 'warning',
      title: 'Storm Advisory — Prolonged Strain Pattern',
      summary: 'Extended uninterrupted screen blocks or missed breaks were recorded today. Schedule a 5-minute away-from-screen reset.',
      factors: factors.length > 0 ? factors : ['Extended session duration detected without sufficient breaks.'],
    };
  }

  if (factors.length > 0) {
    return {
      condition: 'cloudy',
      title: 'Partly Cloudy — Habit Attention Needed',
      summary: 'Your screen activity is moderate, though break pacing or posture alignment has room to improve.',
      factors,
    };
  }

  return {
    condition: 'sunny',
    title: 'Clear Skies — Balanced Screen Rhythm',
    summary: 'Today’s recorded sessions and break cadence align cleanly with your healthy eye wellness targets.',
    factors: [
      `${Math.round(todayMinutes)} minutes recorded within your ${goalMinutes} min daily budget.`,
      `${todayBreaks} deliberate breaks logged today.`,
    ],
  };
}

export function buildDashboardSnapshot(userId: number) {
  const user = db.prepare('SELECT id, email, full_name, created_at FROM users WHERE id = ?').get(userId) as {
    id: number;
    email: string;
    full_name: string;
    created_at: string;
  };
  const profile = db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(userId) as {
    role_title: string;
    institution: string;
    daily_screen_goal_minutes: number;
    preferred_break_interval_minutes: number;
    target_blink_rate_per_min: number;
    classroom_opt_in: number;
    avatar_data_url?: string;
    face_signature_json?: string;
  };
  const settings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId) as {
    theme: string;
    voice_alerts_enabled: number;
    browser_notifications_enabled: number;
    reminder_frequency_minutes: number;
    break_duration_seconds: number;
    focus_mode_default: number;
  };
  const baseline = db.prepare('SELECT * FROM personal_baselines WHERE user_id = ?').get(userId) as
    | {
        avg_daily_minutes: number;
        avg_session_minutes: number;
        avg_breaks_per_hour: number;
        avg_reliable_blink_rate: number;
        sample_days: number;
      }
    | undefined;

  const todayDate = new Date().toISOString().slice(0, 10);

  const todaySessions = db
    .prepare(
      `SELECT * FROM activity_sessions
       WHERE user_id = ? AND date(started_at) = date('now')
       ORDER BY started_at ASC`
    )
    .all(userId) as Array<{
    id: number;
    mode: string;
    started_at: string;
    ended_at: string | null;
    duration_seconds: number;
    total_blinks: number;
    reliable_blink_seconds: number;
    avg_blink_rate: number | null;
    avg_confidence_score: number;
    confidence_level: string;
    posture_status: string;
    distance_category: string;
    notes: string;
  }>;

  const todayBreaks = db
    .prepare(
      `SELECT * FROM break_logs
       WHERE user_id = ? AND date(logged_at) = date('now')
       ORDER BY logged_at DESC`
    )
    .all(userId) as Array<{
    id: number;
    break_type: string;
    duration_seconds: number;
    completed: number;
    logged_at: string;
  }>;

  const totalSessionsCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM activity_sessions WHERE user_id = ?').get(userId) as { cnt: number }
  ).cnt;

  const latestSession = db
    .prepare('SELECT * FROM activity_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT 1')
    .get(userId) as (typeof todaySessions)[0] | undefined;

  const latestCalibration = db
    .prepare('SELECT * FROM camera_calibrations WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(userId) as
    | {
        id: number;
        face_detected: number;
        lighting_score: number;
        stability_score: number;
        baseline_inter_ocular_ratio: number;
        baseline_ear: number;
        readiness_status: string;
        notes: string;
        created_at: string;
      }
    | undefined;

  const todaySeconds = todaySessions.reduce((s, x) => s + (x.duration_seconds || 0), 0);
  const todayMinutes = Math.round((todaySeconds / 60) * 10) / 10;
  const todayBlinks = todaySessions.reduce((s, x) => s + (x.total_blinks || 0), 0);
  const longestTodaySessionMin =
    todaySessions.length > 0 ? Math.max(...todaySessions.map((s) => (s.duration_seconds || 0) / 60)) : 0;
  const postureWarningsToday = todaySessions.filter(
    (s) => s.posture_status === 'forward_lean' || s.posture_status === 'tilted' || s.distance_category === 'too_close'
  ).length;

  // Latest reliable blink rate
  const latestReliableBlinkSession = db
    .prepare(
      `SELECT avg_blink_rate, started_at, confidence_level
       FROM activity_sessions
       WHERE user_id = ? AND avg_blink_rate IS NOT NULL AND reliable_blink_seconds >= 15
       ORDER BY started_at DESC LIMIT 1`
    )
    .get(userId) as { avg_blink_rate: number; started_at: string; confidence_level: string } | undefined;

  // Calculate transparent rule-based Eye Wellness Awareness Score (0-100) only when real data exists
  const hasTodayData = todaySessions.length > 0 || todayBreaks.length > 0;
  const hasAnyData = totalSessionsCount > 0 || todayBreaks.length > 0;

  let wellnessScore: number | null = null;
  if (hasTodayData) {
    let score = 78;
    const expectedBreaks = Math.floor(todayMinutes / Math.max(10, profile.preferred_break_interval_minutes || 30));
    if (expectedBreaks > 0) {
      const adherence = Math.min(1, todayBreaks.length / expectedBreaks);
      score += Math.round((adherence - 0.5) * 24);
    } else if (todayBreaks.length > 0) {
      score += 8;
    }
    if (longestTodaySessionMin > 60) score -= 12;
    if (todayMinutes > profile.daily_screen_goal_minutes) score -= 10;
    if (postureWarningsToday > 0) score -= Math.min(14, postureWarningsToday * 5);
    if (latestReliableBlinkSession) {
      const rate = latestReliableBlinkSession.avg_blink_rate;
      if (rate >= 15 && rate <= 20) score += 6;
      else if (rate > 20) score += 3;
    }
    wellnessScore = Math.max(25, Math.min(99, score));
  }

  // Weekly chart series (last 7 days from SQLite)
  const weeklyRows = db
    .prepare(
      `SELECT date(started_at) as day,
              ROUND(SUM(duration_seconds) / 60.0, 1) as minutes,
              SUM(total_blinks) as blinks
       FROM activity_sessions
       WHERE user_id = ? AND date(started_at) >= date('now', '-6 days')
       GROUP BY date(started_at)`
    )
    .all(userId) as Array<{ day: string; minutes: number; blinks: number }>;

  const weeklyBreakRows = db
    .prepare(
      `SELECT date(logged_at) as day, COUNT(*) as breaks
       FROM break_logs
       WHERE user_id = ? AND date(logged_at) >= date('now', '-6 days')
       GROUP BY date(logged_at)`
    )
    .all(userId) as Array<{ day: string; breaks: number }>;

  const weeklyUsageSeries: Array<{ date: string; label: string; minutes: number; breaks: number; blinks: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    const usage = weeklyRows.find((r) => r.day === iso);
    const brk = weeklyBreakRows.find((r) => r.day === iso);
    weeklyUsageSeries.push({
      date: iso,
      label,
      minutes: usage ? Number(usage.minutes) : 0,
      breaks: brk ? Number(brk.breaks) : 0,
      blinks: usage ? Number(usage.blinks) : 0,
    });
  }

  // Daily activity series (today's sessions + breaks timeline points)
  const dailyActivitySeries = todaySessions.map((s, idx) => ({
    label: new Date(s.started_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    sessionIndex: idx + 1,
    minutes: Math.round((s.duration_seconds / 60) * 10) / 10,
    blinks: s.total_blinks,
    blinkRate: s.avg_blink_rate ?? 0,
    confidence: Math.round(s.avg_confidence_score),
    mode: s.mode,
  }));

  const recentNotifications = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 8')
    .all(userId) as Array<{
    id: number;
    category: string;
    title: string;
    message: string;
    is_read: number;
    created_at: string;
  }>;

  const weather = computeWellnessWeather({
    todayMinutes,
    todayBreaks: todayBreaks.length,
    longestTodaySessionMin,
    postureWarningsToday,
    goalMinutes: profile.daily_screen_goal_minutes,
    breakIntervalMinutes: profile.preferred_break_interval_minutes,
    hasAnyData: hasTodayData,
  });

  // Rule-based personalized recommendations grounded in real user data
  const recommendations: Array<{ title: string; detail: string; basis: string }> = [];
  if (!latestCalibration || latestCalibration.readiness_status !== 'ready') {
    recommendations.push({
      title: 'Complete Camera Calibration',
      detail: 'Run the pre-monitoring calibration check so lighting and inter-ocular baselines are verified before relying on blink estimates.',
      basis: 'No ready calibration profile on record',
    });
  }
  if (!hasTodayData) {
    recommendations.push({
      title: 'Record Your First Wellness Session Today',
      detail: 'Start Live AI Monitoring with your webcam or log a manual focus block to begin building your personal baseline.',
      basis: 'Zero sessions recorded today',
    });
  } else {
    const expectedBreaks = Math.floor(todayMinutes / Math.max(10, profile.preferred_break_interval_minutes || 30));
    if (expectedBreaks > todayBreaks.length) {
      recommendations.push({
        title: 'Stay Aligned with Your Break Schedule',
        detail: `You have logged ${todayBreaks.length} break(s) for ${todayMinutes} minutes of screen time today. Aim for 1 rest break every ${profile.preferred_break_interval_minutes} minutes.`,
        basis: 'Recorded session duration vs. break count today',
      });
    }
    if (longestTodaySessionMin > 50) {
      recommendations.push({
        title: 'Split Extended Study Blocks',
        detail: `Your longest continuous session today was ${Math.round(longestTodaySessionMin)} minutes. Adding a 2-minute away-from-screen pause around minute 40 reduces sustained focus fatigue.`,
        basis: 'Longest session threshold (>50 min)',
      });
    }
    if (postureWarningsToday > 0) {
      recommendations.push({
        title: 'Adjust Display Height & Viewing Distance',
        detail: `${postureWarningsToday} session(s) today noted forward lean or tilted head alignment. Raise your laptop stand so the top bezel aligns closer to eye level.`,
        basis: 'Recorded posture awareness flags today',
      });
    }
    if (latestReliableBlinkSession && latestReliableBlinkSession.avg_blink_rate < 15) {
      recommendations.push({
        title: 'Conscious Blinking Prompt',
        detail: `Your latest reliable camera session averaged ${latestReliableBlinkSession.avg_blink_rate.toFixed(1)} blinks/min, below the target 15–20 blinks/min range.`,
        basis: 'Reliable camera blink cadence (<15/min; target 15–20/min)',
      });
    } else if (latestReliableBlinkSession && latestReliableBlinkSession.avg_blink_rate > 20) {
      recommendations.push({
        title: 'Elevated Blinking Notice',
        detail: `Your latest reliable camera session averaged ${latestReliableBlinkSession.avg_blink_rate.toFixed(1)} blinks/min, above the typical 15–20 blinks/min range. Take a short screen rest if your eyes feel fatigued.`,
        basis: 'Reliable camera blink cadence (>20/min; target 15–20/min)',
      });
    }
  }

  if (recommendations.length === 0) {
    recommendations.push({
      title: 'Maintain Your Current Rhythm',
      detail: 'Today’s recorded break pacing and posture logs are on track. Consider starting a 7-day habit experiment in the Research Lab to test evening dim-display routines.',
      basis: 'All today thresholds nominal',
    });
  }

  // Unusual habit detector (Feature C)
  const unusualHabits: Array<{ title: string; explanation: string; factor: string; severity: 'info' | 'attention' | 'warning' }> = [];
  if (baseline && baseline.sample_days >= 2 && hasTodayData) {
    if (todayMinutes > baseline.avg_daily_minutes * 1.25 && todayMinutes >= 30) {
      unusualHabits.push({
        title: 'Longer-Than-Usual Daily Screen Time',
        explanation: `Today's ${todayMinutes} minutes is ${Math.round(((todayMinutes - baseline.avg_daily_minutes) / Math.max(1, baseline.avg_daily_minutes)) * 100)}% above your ${baseline.sample_days}-day average of ${baseline.avg_daily_minutes.toFixed(1)} min/day. This reflects workload changes, not a medical symptom.`,
        factor: `Daily duration: ${todayMinutes} min vs baseline ${baseline.avg_daily_minutes.toFixed(1)} min`,
        severity: 'attention',
      });
    }
    if (longestTodaySessionMin > baseline.avg_session_minutes * 1.35 && longestTodaySessionMin >= 35) {
      unusualHabits.push({
        title: 'Extended Unbroken Session Block',
        explanation: `Your longest session today (${Math.round(longestTodaySessionMin)} min) exceeded your typical session length (${baseline.avg_session_minutes.toFixed(1)} min).`,
        factor: `Peak session: ${Math.round(longestTodaySessionMin)} min vs baseline ${baseline.avg_session_minutes.toFixed(1)} min`,
        severity: 'warning',
      });
    }
    const todayHours = todayMinutes / 60;
    const todayBreaksPerHour = todayHours >= 0.4 ? todayBreaks.length / todayHours : null;
    if (todayBreaksPerHour !== null && baseline.avg_breaks_per_hour > 0.5 && todayBreaksPerHour < baseline.avg_breaks_per_hour * 0.6) {
      unusualHabits.push({
        title: 'Fewer Breaks Than Your Personal Baseline',
        explanation: `Today's break pace (${todayBreaksPerHour.toFixed(1)}/hr) is lower than your historical average (${baseline.avg_breaks_per_hour.toFixed(1)}/hr).`,
        factor: `Break cadence: ${todayBreaksPerHour.toFixed(1)}/hr vs ${baseline.avg_breaks_per_hour.toFixed(1)}/hr`,
        severity: 'attention',
      });
    }
  }

  // Digital Twin summary (Feature E)
  const allTimeStats = db
    .prepare(
      `SELECT COUNT(*) as total_sessions,
              COALESCE(SUM(duration_seconds), 0) as total_seconds,
              COALESCE(SUM(total_blinks), 0) as total_blinks,
              AVG(CASE WHEN avg_confidence_score > 0 THEN avg_confidence_score END) as avg_conf
       FROM activity_sessions WHERE user_id = ?`
    )
    .get(userId) as {
    total_sessions: number;
    total_seconds: number;
    total_blinks: number;
    avg_conf: number | null;
  };

  const postureDistribution = db
    .prepare(
      `SELECT posture_status, COUNT(*) as count
       FROM activity_sessions
       WHERE user_id = ?
       GROUP BY posture_status`
    )
    .all(userId) as Array<{ posture_status: string; count: number }>;

  const totalPointsRow = db
    .prepare('SELECT COALESCE(SUM(points), 0) as total FROM reward_transactions WHERE user_id = ?')
    .get(userId) as { total: number };

  let breakStatus = 'No sessions today';
  if (hasTodayData) {
    const expected = Math.floor(todayMinutes / Math.max(10, profile.preferred_break_interval_minutes || 30));
    if (expected === 0) breakStatus = todayBreaks.length > 0 ? 'Break Logged' : 'Within First Interval';
    else if (todayBreaks.length >= expected) breakStatus = 'On Schedule';
    else breakStatus = 'Break Recommended';
  }

  let parsedFaceSignature: number[] = [];
  if (profile.face_signature_json) {
    try {
      const raw = JSON.parse(profile.face_signature_json);
      if (Array.isArray(raw)) {
        parsedFaceSignature = raw.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
      }
    } catch {
      parsedFaceSignature = [];
    }
  }

  return {
    todayDate,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      roleTitle: profile.role_title,
      institution: profile.institution,
      dailyScreenGoalMinutes: profile.daily_screen_goal_minutes,
      preferredBreakIntervalMinutes: profile.preferred_break_interval_minutes,
      targetBlinkRatePerMin: profile.target_blink_rate_per_min,
      classroomOptIn: Boolean(profile.classroom_opt_in),
      avatarDataUrl: profile.avatar_data_url ?? '',
      faceSignature: parsedFaceSignature,
    },
    settings: {
      theme: settings.theme,
      voiceAlertsEnabled: Boolean(settings.voice_alerts_enabled),
      browserNotificationsEnabled: Boolean(settings.browser_notifications_enabled),
      reminderFrequencyMinutes: settings.reminder_frequency_minutes,
      breakDurationSeconds: settings.break_duration_seconds,
      focusModeDefault: Boolean(settings.focus_mode_default),
    },
    hasTodayData,
    hasAnyData,
    kpis: {
      todayMinutes,
      todayBreaksCount: todayBreaks.length,
      todayBlinks,
      latestBlinkRate: latestReliableBlinkSession ? Number(latestReliableBlinkSession.avg_blink_rate.toFixed(1)) : null,
      wellnessScore,
      breakStatus,
      postureStatus: latestSession ? latestSession.posture_status : 'untracked',
      distanceCategory: latestSession ? latestSession.distance_category : 'uncalibrated',
      cameraConfidenceLevel: latestCalibration ? latestCalibration.readiness_status : 'uncalibrated',
      cameraConfidenceScore: latestCalibration ? Math.round((latestCalibration.lighting_score + latestCalibration.stability_score) / 2) : null,
      rewardPoints: totalPointsRow.total,
    },
    habitProgress: {
      screenMinutesUsed: todayMinutes,
      screenGoalMinutes: profile.daily_screen_goal_minutes,
      breaksCompleted: todayBreaks.length,
      breaksSuggested: Math.max(1, Math.floor(todayMinutes / Math.max(10, profile.preferred_break_interval_minutes))),
    },
    dailyActivitySeries,
    weeklyUsageSeries,
    recentNotifications,
    recommendations,
    weather,
    unusualHabits,
    baseline: baseline ?? {
      avg_daily_minutes: 0,
      avg_session_minutes: 0,
      avg_breaks_per_hour: 0,
      avg_reliable_blink_rate: 0,
      sample_days: 0,
    },
    digitalTwin: {
      totalSessions: allTimeStats.total_sessions,
      totalMinutes: Math.round(allTimeStats.total_seconds / 60),
      totalBlinks: allTimeStats.total_blinks,
      avgConfidence: allTimeStats.avg_conf ? Math.round(allTimeStats.avg_conf) : null,
      postureDistribution,
    },
    latestCalibration: latestCalibration ?? null,
  };
}
