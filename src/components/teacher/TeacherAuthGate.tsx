import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { publicApi, setTeacherToken, teacherApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { BrandLogo } from '../BrandLogo';
import { navigateToPath } from '../../utils/legalRoutes';
import type { PublicBrandInfo, TeacherPublicInfo } from '../../shared/types';

interface TeacherAuthGateProps {
  brand: PublicBrandInfo;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  teacher: TeacherPublicInfo | null;
  mustChangePassword: boolean;
  onAuthenticated: (teacher: TeacherPublicInfo, mustChangePassword: boolean) => void;
  onPasswordChanged: (teacher: TeacherPublicInfo) => void;
  onLogout: () => void;
}

export function TeacherAuthGate({
  brand,
  theme,
  onToggleTheme,
  teacher,
  mustChangePassword,
  onAuthenticated,
  onPasswordChanged,
  onLogout,
}: TeacherAuthGateProps) {
  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Mandatory first-login password reset state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await publicApi.post<{
        token: string;
        mustChangePassword: boolean;
        teacher: TeacherPublicInfo;
      }>('/api/auth/teacher/login', { email: email.trim(), password });
      setTeacherToken(res.token);
      if (res.mustChangePassword) {
        setCurrentPassword(password);
        toast.info('Please set a new personal password to activate your account.');
      } else {
        toast.success(`Welcome back, ${res.teacher.fullName}.`);
      }
      onAuthenticated(res.teacher, res.mustChangePassword);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error('New password must be at least 8 characters.');
      return;
    }
    if (!/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      toast.error('Include uppercase, lowercase, and at least one number.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await teacherApi.post<{
        ok: boolean;
        token: string;
        teacher: TeacherPublicInfo;
      }>('/api/auth/teacher/change-password', {
        currentPassword,
        newPassword,
      });
      setTeacherToken(res.token);
      toast.success('Password updated! Opening your Teacher Dashboard.');
      onPasswordChanged(res.teacher);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex flex-col">
      <header className="h-16 px-5 sm:px-8 border-b border-slate-200 dark:border-outline-variant bg-white/90 dark:bg-surface-low/90 backdrop-blur-md flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <BrandLogo
            name={brand.platformName}
            logoUrl={brand.logoUrl}
            logoUrlLight={brand.logoUrlLight}
            logoUrlDark={brand.logoUrlDark}
            size="sm"
          />
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="font-display text-base font-bold truncate">{brand.platformName}</span>
            <span className="hidden sm:inline text-[11px] font-medium uppercase tracking-[0.08em] text-slate-400 dark:text-outline">
              / Faculty Portal
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigateToPath('/admin/dashboard')}
            className="text-xs font-semibold text-slate-500 dark:text-outline hover:text-[var(--brand-text)] px-2.5 h-9 cursor-pointer"
          >
            Admin Login
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
            className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
          >
            {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md rounded-[22px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-6 sm:p-8 shadow-xl space-y-6 animate-surface-enter">
          {teacher && mustChangePassword ? (
            <>
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-[13px] bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                  <KeyRound className="w-5 h-5" />
                </div>
                <p className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--brand-text)] pt-1">
                  First-Login Security Step
                </p>
                <h1 className="font-display text-2xl font-bold tracking-tight">
                  Set Your New Password
                </h1>
                <p className="text-xs text-slate-600 dark:text-on-surface-variant leading-relaxed">
                  Signed in as <strong>{teacher.email}</strong>. You must replace your temporary password before accessing the Teacher Dashboard.
                </p>
              </div>

              <form onSubmit={handleResetPassword} className="space-y-4">
                <div>
                  <label htmlFor="t-cur-pw" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Temporary / Current Password
                  </label>
                  <input
                    id="t-cur-pw"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter temporary password"
                    className="w-full h-11 px-3.5 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="t-new-pw" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    New Password
                  </label>
                  <input
                    id="t-new-pw"
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 8 chars, A-Z, a-z, 0-9"
                    className="w-full h-11 px-3.5 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="t-conf-pw" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Confirm New Password
                  </label>
                  <input
                    id="t-conf-pw"
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full h-11 px-3.5 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{submitting ? 'Updating...' : 'Save Password & Continue'}</span>
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full h-9 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-on-surface cursor-pointer"
                >
                  Sign out
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-[13px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center">
                  <GraduationCap className="w-6 h-6" />
                </div>
                <p className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--brand-text)] pt-1">
                  Teacher Portal
                </p>
                <h1 className="font-display text-2xl font-bold tracking-tight">
                  Faculty Sign In
                </h1>
                <p className="text-xs text-slate-600 dark:text-on-surface-variant">
                  Sign in with the faculty email and password issued by your administrator.
                </p>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label htmlFor="teacher-email" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Faculty Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="teacher-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="faculty@adyansh.academy"
                      className="w-full h-11 pl-10 pr-3.5 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="teacher-password" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="teacher-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full h-11 pl-10 pr-11 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="w-8 h-8 rounded-[8px] text-slate-400 hover:text-slate-700 dark:hover:text-on-surface absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{submitting ? 'Signing in...' : 'Sign In to Teacher Dashboard'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
