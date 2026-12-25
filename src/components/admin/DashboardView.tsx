import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Calendar,
  Clock,
  IndianRupee,
  Radio,
  Users,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { adminApi } from '../../lib/api';
import { getPaymentStatusMeta, isPendingPaymentStatus, isVerifiedPaymentStatus } from '../../utils/upiReconciliation';
import { AppPreloader } from '../AppPreloader';
import { CustomSelect } from '../CustomSelect';
import type { AdminSection } from './AdminLayout';
import type { DashboardTimeBucket } from '../../utils/dashboardAnalytics';

interface DashboardPayload {
  stats: Record<string, number>;
  charts: DashboardTimeBucket[];
  recentPurchases: Array<{
    id: string;
    orderCode: string;
    studentName: string;
    courseName: string;
    expectedAmount: number;
    status: string;
    createdAt: string;
  }>;
  upcomingExaminations: Array<{
    id: string;
    title: string;
    status: string;
    courseId?: string;
    scheduledStartAt: string;
    durationMinutes: number;
    timePerQuestionSeconds?: number;
    courseName?: string;
    questionCount?: number;
  }>;
}

interface DashboardViewProps {
  onNavigate: (section: AdminSection) => void;
  onOpenLiveQuizzes?: (opts?: { courseId?: string; examId?: string; scheduleNew?: boolean }) => void;
  refreshSignal: number;
}

const RANGE_OPTIONS = [
  { value: 7, label: 'Last 7 days' },
  { value: 30, label: 'Last 30 days' },
  { value: 90, label: 'Last 90 days' },
] as const;

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
  payload?: Record<string, unknown>;
}

function DashboardTooltip({
  active,
  payload,
  label,
  valueSuffix = '',
  valuePrefix = '',
  subtitleKey,
}: {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
  valueSuffix?: string;
  valuePrefix?: string;
  subtitleKey?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const firstPayload = payload[0]?.payload;
  const title =
    (firstPayload && typeof firstPayload.courseName === 'string' && firstPayload.courseName) || label || '';
  const extraCount =
    subtitleKey && firstPayload && typeof firstPayload[subtitleKey] === 'number'
      ? Number(firstPayload[subtitleKey])
      : null;

  return (
    <div className="rounded-[12px] border border-slate-200 dark:border-[#283642] bg-white dark:bg-[#12212C] px-3 py-2.5 shadow-lg text-xs text-slate-800 dark:text-[#D5E4F4] min-w-[160px]">
      <p className="font-semibold text-slate-900 dark:text-white truncate max-w-[220px]">{title}</p>
      {extraCount !== null && (
        <p className="text-[11px] text-slate-500 dark:text-[#8393A0] mt-0.5 tabular-nums">
          {subtitleKey === 'examsCount' ? `${extraCount} item(s) linked` : ''}
        </p>
      )}
      <div className="mt-1.5 space-y-1">
        {payload.map((entry, idx) => {
          const isScore = String(entry.name || '').includes('%');
          const prefix = isScore ? '' : valuePrefix;
          const suffix = isScore ? '%' : valueSuffix;
          return (
            <div key={idx} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-[#B9C8D7]">
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: entry.color || '#F5A623' }}
                />
                <span>{entry.name}</span>
              </span>
              <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {prefix}
                {typeof entry.value === 'number' ? entry.value.toLocaleString('en-IN') : entry.value}
                {suffix}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DashboardView({ onNavigate, onOpenLiveQuizzes, refreshSignal }: DashboardViewProps) {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const isInitial = data === null;
    if (isInitial) {
      setLoading(true);
      setError('');
    }
    adminApi
      .get<DashboardPayload>(`/api/admin/dashboard?days=${days}`)
      .then((res) => {
        if (!alive) return;
        setData(res);
        setError('');
      })
      .catch((err) => {
        if (!alive) return;
        if (isInitial) {
          setError(err instanceof Error ? err.message : 'Could not load dashboard metrics.');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [days, refreshSignal]);

  if (loading && !data) {
    return <AppPreloader variant="admin_dashboard" fullScreen={false} message="Loading Adyansh dashboard..." />;
  }

  if (error || !data) {
    return (
      <div className="p-6 rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 text-sm text-red-700 dark:text-red-400">
        {error || 'Dashboard data unavailable.'}
      </div>
    );
  }

  const s = data.stats;
  const activeRangeLabel = RANGE_OPTIONS.find((r) => r.value === days)?.label || `Last ${days} days`;

  const kpis: Array<{
    label: string;
    value: string;
    sub: string;
    onClick: () => void;
    icon: typeof Users;
  }> = [
    {
      label: 'Registered Students',
      value: String(s.totalStudents ?? 0),
      sub: `${s.activeStudents ?? 0} active · ${s.blockedStudents ?? 0} blocked`,
      onClick: () => onNavigate('students'),
      icon: Users,
    },
    {
      label: 'Revenue Collected',
      value: `₹${(s.totalRevenue ?? 0).toLocaleString('en-IN')}`,
      sub: `${s.verifiedPayments ?? 0} verified · ${s.pendingPayments ?? 0} pending`,
      onClick: () => onNavigate('payments'),
      icon: IndianRupee,
    },
    {
      label: 'Courses',
      value: String(s.totalCourses ?? 0),
      sub: `${s.paidCourses ?? 0} paid · ${s.freeCourses ?? 0} free`,
      onClick: () => onNavigate('courses'),
      icon: BookOpen,
    },
    {
      label: 'Live Examinations',
      value: String(s.liveExams ?? 0),
      sub: `${s.upcomingExams ?? 0} upcoming · ${s.completedExams ?? 0} completed`,
      onClick: () => (onOpenLiveQuizzes ? onOpenLiveQuizzes() : onNavigate('communities')),
      icon: Radio,
    },
  ];

  const totalPeriodRevenue = data.charts.reduce((sum, item) => sum + item.revenue, 0);
  const totalPeriodOrders = data.charts.reduce((sum, item) => sum + item.purchases, 0);
  const totalPeriodRegs = data.charts.reduce((sum, item) => sum + item.registrations, 0);
  const totalPeriodAttempts = data.charts.reduce((sum, item) => sum + item.attempts, 0);

  const recentPurchases = (data.recentPurchases || []).slice(0, 5);

  return (
    <div className="space-y-6">
      {/* Top Bar: Left "Welcome to Adyansh" + Right Custom 3-Range Dropdown */}
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl sm:text-[26px] font-bold tracking-tight text-slate-900 dark:text-on-surface truncate">
          Welcome to Adyansh
        </h2>

        <CustomSelect
          value={String(days)}
          onChange={(val) => setDays(Number(val))}
          options={RANGE_OPTIONS.map((opt) => ({
            value: String(opt.value),
            label: opt.label,
          }))}
          icon={<Calendar className="w-3.5 h-3.5 text-[var(--brand-text)]" />}
          align="right"
          ariaLabel="Select analytics time range"
          className="w-[156px] shrink-0"
          buttonClassName="rounded-[12px] h-10 text-xs font-semibold border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container"
        />
      </div>

      {/* 4 Core KPI Cards — Strictly 2 cards per row (2 rows of 2) */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <button
              key={kpi.label}
              type="button"
              onClick={kpi.onClick}
              className="group text-left p-3.5 sm:p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:bg-slate-50/90 dark:hover:bg-surface-high hover:border-[var(--brand-border)] transition-colors duration-[120ms] cursor-pointer min-w-0"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-on-surface-variant truncate">
                  {kpi.label}
                </p>
                <span className="inline-flex items-center gap-0.5 sm:gap-1 text-slate-400 dark:text-outline group-hover:text-[var(--brand-text)] transition-colors shrink-0">
                  <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <ArrowUpRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </span>
              </div>
              <p className="mt-2 sm:mt-2.5 font-mono text-lg sm:text-[28px] font-semibold text-slate-900 dark:text-on-surface tabular-nums leading-tight truncate">
                {kpi.value}
              </p>
              <p className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-outline truncate">
                {kpi.sub}
              </p>
            </button>
          );
        })}
      </div>

      {/* Section 1: Graphs (2x2 Analytics Grid) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Graph 1: Revenue & Course Purchases */}
        <section className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                Revenue &amp; Course Purchases
              </h3>
              <p className="text-xs text-slate-500 dark:text-on-surface-variant mt-0.5 tabular-nums">
                ₹{totalPeriodRevenue.toLocaleString('en-IN')} across {totalPeriodOrders} verified order{totalPeriodOrders === 1 ? '' : 's'} ({activeRangeLabel.toLowerCase()})
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('payments')}
              className="text-xs font-semibold text-[var(--brand-text)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              View payments
            </button>
          </div>
          <div className="relative h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.charts} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(131,147,160,0.18)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#8393A0' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#8393A0' }} axisLine={false} tickLine={false} domain={[0, (max: number) => Math.max(100, Math.ceil(max * 1.15))]} />
                <Tooltip content={<DashboardTooltip valuePrefix="₹" />} />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#F5A623"
                  fill="#F5A623"
                  fillOpacity={0.16}
                  strokeWidth={2.2}
                  isAnimationActive={false}
                  name="Revenue (₹)"
                />
              </AreaChart>
            </ResponsiveContainer>
            {totalPeriodRevenue === 0 && totalPeriodOrders === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <p className="px-3 py-1.5 rounded-lg bg-white/90 dark:bg-surface-container/90 border border-slate-200 dark:border-outline-variant text-xs font-medium text-slate-500 dark:text-outline">
                  No verified revenue in {activeRangeLabel.toLowerCase()}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Graph 2: Registrations & Combined Exam Participation */}
        <section className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                Registrations &amp; Exam Participation
              </h3>
              <p className="text-xs text-slate-500 dark:text-on-surface-variant mt-0.5 tabular-nums">
                {totalPeriodRegs} registrations · {totalPeriodAttempts} CBT &amp; live attempts
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('students')}
              className="text-xs font-semibold text-[var(--brand-text)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              View students
            </button>
          </div>
          <div className="relative h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.charts} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(131,147,160,0.18)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#8393A0' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} domain={[0, (max: number) => Math.max(4, Math.ceil(max * 1.2))]} tick={{ fontSize: 11, fill: '#8393A0' }} axisLine={false} tickLine={false} />
                <Tooltip content={<DashboardTooltip />} />
                <Bar dataKey="registrations" fill="#F5A623" radius={[5, 5, 0, 0]} isAnimationActive={false} name="Registrations" />
                <Bar dataKey="attempts" fill="#60A5FA" radius={[5, 5, 0, 0]} isAnimationActive={false} name="Exam Attempts" />
              </BarChart>
            </ResponsiveContainer>
            {totalPeriodRegs === 0 && totalPeriodAttempts === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <p className="px-3 py-1.5 rounded-lg bg-white/90 dark:bg-surface-container/90 border border-slate-200 dark:border-outline-variant text-xs font-medium text-slate-500 dark:text-outline">
                  No registrations or attempts in {activeRangeLabel.toLowerCase()}
                </p>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Section 2: Active & Upcoming Examinations */}
      <section className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
              Active &amp; Upcoming Examinations
            </h3>
            <p className="text-xs text-slate-500 dark:text-on-surface-variant mt-0.5">
              Scheduled and live group tests ordered by start time
            </p>
          </div>
          <button
            type="button"
            onClick={() => (onOpenLiveQuizzes ? onOpenLiveQuizzes() : onNavigate('communities'))}
            className="text-xs font-semibold text-[var(--brand-text)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Manage all
          </button>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-outline-variant">
          {data.upcomingExaminations.length === 0 ? (
            <div className="px-5 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-sm text-slate-500 dark:text-outline">
                No active or upcoming examinations scheduled yet.
              </p>
              <button
                type="button"
                onClick={() =>
                  onOpenLiveQuizzes ? onOpenLiveQuizzes({ scheduleNew: true }) : onNavigate('communities')
                }
                className="text-xs font-semibold text-[var(--brand-text)] hover:underline self-start sm:self-auto cursor-pointer"
              >
                Schedule examination
              </button>
            </div>
          ) : (
            data.upcomingExaminations.map((ex) => {
              const isLive = ex.status === 'live';
              return (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() =>
                    onOpenLiveQuizzes
                      ? onOpenLiveQuizzes({ courseId: ex.courseId, examId: ex.id })
                      : onNavigate('communities')
                  }
                  className="w-full text-left px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-surface-high/50 transition-colors duration-[120ms] cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-on-surface truncate">
                      {ex.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-outline mt-0.5 tabular-nums font-mono truncate">
                      {ex.courseName ? `${ex.courseName} · ` : ''}
                      {new Date(ex.scheduledStartAt).toLocaleString('en-IN', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · {ex.timePerQuestionSeconds ?? 30}s/Q
                      {typeof ex.questionCount === 'number' ? ` · ${ex.questionCount} Qs` : ''}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold capitalize whitespace-nowrap shrink-0 ${
                      isLive ? 'text-emerald-700 dark:text-success' : 'text-amber-700 dark:text-primary'
                    }`}
                  >
                    {isLive ? <Radio className="w-3.5 h-3.5 shrink-0" /> : <Clock className="w-3.5 h-3.5 shrink-0" />}
                    <span>{ex.status.replace('_', ' ')}</span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Section 3: Recent Course Purchases (Last 5) */}
      <section className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
              Recent Course Purchases
            </h3>
            <p className="text-xs text-slate-500 dark:text-on-surface-variant mt-0.5">
              Latest 5 verified or Razorpay-received payments
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('payments')}
            className="text-xs font-semibold text-[var(--brand-text)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            View all
          </button>
        </div>
        <div className="overflow-x-auto">
          {recentPurchases.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500 dark:text-outline">
              No verified payments received yet.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-surface-high/60 text-xs text-slate-500 dark:text-on-surface-variant">
                <tr>
                  <th className="text-left font-semibold px-5 py-2.5">Student</th>
                  <th className="text-left font-semibold px-3 py-2.5">Course</th>
                  <th className="text-left font-semibold px-3 py-2.5">Date</th>
                  <th className="text-right font-semibold px-3 py-2.5">Amount</th>
                  <th className="text-left font-semibold px-5 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                {recentPurchases.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => onNavigate('payments')}
                    className="hover:bg-slate-50/70 dark:hover:bg-surface-high/50 transition-colors duration-[120ms] cursor-pointer"
                  >
                    <td className="px-5 py-3 font-semibold whitespace-nowrap">{p.studentName}</td>
                    <td className="px-3 py-3 text-slate-600 dark:text-on-surface-variant whitespace-nowrap">
                      {p.courseName}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-500 dark:text-outline font-mono tabular-nums whitespace-nowrap">
                      {new Date(p.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      ₹{p.expectedAmount.toLocaleString('en-IN')}
                    </td>
                    <td
                      className={`px-5 py-3 text-xs font-semibold whitespace-nowrap ${
                        isVerifiedPaymentStatus(p.status)
                          ? 'text-emerald-700 dark:text-success'
                          : isPendingPaymentStatus(p.status)
                            ? 'text-amber-700 dark:text-primary'
                            : 'text-red-700 dark:text-error'
                      }`}
                    >
                      {getPaymentStatusMeta(p.status).label}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
