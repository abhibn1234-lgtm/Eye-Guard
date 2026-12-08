export type NavPageId =
  | 'dashboard'
  | 'monitoring'
  | 'calibration'
  | 'clutter'
  | 'digital-twin'
  | 'detective'
  | 'replay'
  | 'breaks'
  | 'experiments'
  | 'weather'
  | 'classroom'
  | 'assistant'
  | 'challenges'
  | 'reports'
  | 'profile'
  | 'privacy';

export interface AuthUser {
  id: number;
  email: string;
  fullName: string;
}

export interface DashboardSnapshot {
  todayDate: string;
  user: {
    id: number;
    email: string;
    fullName: string;
    roleTitle: string;
    institution: string;
    dailyScreenGoalMinutes: number;
    preferredBreakIntervalMinutes: number;
    targetBlinkRatePerMin: number;
    classroomOptIn: boolean;
    avatarDataUrl: string;
    faceSignature: number[];
  };
  settings: {
    theme: 'light' | 'dark';
    voiceAlertsEnabled: boolean;
    browserNotificationsEnabled: boolean;
    reminderFrequencyMinutes: number;
    breakDurationSeconds: number;
    focusModeDefault: boolean;
  };
  hasTodayData: boolean;
  hasAnyData: boolean;
  kpis: {
    todayMinutes: number;
    todayBreaksCount: number;
    todayBlinks: number;
    latestBlinkRate: number | null;
    wellnessScore: number | null;
    breakStatus: string;
    postureStatus: string;
    distanceCategory: string;
    cameraConfidenceLevel: string;
    cameraConfidenceScore: number | null;
    rewardPoints: number;
  };
  habitProgress: {
    screenMinutesUsed: number;
    screenGoalMinutes: number;
    breaksCompleted: number;
    breaksSuggested: number;
  };
  dailyActivitySeries: Array<{
    label: string;
    sessionIndex: number;
    minutes: number;
    blinks: number;
    blinkRate: number;
    confidence: number;
    mode: string;
  }>;
  weeklyUsageSeries: Array<{
    date: string;
    label: string;
    minutes: number;
    breaks: number;
    blinks: number;
  }>;
  recentNotifications: Array<{
    id: number;
    category: string;
    title: string;
    message: string;
    is_read: number;
    created_at: string;
  }>;
  recommendations: Array<{
    title: string;
    detail: string;
    basis: string;
  }>;
  weather: {
    condition: 'sunny' | 'cloudy' | 'warning' | 'untracked';
    title: string;
    summary: string;
    factors: string[];
  };
  unusualHabits: Array<{
    title: string;
    explanation: string;
    factor: string;
    severity: 'info' | 'attention' | 'warning';
  }>;
  baseline: {
    avg_daily_minutes: number;
    avg_session_minutes: number;
    avg_breaks_per_hour: number;
    avg_reliable_blink_rate: number;
    sample_days: number;
  };
  digitalTwin: {
    totalSessions: number;
    totalMinutes: number;
    totalBlinks: number;
    avgConfidence: number | null;
    postureDistribution: Array<{ posture_status: string; count: number }>;
  };
  latestCalibration: {
    id: number;
    face_detected: number;
    lighting_score: number;
    stability_score: number;
    baseline_inter_ocular_ratio: number;
    baseline_ear: number;
    readiness_status: string;
    notes: string;
    created_at: string;
  } | null;
}

export interface ExperimentItem {
  id: number;
  title: string;
  hypothesis: string;
  habit_target: string;
  baseline_daily_minutes: number;
  baseline_breaks_per_day: number;
  status: 'active' | 'completed' | 'paused';
  started_at: string;
  ended_at: string | null;
  logs: Array<{
    id: number;
    log_date: string;
    phase: 'baseline' | 'intervention';
    screen_minutes: number;
    breaks_taken: number;
    comfort_rating: number;
    notes: string;
  }>;
}

export interface ClassroomGroupItem {
  id: number;
  name: string;
  courseCode: string;
  joinCode: string;
  totalMembers: number;
  optedInMembers: number;
  minMembersRequired: number;
  userOptedIn: boolean;
  privacyMet: boolean;
  aggregated: {
    avgWeeklyMinutes: number;
    avgWeeklyBreaks: number;
    activeParticipants: number;
    dailySeries: Array<{ label: string; avgMinutes: number; avgBreaks: number }>;
  } | null;
}

export interface ReportPayload {
  range: 'weekly' | 'monthly';
  summary: {
    totalMinutes: number;
    totalSessions: number;
    avgSessionMinutes: number;
    totalBreaks: number;
    avgReliableBlinkRate: number | null;
  };
  dailySeries: Array<{
    date: string;
    label: string;
    minutes: number;
    breaks: number;
    avgBlinkRate: number | null;
  }>;
  postureBreakdown: Record<string, number>;
  recommendations: Array<{ title: string; detail: string; basis: string }>;
}
