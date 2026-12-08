-- EYE GUARD AI — Normalized MySQL Reference Schema
-- Digital Eye Wellness Intelligence Lab

CREATE DATABASE IF NOT EXISTS eye_guard_ai CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE eye_guard_ai;

CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_email (email)
);

CREATE TABLE user_profiles (
  user_id INT PRIMARY KEY,
  role_title VARCHAR(100) DEFAULT 'College Student',
  institution VARCHAR(150) DEFAULT '',
  daily_screen_goal_minutes INT DEFAULT 360,
  preferred_break_interval_minutes INT DEFAULT 20,
  target_blink_rate_per_min INT DEFAULT 15,
  classroom_opt_in TINYINT(1) DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE user_settings (
  user_id INT PRIMARY KEY,
  theme VARCHAR(16) DEFAULT 'dark',
  voice_alerts_enabled TINYINT(1) DEFAULT 1,
  browser_notifications_enabled TINYINT(1) DEFAULT 1,
  reminder_frequency_minutes INT DEFAULT 20,
  break_duration_seconds INT DEFAULT 20,
  focus_mode_default TINYINT(1) DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE camera_calibrations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  face_detected TINYINT(1) NOT NULL,
  lighting_score DECIMAL(5,2) NOT NULL,
  stability_score DECIMAL(5,2) NOT NULL,
  baseline_inter_ocular_ratio DECIMAL(8,5) DEFAULT 0,
  baseline_ear DECIMAL(6,4) DEFAULT 0.2400,
  readiness_status ENUM('ready', 'needs_adjustment', 'failed') NOT NULL,
  notes VARCHAR(255) DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_calibrations_user_time (user_id, created_at)
);

CREATE TABLE activity_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  mode ENUM('camera', 'manual') NOT NULL,
  started_at DATETIME NOT NULL,
  ended_at DATETIME NULL,
  duration_seconds INT NOT NULL DEFAULT 0,
  total_blinks INT NOT NULL DEFAULT 0,
  reliable_blink_seconds INT NOT NULL DEFAULT 0,
  avg_blink_rate DECIMAL(6,2) DEFAULT NULL,
  avg_confidence_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  confidence_level ENUM('high', 'medium', 'low', 'manual') NOT NULL DEFAULT 'manual',
  posture_status ENUM('aligned', 'forward_lean', 'tilted', 'untracked') NOT NULL DEFAULT 'untracked',
  distance_category ENUM('optimal', 'too_close', 'too_far', 'uncalibrated') NOT NULL DEFAULT 'uncalibrated',
  notes VARCHAR(255) DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_sessions_user_date (user_id, started_at)
);

CREATE TABLE blink_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  session_id INT NOT NULL,
  user_id INT NOT NULL,
  logged_at DATETIME NOT NULL,
  blinks_in_interval INT NOT NULL DEFAULT 0,
  estimated_rate_per_min DECIMAL(6,2) NOT NULL DEFAULT 0,
  tracking_confidence DECIMAL(5,2) NOT NULL DEFAULT 0,
  is_reliable TINYINT(1) NOT NULL DEFAULT 0,
  FOREIGN KEY (session_id) REFERENCES activity_sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_blink_session (session_id, logged_at)
);

CREATE TABLE posture_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  session_id INT NOT NULL,
  user_id INT NOT NULL,
  logged_at DATETIME NOT NULL,
  head_tilt_deg DECIMAL(6,2) DEFAULT 0,
  posture_label ENUM('aligned', 'forward_lean', 'tilted', 'untracked') NOT NULL,
  distance_category ENUM('optimal', 'too_close', 'too_far', 'uncalibrated') NOT NULL,
  FOREIGN KEY (session_id) REFERENCES activity_sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_posture_user (user_id, logged_at)
);

CREATE TABLE break_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  session_id INT NULL,
  break_type ENUM('20_20_20', 'stretch', 'hydration', 'focus_rest') NOT NULL DEFAULT '20_20_20',
  duration_seconds INT NOT NULL DEFAULT 20,
  completed TINYINT(1) NOT NULL DEFAULT 1,
  logged_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES activity_sessions(id) ON DELETE SET NULL,
  INDEX idx_breaks_user_date (user_id, logged_at)
);

CREATE TABLE personal_baselines (
  user_id INT PRIMARY KEY,
  avg_daily_minutes DECIMAL(8,2) DEFAULT 0,
  avg_session_minutes DECIMAL(8,2) DEFAULT 0,
  avg_breaks_per_hour DECIMAL(6,2) DEFAULT 0,
  avg_reliable_blink_rate DECIMAL(6,2) DEFAULT 0,
  sample_days INT DEFAULT 0,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE wellness_insights (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  insight_type ENUM('unusual_habit', 'recommendation', 'clutter_audit') NOT NULL,
  title VARCHAR(180) NOT NULL,
  explanation TEXT NOT NULL,
  severity ENUM('info', 'attention', 'warning') NOT NULL DEFAULT 'info',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_insights_user (user_id, created_at)
);

CREATE TABLE habit_experiments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  title VARCHAR(180) NOT NULL,
  hypothesis TEXT NOT NULL,
  habit_target VARCHAR(120) NOT NULL,
  baseline_daily_minutes DECIMAL(8,2) NOT NULL DEFAULT 0,
  baseline_breaks_per_day DECIMAL(6,2) NOT NULL DEFAULT 0,
  status ENUM('active', 'completed', 'paused') NOT NULL DEFAULT 'active',
  started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at DATETIME NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_experiments_user (user_id, status)
);

CREATE TABLE experiment_results (
  id INT AUTO_INCREMENT PRIMARY KEY,
  experiment_id INT NOT NULL,
  user_id INT NOT NULL,
  log_date DATE NOT NULL,
  phase ENUM('baseline', 'intervention') NOT NULL,
  screen_minutes INT NOT NULL DEFAULT 0,
  breaks_taken INT NOT NULL DEFAULT 0,
  comfort_rating TINYINT NOT NULL DEFAULT 3,
  notes VARCHAR(255) DEFAULT '',
  FOREIGN KEY (experiment_id) REFERENCES habit_experiments(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_exp_results (experiment_id, log_date)
);

CREATE TABLE notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  category ENUM('break', 'habit', 'posture', 'system', 'challenge') NOT NULL,
  title VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_notifications_user (user_id, created_at)
);

CREATE TABLE challenges (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  title VARCHAR(140) NOT NULL,
  description TEXT NOT NULL,
  target_value INT NOT NULL,
  metric_key VARCHAR(64) NOT NULL,
  reward_points INT NOT NULL DEFAULT 50,
  badge_name VARCHAR(100) NOT NULL
);

CREATE TABLE user_challenges (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  challenge_id INT NOT NULL,
  progress_value INT NOT NULL DEFAULT 0,
  completed TINYINT(1) NOT NULL DEFAULT 0,
  completed_at DATETIME NULL,
  UNIQUE KEY uq_user_challenge (user_id, challenge_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (challenge_id) REFERENCES challenges(id) ON DELETE CASCADE
);

CREATE TABLE reward_transactions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  points INT NOT NULL,
  reason VARCHAR(180) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_rewards_user (user_id, created_at)
);

CREATE TABLE classroom_groups (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(140) NOT NULL,
  course_code VARCHAR(40) DEFAULT '',
  join_code VARCHAR(16) NOT NULL UNIQUE,
  created_by INT NOT NULL,
  min_members_for_aggregation INT NOT NULL DEFAULT 3,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE group_members (
  id INT AUTO_INCREMENT PRIMARY KEY,
  group_id INT NOT NULL,
  user_id INT NOT NULL,
  opted_in TINYINT(1) NOT NULL DEFAULT 1,
  joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_group_member (group_id, user_id),
  FOREIGN KEY (group_id) REFERENCES classroom_groups(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE aggregated_group_statistics (
  id INT AUTO_INCREMENT PRIMARY KEY,
  group_id INT NOT NULL,
  stat_date DATE NOT NULL,
  active_member_count INT NOT NULL,
  avg_screen_minutes DECIMAL(8,2) NOT NULL,
  avg_breaks_taken DECIMAL(6,2) NOT NULL,
  FOREIGN KEY (group_id) REFERENCES classroom_groups(id) ON DELETE CASCADE,
  UNIQUE KEY uq_group_stat_date (group_id, stat_date)
);
