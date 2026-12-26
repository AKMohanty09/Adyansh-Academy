import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Bot,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { publicApi, setAdminToken } from '../lib/api';
import { toast } from '../utils/toastStore';
import { BrandLogo } from './BrandLogo';
import { GlobalFooter } from './GlobalFooter';
import type { PublicBrandInfo } from '../shared/types';

interface AdminAuthGateProps {
  brand: PublicBrandInfo;
  setupRequired: boolean;
  envConfigured: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: (admin: { name: string; email: string; role: string; avatarUrl: string }) => void;
}

export function AdminAuthGate({
  brand,
  setupRequired,
  envConfigured,
  theme,
  onToggleTheme,
  onAuthenticated,
}: AdminAuthGateProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      toast.error('Enter your administrator email.');
      return;
    }
    if (setupRequired) {
      if (name.trim().length < 2) {
        toast.error('Enter your full name.');
        return;
      }
      if (password.length < 8) {
        toast.error('Choose a password with at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        toast.error('Passwords do not match.');
        return;
      }
    }
    setSubmitting(true);
    try {
      if (setupRequired) {
        const res = await publicApi.post<{
          token: string;
          admin: { name: string; email: string; role: string; avatarUrl: string };
        }>('/api/auth/admin/setup', { name: name.trim(), email: trimmedEmail, password, rememberMe });
        setAdminToken(res.token);
        toast.success('Admin workspace created.');
        onAuthenticated(res.admin);
      } else {
        const res = await publicApi.post<{
          token: string;
          admin: { name: string; email: string; role: string; avatarUrl: string };
        }>('/api/auth/admin/login', { email: trimmedEmail, password, rememberMe });
        setAdminToken(res.token);
        toast.success('Signed in successfully.');
        onAuthenticated(res.admin);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const capabilities = [
    {
      icon: BookOpen,
      title: 'Curriculum & MCQ Engine',
      detail: 'Organize courses, chapters, timed sets, and live rankings.',
    },
    {
      icon: Bot,
      title: 'Telegram Bot Automation',
      detail: 'Auto-invites, expiry enforcement, and scheduled group posts.',
    },
    {
      icon: CreditCard,
      title: 'UPI Orders & PDF Receipts',
      detail: 'Verify transactions and deliver official receipts in one click.',
    },
  ];

  return (
    <div className="min-h-screen relative overflow-x-clip bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex flex-col">
      {/* Subtle Architectural Backdrop */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[820px] h-[420px] rounded-full bg-[var(--brand-primary)]/10 dark:bg-[var(--brand-primary)]/8 blur-[120px]" />
      </div>

      {/* Focused Minimal Header (zero student/mini-app links) */}
      <header className="relative z-10 flex items-center justify-between gap-4 px-5 sm:px-8 lg:px-12 h-16 border-b border-slate-200/80 dark:border-outline-variant bg-white/85 dark:bg-surface-low/85 backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0">
          <BrandLogo
            name={brand.platformName}
            logoUrl={brand.logoUrl}
            logoUrlLight={brand.logoUrlLight}
            logoUrlDark={brand.logoUrlDark}
            size="sm"
          />
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="font-display text-base sm:text-lg font-bold tracking-tight truncate">
              {brand.platformName}
            </span>
            <span className="hidden sm:inline text-[11px] font-medium uppercase tracking-[0.08em] text-slate-400 dark:text-outline shrink-0">
              / Console
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle color theme"
          className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high transition-colors duration-[120ms] shrink-0 cursor-pointer"
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>
      </header>

      {/* Centered Split Executive Login Canvas */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-[980px] grid grid-cols-1 lg:grid-cols-12 rounded-[24px] border border-slate-200/90 dark:border-outline-variant bg-white dark:bg-surface-container shadow-[0_24px_60px_-24px_rgba(5,21,31,0.20)] dark:shadow-[0_28px_72px_-20px_rgba(0,0,0,0.78)] overflow-hidden animate-surface-enter">
          {/* Left Showcase Stage (below form on mobile so sign-in is immediately above the fold) */}
          <div className="order-2 lg:order-1 lg:col-span-5 relative overflow-hidden bg-[#061824] text-on-surface p-7 sm:p-9 flex flex-col justify-between gap-8 border-t lg:border-t-0 lg:border-r border-white/10">
            {!heroImgFailed && (
              <img
                src="/src/assets/images/course_indian_polity_1797940112138.jpg"
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="absolute inset-0 w-full h-full object-cover opacity-15"
              />
            )}
            <svg
              aria-hidden="true"
              viewBox="0 0 400 560"
              preserveAspectRatio="xMidYMid slice"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              <defs>
                <pattern id="admin-login-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                  <path d="M 32 0 L 0 0 0 32" fill="none" stroke="rgba(175, 201, 234, 0.08)" strokeWidth="1" />
                </pattern>
                <radialGradient id="admin-login-glow" cx="85%" cy="12%" r="70%">
                  <stop offset="0%" stopColor="#F5A623" stopOpacity="0.24" />
                  <stop offset="55%" stopColor="#F5A623" stopOpacity="0.05" />
                  <stop offset="100%" stopColor="#061824" stopOpacity="0" />
                </radialGradient>
              </defs>
              <rect width="400" height="560" fill="url(#admin-login-grid)" />
              <rect width="400" height="560" fill="url(#admin-login-glow)" />
              <circle cx="340" cy="70" r="145" fill="none" stroke="rgba(245, 166, 35, 0.16)" strokeWidth="1.25" />
              <circle cx="340" cy="70" r="95" fill="none" stroke="rgba(245, 166, 35, 0.22)" strokeWidth="1.25" strokeDasharray="5 5" />
            </svg>
            <div className="absolute inset-0 bg-gradient-to-t from-[#02101A]/95 via-[#061824]/75 to-transparent pointer-events-none" />

            <div className="relative z-10 space-y-6">
              <div className="flex items-center gap-3.5">
                <div className="p-1.5 rounded-[18px] bg-white/10 border border-white/15 backdrop-blur-xs">
                  <BrandLogo
                    name={brand.platformName}
                    logoUrl={brand.logoUrl}
                    logoUrlLight={brand.logoUrlLight}
                    logoUrlDark={brand.logoUrlDark}
                    forceTheme="dark"
                    size="lg"
                  />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-[#FFC880]">
                    Control Center
                  </p>
                  <p className="font-display text-lg font-bold text-white truncate">
                    {brand.platformName}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h1 className="font-display text-2xl sm:text-[27px] font-extrabold leading-[1.18] tracking-tight text-white text-balance">
                  {brand.brandTagline || 'Competitive Exam Prep & Live Quiz Platform'}
                </h1>
                <p className="text-[13px] text-[#B9C8D7] leading-relaxed">
                  Synchronized operations hub for curriculum publishing, live quiz telemetry, and student access control.
                </p>
              </div>

              <div className="space-y-3.5 pt-2">
                {capabilities.map((cap) => {
                  const Icon = cap.icon;
                  return (
                    <div key={cap.title} className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-[10px] bg-white/[0.07] border border-white/10 text-[#FFC880] flex items-center justify-center shrink-0 mt-0.5">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white leading-snug">{cap.title}</p>
                        <p className="text-[11px] text-[#8393A0] leading-relaxed mt-0.5">{cap.detail}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="relative z-10 pt-5 border-t border-white/10 flex items-center gap-2 text-xs text-[#AFC9EA]">
              <ShieldCheck className="w-4 h-4 text-[#6EE7B7] shrink-0" />
              <span>Protected keys &amp; server-enforced session tokens</span>
            </div>
          </div>

          {/* Right Sign-In Form */}
          <div className="order-1 lg:order-2 lg:col-span-7 p-6 sm:p-10 lg:p-12 flex flex-col justify-between gap-8">
            <div className="space-y-6">
              <div className="space-y-2">
                <p className="font-display text-[11.5px] font-bold uppercase tracking-[0.08em] text-[var(--brand-text)]">
                  {setupRequired ? 'Initial Workspace Setup' : 'Administrator Portal'}
                </p>
                <h2 className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900 dark:text-on-surface">
                  {setupRequired ? 'Claim Administrator Account' : 'Sign in to Control Panel'}
                </h2>
                <p className="text-sm text-slate-600 dark:text-on-surface-variant leading-relaxed">
                  {setupRequired
                    ? 'Create your primary administrator password. Once saved, setup locks permanently.'
                    : envConfigured
                      ? 'Enter your administrator email and configured security passcode.'
                      : 'Enter your administrator email and password to manage the academy.'}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {setupRequired && (
                  <div>
                    <label htmlFor="admin-name" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="admin-name"
                        type="text"
                        required
                        autoComplete="name"
                        placeholder="Enter administrator full name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full h-12 pl-10 pr-3.5 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:bg-white dark:focus:bg-surface-low focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="admin-email" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Admin Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="admin-email"
                      type="email"
                      required
                      autoComplete="off"
                      placeholder="Enter administrator email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full h-12 pl-10 pr-3.5 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:bg-white dark:focus:bg-surface-low focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete={setupRequired ? 'new-password' : 'current-password'}
                      placeholder={setupRequired ? 'Minimum 8 characters' : 'Enter administrator password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full h-12 pl-10 pr-12 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:bg-white dark:focus:bg-surface-low focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="h-9 w-9 rounded-[10px] inline-flex items-center justify-center text-slate-400 dark:text-outline hover:text-slate-700 dark:hover:text-on-surface hover:bg-slate-200/60 dark:hover:bg-surface-high absolute right-1.5 top-1/2 -translate-y-1/2 transition-colors cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {setupRequired && (
                  <div>
                    <label htmlFor="admin-confirm-password" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="admin-confirm-password"
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        placeholder="Re-enter password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full h-12 pl-10 pr-12 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:bg-white dark:focus:bg-surface-low focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                        className="h-9 w-9 rounded-[10px] inline-flex items-center justify-center text-slate-400 dark:text-outline hover:text-slate-700 dark:hover:text-on-surface hover:bg-slate-200/60 dark:hover:bg-surface-high absolute right-1.5 top-1/2 -translate-y-1/2 transition-colors cursor-pointer"
                      >
                        {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-0.5">
                  <label
                    htmlFor="admin-remember"
                    className="inline-flex items-center gap-2.5 min-h-[40px] py-1 pr-2 cursor-pointer select-none group"
                  >
                    <input
                      id="admin-remember"
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 dark:border-outline-variant text-[var(--brand-primary)] accent-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)] cursor-pointer"
                    />
                    <span className="text-xs font-medium text-slate-700 dark:text-on-surface-variant group-hover:text-slate-900 dark:group-hover:text-on-surface transition-colors">
                      Keep me signed in on this device (30 days)
                    </span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="relative overflow-hidden w-full h-12 inline-flex items-center justify-center gap-2 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-75 text-[var(--brand-on-primary)] text-sm font-bold tracking-tight shadow-sm transition-all duration-150 cursor-pointer"
                >
                  {submitting && (
                    <span aria-hidden="true" className="shimmer absolute inset-0 opacity-45" />
                  )}
                  <Lock className="w-4 h-4 relative z-10 shrink-0" />
                  <span className="relative z-10">
                    {submitting
                      ? setupRequired
                        ? 'Creating Workspace...'
                        : 'Verifying Credentials...'
                      : setupRequired
                        ? 'Save Password & Enter Console'
                        : 'Sign In to Control Panel'}
                  </span>
                  {!submitting && <ArrowRight className="w-4 h-4 relative z-10 shrink-0" />}
                </button>
              </form>
            </div>

            <div className="pt-5 border-t border-slate-200/80 dark:border-outline-variant flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-outline">
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
                <span>Restricted to authorized academy administrators</span>
              </span>
              <a
                href="/teacher/login"
                className="font-semibold text-[var(--brand-text)] hover:underline whitespace-nowrap"
              >
                Teacher Portal Sign In →
              </a>
            </div>
          </div>
        </div>
      </main>
      <GlobalFooter brand={brand} />
    </div>
  );
}
