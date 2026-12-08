import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), 'eyeguard.db');
export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id INTEGER PRIMARY KEY,
      role_title TEXT NOT NULL DEFAULT 'College Student',
      institution TEXT NOT NULL DEFAULT '',
      daily_screen_goal_minutes INTEGER NOT NULL DEFAULT 360,
      preferred_break_interval_minutes INTEGER NOT NULL DEFAULT 30,
      target_blink_rate_per_min INTEGER NOT NULL DEFAULT 15,
      classroom_opt_in INTEGER NOT NULL DEFAULT 0,
      avatar_data_url TEXT NOT NULL DEFAULT '',
      face_signature_json TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id INTEGER PRIMARY KEY,
      theme TEXT NOT NULL DEFAULT 'dark',
      voice_alerts_enabled INTEGER NOT NULL DEFAULT 1,
      browser_notifications_enabled INTEGER NOT NULL DEFAULT 1,
      reminder_frequency_minutes INTEGER NOT NULL DEFAULT 30,
      break_duration_seconds INTEGER NOT NULL DEFAULT 30,
      focus_mode_default INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS camera_calibrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      face_detected INTEGER NOT NULL DEFAULT 0,
      lighting_score REAL NOT NULL DEFAULT 0,
      stability_score REAL NOT NULL DEFAULT 0,
      baseline_inter_ocular_ratio REAL NOT NULL DEFAULT 0,
      baseline_ear REAL NOT NULL DEFAULT 0.24,
      readiness_status TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS activity_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      mode TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      total_blinks INTEGER NOT NULL DEFAULT 0,
      reliable_blink_seconds INTEGER NOT NULL DEFAULT 0,
      avg_blink_rate REAL,
      avg_confidence_score REAL NOT NULL DEFAULT 0,
      confidence_level TEXT NOT NULL DEFAULT 'manual',
      posture_status TEXT NOT NULL DEFAULT 'untracked',
      distance_category TEXT NOT NULL DEFAULT 'uncalibrated',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blink_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      logged_at TEXT NOT NULL,
      blinks_in_interval INTEGER NOT NULL DEFAULT 0,
      estimated_rate_per_min REAL NOT NULL DEFAULT 0,
      tracking_confidence REAL NOT NULL DEFAULT 0,
      is_reliable INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (session_id) REFERENCES activity_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS posture_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      logged_at TEXT NOT NULL,
      head_tilt_deg REAL NOT NULL DEFAULT 0,
      posture_label TEXT NOT NULL,
      distance_category TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES activity_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS break_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      session_id INTEGER,
      break_type TEXT NOT NULL DEFAULT 'screen_rest',
      duration_seconds INTEGER NOT NULL DEFAULT 30,
      completed INTEGER NOT NULL DEFAULT 1,
      logged_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES activity_sessions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS personal_baselines (
      user_id INTEGER PRIMARY KEY,
      avg_daily_minutes REAL NOT NULL DEFAULT 0,
      avg_session_minutes REAL NOT NULL DEFAULT 0,
      avg_breaks_per_hour REAL NOT NULL DEFAULT 0,
      avg_reliable_blink_rate REAL NOT NULL DEFAULT 0,
      sample_days INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wellness_insights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      insight_type TEXT NOT NULL,
      title TEXT NOT NULL,
      explanation TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS clutter_audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      source_label TEXT NOT NULL,
      text_density_score REAL NOT NULL,
      element_count INTEGER NOT NULL,
      small_text_ratio REAL NOT NULL,
      contrast_score REAL NOT NULL,
      complexity_index REAL NOT NULL,
      suggestions_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS habit_experiments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      hypothesis TEXT NOT NULL,
      habit_target TEXT NOT NULL,
      baseline_daily_minutes REAL NOT NULL DEFAULT 0,
      baseline_breaks_per_day REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS experiment_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      experiment_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      log_date TEXT NOT NULL,
      phase TEXT NOT NULL,
      screen_minutes INTEGER NOT NULL DEFAULT 0,
      breaks_taken INTEGER NOT NULL DEFAULT 0,
      comfort_rating INTEGER NOT NULL DEFAULT 3,
      notes TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (experiment_id) REFERENCES habit_experiments(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      target_value INTEGER NOT NULL,
      metric_key TEXT NOT NULL,
      reward_points INTEGER NOT NULL DEFAULT 50,
      badge_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      challenge_id INTEGER NOT NULL,
      progress_value INTEGER NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      UNIQUE (user_id, challenge_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (challenge_id) REFERENCES challenges(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reward_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      points INTEGER NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS classroom_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      course_code TEXT NOT NULL DEFAULT '',
      join_code TEXT NOT NULL UNIQUE,
      created_by INTEGER NOT NULL,
      min_members_for_aggregation INTEGER NOT NULL DEFAULT 3,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      opted_in INTEGER NOT NULL DEFAULT 1,
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES classroom_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_start ON activity_sessions(user_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_breaks_user_time ON break_logs(user_id, logged_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
  `);

  // Safe column migration for existing SQLite databases
  const profileCols = db.prepare('PRAGMA table_info(user_profiles)').all() as Array<{ name: string }>;
  const colNames = new Set(profileCols.map((c) => c.name));
  if (!colNames.has('avatar_data_url')) {
    db.exec("ALTER TABLE user_profiles ADD COLUMN avatar_data_url TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has('face_signature_json')) {
    db.exec("ALTER TABLE user_profiles ADD COLUMN face_signature_json TEXT NOT NULL DEFAULT ''");
  }

  const seedChallenges = [
    {
      code: 'first_calibration',
      title: 'Calibrated Vision Setup',
      description: 'Complete a camera readiness calibration check with acceptable lighting and face alignment.',
      target_value: 1,
      metric_key: 'calibrations_ready',
      reward_points: 50,
      badge_name: 'Optical Calibration Ready',
    },
    {
      code: 'five_breaks',
      title: 'Scheduled Break Steward',
      description: 'Log 5 deliberate eye rest breaks to interrupt continuous screen focus.',
      target_value: 5,
      metric_key: 'breaks_total',
      reward_points: 100,
      badge_name: 'Break Rhythm Builder',
    },
    {
      code: 'three_sessions',
      title: 'Habit Awareness Streak',
      description: 'Record 3 monitoring or manual screen wellness sessions.',
      target_value: 3,
      metric_key: 'sessions_total',
      reward_points: 120,
      badge_name: 'Consistent Observer',
    },
    {
      code: 'first_experiment',
      title: 'Wellness Researcher',
      description: 'Launch a personal screen-habit experiment in the Research Experiment Lab.',
      target_value: 1,
      metric_key: 'experiments_total',
      reward_points: 150,
      badge_name: 'Lab Investigator',
    },
    {
      code: 'clutter_audit',
      title: 'Ergonomic Display Auditor',
      description: 'Run a Screen Clutter & Comfort check to evaluate reading density.',
      target_value: 1,
      metric_key: 'audits_total',
      reward_points: 75,
      badge_name: 'Clarity Specialist',
    },
  ];

  const insertChallenge = db.prepare(`
    INSERT OR IGNORE INTO challenges (code, title, description, target_value, metric_key, reward_points, badge_name)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const ch of seedChallenges) {
    insertChallenge.run(
      ch.code,
      ch.title,
      ch.description,
      ch.target_value,
      ch.metric_key,
      ch.reward_points,
      ch.badge_name
    );
  }

  db.prepare("UPDATE challenges SET title = 'Scheduled Break Steward' WHERE code = 'five_breaks'").run();
}
