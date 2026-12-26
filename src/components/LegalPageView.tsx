import type { MouseEvent } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  GraduationCap,
  Layers,
  Mail,
  MapPin,
  MessageCircle,
  Moon,
  Phone,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { GlobalFooter } from './GlobalFooter';
import {
  getLegalPageMeta,
  navigateToPath,
  resolveBusinessIdentity,
  type LegalPageSlug,
} from '../utils/legalRoutes';
import type { PublicBrandInfo } from '../shared/types';

interface LegalPageViewProps {
  brand: PublicBrandInfo;
  page: LegalPageSlug;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onBack: () => void;
}

export function LegalPageView({
  brand,
  page,
  theme = 'dark',
  onToggleTheme,
  onBack,
}: LegalPageViewProps) {
  const identity = resolveBusinessIdentity(brand.businessIdentity, brand.supportContact);
  const meta = getLegalPageMeta(page);
  const cleanPhoneHref = `tel:${identity.supportPhone.replace(/[^\d+]/g, '')}`;

  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigateToPath(path);
  };

  const subtitles: Record<LegalPageSlug, string> = {
    about: 'Learn about our online learning platform, educational services, and individual ownership.',
    contact: 'Official contact channels, business address, support hours, and grievance procedure.',
    terms: 'Terms of service governing platform access, course validity, digital content, and user conduct.',
    privacy: 'How student account information and payment verification details are collected, used, and protected.',
    refund: 'Strict non-refundable digital educational services policy, order finality, and failed-payment bank reconciliation.',
    shipping: 'Delivery terms for digital courses, practice tests, live quizzes, and learning resources.',
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex flex-col">
      {/* Dedicated Top Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-surface-low/95 backdrop-blur-md border-b border-slate-200 dark:border-outline-variant">
        <div className="max-w-6xl mx-auto h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to home"
              className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <a
              href="/"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onBack();
              }}
              className="flex items-center gap-2.5 min-w-0 hover:opacity-90 transition-opacity"
            >
              <BrandLogo
                name={brand.platformName}
                logoUrl={brand.logoUrl}
                logoUrlLight={brand.logoUrlLight}
                logoUrlDark={brand.logoUrlDark}
                size="sm"
              />
              <div className="min-w-0">
                <p className="font-display font-bold text-sm sm:text-base truncate leading-tight">
                  {brand.platformName}
                </p>
                <p className="hidden sm:block font-mono text-[10px] uppercase tracking-[0.12em] text-slate-500 dark:text-outline truncate">
                  Learn. Practice. Achieve.
                </p>
              </div>
            </a>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onBack}
              className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-semibold transition-colors cursor-pointer"
            >
              Back to Home
            </button>
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label="Toggle color theme"
                className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high transition-colors cursor-pointer shrink-0"
              >
                {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Dedicated Page Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8 animate-surface-enter">
        <div className="space-y-3 pb-6 border-b border-slate-200 dark:border-outline-variant">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--brand-text)]">
            {brand.platformName} &middot; Business Type: Individual
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-on-surface">
            {meta.title}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-on-surface-variant max-w-2xl leading-relaxed">
            {subtitles[page]}
          </p>
        </div>

        {/* ABOUT US */}
        {page === 'about' && (
          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <section className="p-6 sm:p-7 rounded-[20px] border border-[var(--brand-border)] bg-[var(--brand-soft)] space-y-3">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--brand-text)]">
                Learn. Practice. Achieve.
              </p>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-on-surface">
                About {brand.platformName}
              </h2>
              <p className="text-sm sm:text-[15px] leading-relaxed">
                <strong>{brand.platformName}</strong> is an online learning platform focused on competitive examination preparation, structured digital courses, chapter-wise MCQ practice tests, live quiz sessions, and downloadable digital performance resources.
              </p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface">
                Educational Services Offered
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                  <div className="flex items-center gap-2 font-display font-bold text-slate-900 dark:text-on-surface text-sm">
                    <GraduationCap className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                    <span>Competitive Exam Preparation</span>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed">
                    Structured course modules organized by subject and chapter to help aspirants prepare systematically for competitive examinations.
                  </p>
                </div>

                <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                  <div className="flex items-center gap-2 font-display font-bold text-slate-900 dark:text-on-surface text-sm">
                    <Layers className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                    <span>Chapter-Wise MCQ Practice Tests</span>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed">
                    Timed online test series with negative marking support, detailed answer explanations, accuracy analysis, and topic breakdowns.
                  </p>
                </div>

                <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                  <div className="flex items-center gap-2 font-display font-bold text-slate-900 dark:text-on-surface text-sm">
                    <BookOpen className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                    <span>Digital Courses &amp; Live Quizzes</span>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed">
                    Interactive live quiz sessions, rank leaderboards, and dedicated Telegram study communities for enrolled learners.
                  </p>
                </div>

                <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                  <div className="flex items-center gap-2 font-display font-bold text-slate-900 dark:text-on-surface text-sm">
                    <FileText className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                    <span>Digital Scorecards &amp; Receipts</span>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed">
                    Instant PDF enrollment receipts and performance scorecards delivered digitally through the Telegram Mini App and bot.
                  </p>
                </div>
              </div>
            </section>

            <section className="p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface">
                  Business Ownership &amp; Transparency
                </h2>
              </div>
              <p className="text-xs sm:text-sm leading-relaxed">
                <strong>{brand.platformName}</strong> is operated by an individual educator and is not a Private Limited Company, Limited Liability Partnership (LLP), or registered corporate entity.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
                <div className="p-3.5 rounded-[12px] bg-slate-50 dark:bg-surface-lowest border border-slate-200 dark:border-outline-variant">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-outline">
                    Legal Owner Name
                  </p>
                  <p className="font-semibold text-slate-900 dark:text-on-surface mt-0.5 break-words">
                    {identity.ownerName}
                  </p>
                </div>
                <div className="p-3.5 rounded-[12px] bg-slate-50 dark:bg-surface-lowest border border-slate-200 dark:border-outline-variant">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-outline">
                    Business Type
                  </p>
                  <p className="font-semibold text-slate-900 dark:text-on-surface mt-0.5">
                    Individual
                  </p>
                </div>
                <div className="p-3.5 rounded-[12px] bg-slate-50 dark:bg-surface-lowest border border-slate-200 dark:border-outline-variant">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-outline">
                    Official Support Email
                  </p>
                  <a
                    href={`mailto:${identity.supportEmail}`}
                    className="font-semibold text-[var(--brand-text)] hover:underline mt-0.5 inline-block break-all"
                  >
                    {identity.supportEmail}
                  </a>
                </div>
                <div className="p-3.5 rounded-[12px] bg-slate-50 dark:bg-surface-lowest border border-slate-200 dark:border-outline-variant">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-outline">
                    Customer Support Phone
                  </p>
                  <a
                    href={cleanPhoneHref}
                    className="font-semibold text-[var(--brand-text)] hover:underline mt-0.5 inline-block"
                  >
                    {identity.supportPhone}
                  </a>
                </div>
                <div className="sm:col-span-2 p-3.5 rounded-[12px] bg-slate-50 dark:bg-surface-lowest border border-slate-200 dark:border-outline-variant">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-outline">
                    Business Address
                  </p>
                  <p className="font-semibold text-slate-900 dark:text-on-surface mt-0.5">
                    {identity.businessAddress}
                  </p>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* CONTACT US */}
        {page === 'contact' && (
          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p>
              For course inquiries, payment confirmation issues, technical support, or grievances, please reach out through any of the official channels listed below.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                  <User className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-500 dark:text-outline">
                    Legal Owner Name
                  </p>
                  <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface mt-0.5 break-words">
                    {identity.ownerName}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                    Business Type: Individual
                  </p>
                </div>
              </div>

              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-500 dark:text-outline">
                    Official Support Email
                  </p>
                  <a
                    href={`mailto:${identity.supportEmail}`}
                    className="font-display text-base font-bold text-[var(--brand-text)] hover:underline mt-0.5 block break-all"
                  >
                    {identity.supportEmail}
                  </a>
                </div>
              </div>

              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                  <Phone className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-500 dark:text-outline">
                    Customer Support Phone
                  </p>
                  <a
                    href={cleanPhoneHref}
                    className="font-display text-base font-bold text-[var(--brand-text)] hover:underline mt-0.5 block"
                  >
                    {identity.supportPhone}
                  </a>
                </div>
              </div>

              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                  <MapPin className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-500 dark:text-outline">
                    Business Address
                  </p>
                  <p className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-on-surface mt-0.5 leading-snug">
                    {identity.businessAddress}
                  </p>
                </div>
              </div>
            </div>

            <div className="p-4 sm:p-5 rounded-[14px] border border-emerald-200 dark:border-success/30 bg-emerald-50 dark:bg-success/10 text-xs sm:text-sm text-emerald-900 dark:text-emerald-200 flex items-center gap-3">
              <Clock className="w-5 h-5 shrink-0 text-emerald-600 dark:text-success" />
              <span>
                <strong>Customer Support Availability:</strong> {identity.supportAvailability}
              </span>
            </div>

            {brand.supportBotUrl && (
              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                    <MessageCircle className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="font-display font-bold text-sm text-slate-900 dark:text-on-surface">
                      Telegram Support Desk
                    </p>
                    <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-0.5">
                      Enrolled students can also message our Telegram support channel for quick assistance.
                    </p>
                  </div>
                </div>
                <a
                  href={brand.supportBotUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  Open Support Bot
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            <section className="p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface">
                  Customer Grievance &amp; Complaint Procedure
                </h2>
              </div>
              <ol className="list-decimal pl-5 space-y-2 text-xs sm:text-sm leading-relaxed">
                <li>
                  Send an email to{' '}
                  <a href={`mailto:${identity.supportEmail}`} className="text-[var(--brand-text)] underline font-semibold">
                    {identity.supportEmail}
                  </a>{' '}
                  with your full name, registered Telegram username/phone, order code (if payment-related), UTR/RRN reference (if applicable), and a brief description of the issue.
                </li>
                <li>
                  We acknowledge complaints within 24–48 business hours and work toward resolution within 5–7 business days.
                </li>
                <li>
                  All grievances are handled directly by the business owner, <strong>{identity.ownerName}</strong> ({brand.platformName}, Business Type: Individual).
                </li>
              </ol>
            </section>
          </div>
        )}

        {/* TERMS & CONDITIONS */}
        {page === 'terms' && (
          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p className="text-xs font-mono text-slate-500 dark:text-outline">
              Last updated: 2026 &middot; Effective for all public visitors and enrolled learners
            </p>
            <p>
              Welcome to <strong>{brand.platformName}</strong>. By accessing this website, using the Telegram Mini App, or enrolling in any digital course or practice test series, you agree to be bound by these Terms &amp; Conditions.
            </p>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                1. Business Ownership
              </h2>
              <p>
                <strong>{brand.platformName}</strong> is operated by <strong>{identity.ownerName}</strong> as an <strong>Individual</strong> online education business providing digital courses, competitive examination preparation, MCQ practice tests, live quizzes, and educational resources. It is not a Private Limited Company, LLP, or registered corporate entity.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                2. Account &amp; Platform Access
              </h2>
              <p>
                Student learning features are accessed through the official Telegram Mini App using Telegram-verified account authentication. You are responsible for keeping your Telegram account secure and for all activity conducted under your enrolled account.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                3. Course Validity &amp; Access Conditions
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  Each course or test series includes a clearly displayed validity period (number of days from activation) shown on the course details page prior to purchase.
                </li>
                <li>
                  Enrollment grants personal, non-transferable access to the enrolled student for the duration of that validity period.
                </li>
                <li>
                  Once the validity period expires, access to the course content and associated Telegram study group automatically ends unless renewed or extended.
                </li>
                <li>
                  Free courses are subject to the same conduct and single-user access rules.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                4. Payment Confirmation &amp; Failed Payments
              </h2>
              <p>
                Course fees are displayed in Indian Rupees (INR). Course access is activated only after payment verification is completed. All courses are non-refundable digital services; please refer to our{' '}
                <a
                  href="/refund-policy"
                  onClick={(e) => handleLinkClick(e, '/refund-policy')}
                  className="text-[var(--brand-text)] underline font-semibold"
                >
                  No Refund &amp; Cancellation Policy
                </a>{' '}
                for full details and failed-transaction reconciliation guidance.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                5. Intellectual Property &amp; Acceptable Use
              </h2>
              <p>
                All course materials, MCQ question banks, explanations, PDFs, live quiz content, and platform branding belong to {brand.platformName} ({identity.ownerName}). Unauthorized sharing, screen-recording, copying, resale, or redistribution of course content or Telegram invite links is prohibited and may lead to suspension or revocation of access without any refund.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                6. Customer Grievance &amp; Complaint Procedure
              </h2>
              <p>
                For any complaint, billing dispute, or policy concern, write to{' '}
                <a href={`mailto:${identity.supportEmail}`} className="text-[var(--brand-text)] underline font-semibold">
                  {identity.supportEmail}
                </a>{' '}
                or call{' '}
                <a href={cleanPhoneHref} className="text-[var(--brand-text)] underline font-semibold">
                  {identity.supportPhone}
                </a>{' '}
                during {identity.supportAvailability}. Complaints are acknowledged within 24–48 business hours and addressed within 5–7 business days.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                7. Updates to These Terms
              </h2>
              <p>
                We may revise these Terms from time to time to reflect platform or regulatory updates. Continued use of {brand.platformName} after changes are published constitutes acceptance of the revised Terms.
              </p>
            </section>
          </div>
        )}

        {/* PRIVACY POLICY */}
        {page === 'privacy' && (
          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p className="text-xs font-mono text-slate-500 dark:text-outline">
              Last updated: 2026
            </p>
            <p>
              <strong>{brand.platformName}</strong>, operated by <strong>{identity.ownerName}</strong> (Business Type: Individual), is committed to protecting the privacy of visitors and enrolled students.
            </p>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                1. Information We Collect
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Account details via Telegram:</strong> Name, Telegram user ID, Telegram username, profile photo reference, and optional mobile number provided when enrolling or contacting support.
                </li>
                <li>
                  <strong>Learning activity:</strong> Course enrollments, validity dates, MCQ practice responses, exam scores, time taken, and leaderboard rankings.
                </li>
                <li>
                  <strong>Payment verification records:</strong> Order codes, transaction amounts, payer UPI metadata, 12-digit UTR/RRN references, and uploaded payment receipt screenshots submitted solely to verify course payments.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                2. How We Use Your Information
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>To verify payments, activate course enrollments, and generate PDF receipts.</li>
                <li>To deliver single-use Telegram study group invite links and manage course expiry.</li>
                <li>To evaluate MCQ practice tests, publish exam scorecards, and display leaderboards.</li>
                <li>To send course updates, exam notifications, and respond to support or grievance requests.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                3. Data Retention &amp; Receipt Storage
              </h2>
              <p>
                Uploaded payment receipt images are stored privately solely for order reconciliation and are automatically purged after the platform&apos;s configured retention window. We do not store bank passwords, UPI PINs, or card CVV details.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                4. Data Sharing &amp; Security
              </h2>
              <p>
                We never sell, rent, or trade your personal information to third-party advertisers. Information is protected using server-side authentication, signature verification, and controlled administrative access. Data may only be disclosed if required by applicable law or lawful authority.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                5. Privacy Queries &amp; Grievance Contact
              </h2>
              <p>
                For questions regarding your personal data, correction requests, or privacy complaints, contact <strong>{identity.ownerName}</strong> at{' '}
                <a href={`mailto:${identity.supportEmail}`} className="text-[var(--brand-text)] underline font-semibold">
                  {identity.supportEmail}
                </a>{' '}
                or{' '}
                <a href={cleanPhoneHref} className="text-[var(--brand-text)] underline font-semibold">
                  {identity.supportPhone}
                </a>{' '}
                ({identity.supportAvailability}).
              </p>
            </section>
          </div>
        )}

        {/* NO REFUND & CANCELLATION POLICY */}
        {page === 'refund' && (
          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p className="text-xs font-mono text-slate-500 dark:text-outline">
              Last updated: 2026
            </p>
            <p>
              This policy explains the strict non-refundable and non-cancellable nature of digital course purchases, order finality, and failed-payment handling on <strong>{brand.platformName}</strong> (operated by <strong>{identity.ownerName}</strong>, Business Type: Individual).
            </p>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                1. All Digital Course Sales Are Final — Strictly No Refunds
              </h2>
              <p>
                All courses, batches, MCQ test series, PDF study materials, live Telegram group quizzes, and community access offered on {brand.platformName} are <strong>100% digital educational services</strong> delivered electronically immediately upon payment verification. Once a payment is completed and enrollment is unlocked, <strong>all sales are strictly final, non-cancellable, and non-refundable</strong>.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                2. Non-Cancellable &amp; Non-Transferable Enrollment Terms
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>No Change-of-Mind or Partial Refunds:</strong> We do not issue full or partial refunds after purchase—including for change of mind, incorrect batch selection, non-usage of course content, exam schedule changes, or unused course validity days.
                </li>
                <li>
                  <strong>Review Before Purchasing:</strong> Students are advised to carefully review the course title, start date, validity period, description, and pricing on the course details page prior to completing checkout.
                </li>
                <li>
                  <strong>Account-Bound Access:</strong> Paid enrollments are tied exclusively to the verified Telegram student account used during purchase and cannot be transferred, exchanged, or split across accounts.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                3. Failed or Pending Gateway Transactions (No Course Activation)
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Course Unlocks Only Upon Capture:</strong> Course access is granted strictly after Razorpay confirms that payment has been successfully captured. Unpaid, cancelled, or failed checkout attempts do not activate any enrollment.
                </li>
                <li>
                  <strong>Debited Without Confirmation:</strong> If your bank account or UPI app was debited during a failed or interrupted gateway session and your course remains locked, do not make a repeat purchase immediately. Wait briefly and verify the order status in <strong>My Account → Purchase History</strong>.
                </li>
                <li>
                  <strong>Automatic Bank Reversal:</strong> For truly failed or uncaptured transactions, your issuing bank or payment gateway automatically reverses the debited amount within <strong>3–5 business days</strong> as per standard banking settlement cycles. If a gateway-captured payment has not unlocked your course, contact support with your Order Code and Razorpay Payment ID for immediate access activation.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                4. Technical Access Support &amp; Grievance Contact
              </h2>
              <p>
                If you face any difficulty accessing a purchased course, downloading receipts, or joining the linked Telegram study group, contact{' '}
                <a href={`mailto:${identity.supportEmail}`} className="text-[var(--brand-text)] underline font-semibold">
                  {identity.supportEmail}
                </a>{' '}
                or call{' '}
                <a href={cleanPhoneHref} className="text-[var(--brand-text)] underline font-semibold">
                  {identity.supportPhone}
                </a>{' '}
                ({identity.supportAvailability}) with your Order Code and registered Telegram username.
              </p>
            </section>
          </div>
        )}

        {/* SHIPPING & DELIVERY POLICY */}
        {page === 'shipping' && (
          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p className="text-xs font-mono text-slate-500 dark:text-outline">
              Last updated: 2026
            </p>
            <p>
              <strong>{brand.platformName}</strong> (operated by <strong>{identity.ownerName}</strong>, Business Type: Individual) delivers 100% digital educational content and online examination services.
            </p>

            <section className="p-5 rounded-[16px] border border-emerald-200 dark:border-success/30 bg-emerald-50 dark:bg-success/10 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-success shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-emerald-900 dark:text-emerald-200 leading-relaxed">
                <strong>No Physical Shipping Required:</strong> We do not sell or ship physical books, printed parcels, or courier items. There are no shipping fees or courier delivery timelines.
              </div>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                1. Digital Delivery Timeline
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Free Courses:</strong> Activated immediately upon enrolling in the Telegram Mini App.
                </li>
                <li>
                  <strong>Paid Courses:</strong> Activated promptly upon successful payment verification. Once verified, course modules, chapter MCQ test sets, and any associated single-use Telegram group invite links appear directly inside your student account.
                </li>
                <li>
                  <strong>Manual Verification Orders:</strong> Where manual UPI/bank statement reconciliation is required, verification is completed during support hours ({identity.supportAvailability}), typically within a few hours and no later than 24 business hours of receiving a valid UTR/RRN reference.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
                2. Delayed Access Support
              </h2>
              <p>
                If your payment is confirmed and you have not received course access or your Telegram group invite link, please contact{' '}
                <a href={`mailto:${identity.supportEmail}`} className="text-[var(--brand-text)] underline font-semibold">
                  {identity.supportEmail}
                </a>{' '}
                or call{' '}
                <a href={cleanPhoneHref} className="text-[var(--brand-text)] underline font-semibold">
                  {identity.supportPhone}
                </a>{' '}
                with your Order Code and UTR/RRN reference for prompt assistance.
              </p>
            </section>
          </div>
        )}
      </main>

      {/* Consistent Global Footer */}
      <GlobalFooter brand={brand} />
    </div>
  );
}
