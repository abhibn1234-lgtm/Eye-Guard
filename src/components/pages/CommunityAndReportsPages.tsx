import React, { useEffect, useState } from 'react';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { jsPDF } from 'jspdf';
import { Award, BarChart3, Bot, Download, Lock, Send, ShieldCheck, Trophy, Users } from 'lucide-react';
import { announceActivity, apiFetch } from '../../lib/api';
import { chartThemeColors, ensureChartsRegistered } from '../ChartSetup';
import type { ClassroomGroupItem, DashboardSnapshot, ReportPayload } from '../../types';

ensureChartsRegistered();

interface CommunityProps {
  page: 'classroom' | 'assistant' | 'challenges' | 'reports';
  snapshot: DashboardSnapshot;
  theme: 'light' | 'dark';
}

export function CommunityAndReportsPages({ page, snapshot, theme }: CommunityProps) {
  const colors = chartThemeColors(theme);

  // Classroom state
  const [groups, setGroups] = useState<ClassroomGroupItem[]>([]);
  const [groupName, setGroupName] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [classroomError, setClassroomError] = useState('');

  // Assistant state
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant' | 'error'; text: string }>>([]);
  const [asking, setAsking] = useState(false);

  // Challenges state
  const [challengesData, setChallengesData] = useState<{
    challenges: Array<{
      id: number;
      title: string;
      description: string;
      target_value: number;
      progress_value: number;
      completed: number;
      reward_points: number;
      badge_name: string;
    }>;
    transactions: Array<{ id: number; points: number; reason: string; created_at: string }>;
  } | null>(null);

  // Reports state
  const [reportRange, setReportRange] = useState<'weekly' | 'monthly'>('weekly');
  const [report, setReport] = useState<ReportPayload | null>(null);

  async function loadClassroom() {
    const res = await apiFetch<{ groups: ClassroomGroupItem[] }>('/api/classroom');
    setGroups(res.groups);
  }

  useEffect(() => {
    if (page === 'classroom') {
      loadClassroom().catch(() => {});
    } else if (page === 'challenges') {
      apiFetch<NonNullable<typeof challengesData>>('/api/challenges')
        .then((res) => setChallengesData(res))
        .catch(() => {});
    } else if (page === 'reports') {
      apiFetch<ReportPayload>(`/api/reports?range=${reportRange}`)
        .then((res) => setReport(res))
        .catch(() => {});
    }
  }, [page, reportRange]);

  if (page === 'classroom') {
    async function handleCreateGroup(e: React.FormEvent) {
      e.preventDefault();
      setClassroomError('');
      try {
        await apiFetch('/api/classroom', {
          method: 'POST',
          body: JSON.stringify({ name: groupName, courseCode }),
        });
        setGroupName('');
        setCourseCode('');
        announceActivity('Classroom study group created.', snapshot.settings.voiceAlertsEnabled);
        await loadClassroom();
      } catch (err: unknown) {
        setClassroomError(err instanceof Error ? err.message : 'Failed to create group.');
      }
    }

    async function handleJoinGroup(e: React.FormEvent) {
      e.preventDefault();
      setClassroomError('');
      try {
        await apiFetch('/api/classroom/join', {
          method: 'POST',
          body: JSON.stringify({ joinCode }),
        });
        setJoinCode('');
        announceActivity('Joined classroom study group.', snapshot.settings.voiceAlertsEnabled);
        await loadClassroom();
      } catch (err: unknown) {
        setClassroomError(err instanceof Error ? err.message : 'Failed to join group.');
      }
    }

    async function handleToggleOptIn(groupId: number, current: boolean) {
      await apiFetch(`/api/classroom/${groupId}/opt-in`, {
        method: 'POST',
        body: JSON.stringify({ optedIn: !current }),
      });
      announceActivity(
        !current ? 'Group sharing opted in.' : 'Group sharing paused.',
        snapshot.settings.voiceAlertsEnabled
      );
      await loadClassroom();
    }

    return (
      <div className="space-y-6">
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-violet-600 dark:text-violet-400">Feature I</p>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              Anonymous Classroom Wellness Map
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Voluntary college group wellness averages. Individual student statistics are never exposed, and group charts unlock only when at least 3 members opt in.
            </p>
          </div>
          <Users className="w-7 h-7 text-violet-500 shrink-0" />
        </div>

        {classroomError && (
          <div className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {classroomError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <form
            onSubmit={handleCreateGroup}
            className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Create Classroom Group
            </h3>
            <input
              type="text"
              required
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Group name (e.g., CS 301 Study Cohort)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <input
              type="text"
              value={courseCode}
              onChange={(e) => setCourseCode(e.target.value)}
              placeholder="Course code (optional)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
            >
              Create & Generate Invite Code
            </button>
          </form>

          <form
            onSubmit={handleJoinGroup}
            className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Join Existing Cohort
            </h3>
            <input
              type="text"
              required
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              placeholder="Enter 6-character invite code"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 uppercase"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold"
            >
              Join Voluntarily
            </button>
          </form>
        </div>

        <div className="space-y-4">
          {groups.length === 0 ? (
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-sm text-slate-500">
              You have not joined any classroom groups yet. Participation is strictly optional.
            </div>
          ) : (
            groups.map((g) => (
              <div
                key={g.id}
                className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      {g.name} {g.courseCode ? `· ${g.courseCode}` : ''}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Invite Code: <span className="font-mono font-semibold">{g.joinCode}</span> · {g.optedInMembers} opted-in / {g.totalMembers} member(s)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleOptIn(g.id, g.userOptedIn)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                  >
                    {g.userOptedIn ? 'Sharing Opted-In (Click to Pause)' : 'Sharing Paused (Click to Opt In)'}
                  </button>
                </div>

                {!g.privacyMet ? (
                  <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800 flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
                    <Lock className="w-4 h-4 text-violet-500 shrink-0" />
                    <span>
                      Privacy Safeguard Active: At least {g.minMembersRequired} opted-in participants are required before aggregated trends can be displayed ({g.optedInMembers}/{g.minMembersRequired} enrolled).
                    </span>
                  </div>
                ) : (
                  g.aggregated && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                          <div className="text-slate-500">Cohort Avg Weekly Screen Time</div>
                          <div className="font-mono text-lg font-bold tabular-nums mt-0.5">
                            {g.aggregated.avgWeeklyMinutes} min
                          </div>
                        </div>
                        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                          <div className="text-slate-500">Cohort Avg Weekly Breaks</div>
                          <div className="font-mono text-lg font-bold tabular-nums mt-0.5">
                            {g.aggregated.avgWeeklyBreaks}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                          <div className="text-slate-500">Anonymous Participants</div>
                          <div className="font-mono text-lg font-bold tabular-nums mt-0.5">
                            {g.aggregated.activeParticipants}
                          </div>
                        </div>
                      </div>
                      <div className="h-48">
                        <Bar
                          data={{
                            labels: g.aggregated.dailySeries.map((d) => d.label),
                            datasets: [
                              {
                                label: 'Group Avg Minutes',
                                data: g.aggregated.dailySeries.map((d) => d.avgMinutes),
                                backgroundColor: colors.violet,
                                borderRadius: 6,
                              },
                              {
                                label: 'Group Avg Breaks',
                                data: g.aggregated.dailySeries.map((d) => d.avgBreaks),
                                backgroundColor: colors.emerald,
                                borderRadius: 6,
                              },
                            ],
                          }}
                          options={{
                            responsive: true,
                            maintainAspectRatio: false,
                            scales: {
                              x: { ticks: { color: colors.text }, grid: { color: colors.grid } },
                              y: { beginAtZero: true, ticks: { color: colors.text }, grid: { color: colors.grid } },
                            },
                            plugins: { legend: { labels: { color: colors.text } } },
                          }}
                        />
                      </div>
                    </div>
                  )
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (page === 'assistant') {
    const starterQuestions = [
      'Why did I receive more reminders today?',
      'How has my screen usage changed this week?',
      'Which day had the longest sessions?',
      'Am I taking enough recorded breaks?',
      'What habit should I experiment with next?',
    ];

    async function askQuestion(promptText: string) {
      const q = promptText.trim();
      if (!q || asking) return;
      setQuestion('');
      setMessages((m) => [...m, { role: 'user', text: q }]);
      setAsking(true);
      try {
        const res = await apiFetch<{ answer: string }>('/api/assistant/ask', {
          method: 'POST',
          body: JSON.stringify({ question: q }),
        });
        setMessages((m) => [...m, { role: 'assistant', text: res.answer }]);
        announceActivity('Habit assistant response ready.', snapshot.settings.voiceAlertsEnabled);
      } catch (err: unknown) {
        setMessages((m) => [
          ...m,
          { role: 'error', text: err instanceof Error ? err.message : 'Assistant request failed.' },
        ]);
      } finally {
        setAsking(false);
      }
    }

    return (
      <div className="space-y-6">
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-violet-600 dark:text-violet-400">Feature J</p>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              Ask My Screen Habits
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Grounded strictly in your stored sessions, breaks, baselines, and experiments. Explicitly states when data is unavailable.
            </p>
          </div>
          <Bot className="w-7 h-7 text-violet-500 shrink-0" />
        </div>

        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
          <div className="flex flex-wrap gap-2">
            {starterQuestions.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => askQuestion(q)}
                disabled={asking}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="min-h-64 max-h-96 overflow-y-auto space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
            {messages.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ask any question about your recorded screen time, blink cadence, breaks, or habit baselines.
              </p>
            ) : (
              messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-xl text-sm whitespace-pre-wrap leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-violet-600 text-white ml-auto max-w-xl'
                      : m.role === 'error'
                      ? 'bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 max-w-2xl'
                      : 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 max-w-2xl'
                  }`}
                >
                  {m.text}
                </div>
              ))
            )}
            {asking && <p className="text-xs text-slate-500">Analyzing your recorded database logs...</p>}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              askQuestion(question);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about your recorded screen habits..."
              className="flex-1 px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <button
              type="submit"
              disabled={asking || !question.trim()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Ask</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (page === 'challenges') {
    const items = challengesData?.challenges ?? [];
    const txns = challengesData?.transactions ?? [];

    return (
      <div className="space-y-6">
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Challenges & Wellness Rewards
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Earn points and achievement badges automatically from verified activity milestones.
            </p>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-500">Total Points</div>
            <div className="font-mono text-2xl font-bold tabular-nums text-violet-600 dark:text-violet-400">
              {snapshot.kpis.rewardPoints}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((ch) => {
            const pct = Math.min(100, Math.round((ch.progress_value / Math.max(1, ch.target_value)) * 100));
            return (
              <div
                key={ch.id}
                className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                      {ch.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{ch.description}</p>
                  </div>
                  <Trophy
                    className={`w-5 h-5 shrink-0 ${
                      ch.completed ? 'text-amber-500' : 'text-slate-300 dark:text-slate-700'
                    }`}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>Badge: {ch.badge_name}</span>
                    <span className="font-mono tabular-nums">
                      {ch.progress_value} / {ch.target_value} · +{ch.reward_points} pts
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${ch.completed ? 'bg-emerald-500' : 'bg-violet-600'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-violet-500" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Reward Ledger
            </h3>
          </div>
          {txns.length === 0 ? (
            <p className="text-xs text-slate-500">Complete any challenge above to earn your first badge and points.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {txns.map((t) => (
                <div key={t.id} className="py-2 flex justify-between">
                  <span className="text-slate-700 dark:text-slate-300">{t.reason}</span>
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    +{t.points} pts
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Reports Page + PDF Export
  function handleExportPdf() {
    if (!report) return;
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text('EYE GUARD AI — Digital Eye Wellness Report', 14, 20);
    doc.setFontSize(10);
    doc.text(`User: ${snapshot.user.fullName} (${snapshot.user.email})`, 14, 28);
    doc.text(`Report Period: ${report.range.toUpperCase()} · Generated ${new Date().toLocaleDateString()}`, 14, 34);

    doc.setFontSize(12);
    doc.text('Summary Metrics', 14, 46);
    doc.setFontSize(10);
    doc.text(`Total Screen Usage: ${report.summary.totalMinutes} minutes`, 14, 54);
    doc.text(`Total Recorded Sessions: ${report.summary.totalSessions}`, 14, 60);
    doc.text(`Average Session Duration: ${report.summary.avgSessionMinutes} minutes`, 14, 66);
    doc.text(`Total Breaks Logged: ${report.summary.totalBreaks}`, 14, 72);
    doc.text(
      `Reliable Blink Rate Avg: ${
        report.summary.avgReliableBlinkRate !== null ? `${report.summary.avgReliableBlinkRate} / min` : 'Not enough reliable camera samples'
      }`,
      14,
      78
    );

    doc.setFontSize(12);
    doc.text('Personalized Wellness Recommendations', 14, 92);
    doc.setFontSize(10);
    let y = 100;
    report.recommendations.forEach((rec, i) => {
      const lines = doc.splitTextToSize(`${i + 1}. ${rec.title}: ${rec.detail}`, 180);
      doc.text(lines, 14, y);
      y += lines.length * 5 + 4;
    });

    doc.setFontSize(8);
    doc.text(
      'Disclaimer: Educational wellness awareness report only. Does not diagnose or treat medical eye conditions.',
      14,
      282
    );
    doc.save(`eye-guard-${report.range}-report.pdf`);
    announceActivity(`Exported ${report.range} wellness report as PDF.`, snapshot.settings.voiceAlertsEnabled);
  }

  const postureKeys = Object.keys(report?.postureBreakdown ?? {});
  const postureVals = Object.values(report?.postureBreakdown ?? {});

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Weekly & Monthly Wellness Reports
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Aggregated screen usage, break cadence, posture trends, and PDF export.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setReportRange('weekly')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                reportRange === 'weekly' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-500'
              }`}
            >
              Weekly
            </button>
            <button
              type="button"
              onClick={() => setReportRange('monthly')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                reportRange === 'monthly' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-500'
              }`}
            >
              Monthly
            </button>
          </div>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={!report}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              { label: 'Total Screen Time', value: `${report.summary.totalMinutes} min` },
              { label: 'Sessions', value: String(report.summary.totalSessions) },
              { label: 'Avg Session', value: `${report.summary.avgSessionMinutes} min` },
              { label: 'Breaks Logged', value: String(report.summary.totalBreaks) },
              {
                label: 'Reliable Blink Avg',
                value: report.summary.avgReliableBlinkRate !== null ? `${report.summary.avgReliableBlinkRate}/m` : '—',
              },
            ].map((stat) => (
              <div key={stat.label} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <div className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</div>
                <div className="font-mono text-xl font-bold tabular-nums mt-1 text-slate-900 dark:text-white">
                  {stat.value}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
              <div className="flex items-center gap-2 mb-4">
                <BarChart3 className="w-4 h-4 text-violet-500" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Screen Usage & Break Trend ({report.range})
                </h3>
              </div>
              <div className="h-64">
                <Line
                  data={{
                    labels: report.dailySeries.map((d) => d.label),
                    datasets: [
                      {
                        label: 'Screen Minutes',
                        data: report.dailySeries.map((d) => d.minutes),
                        borderColor: colors.violet,
                        backgroundColor: colors.violetSoft,
                        fill: true,
                        tension: 0.3,
                      },
                      {
                        label: 'Breaks',
                        data: report.dailySeries.map((d) => d.breaks),
                        borderColor: colors.emerald,
                        tension: 0.3,
                      },
                    ],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                      x: { ticks: { color: colors.text }, grid: { color: colors.grid } },
                      y: { beginAtZero: true, ticks: { color: colors.text }, grid: { color: colors.grid } },
                    },
                    plugins: { legend: { labels: { color: colors.text } } },
                  }}
                />
              </div>
            </div>

            <div className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-4">
                Posture Breakdown
              </h3>
              <div className="h-64">
                <Doughnut
                  data={{
                    labels: postureKeys.length > 0 ? postureKeys.map((k) => k.replace(/_/g, ' ')) : ['No data'],
                    datasets: [
                      {
                        data: postureVals.length > 0 ? postureVals : [1],
                        backgroundColor: [colors.emerald, colors.amber, '#EF4444', '#64748B'],
                      },
                    ],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { position: 'bottom', labels: { color: colors.text } } },
                  }}
                />
              </div>
            </div>
          </div>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-start gap-3 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-violet-500 shrink-0 mt-0.5" />
            <span>
              All report figures reflect actual recorded monitoring sessions, manual logs, and break events. Blink averages omit intervals where tracking confidence was low.
            </span>
          </div>
        </>
      )}
    </div>
  );
}
