import { useState, useEffect } from 'react';
import { ArrowLeft, BookOpen, Building2, CheckCircle2, FileText, Mail, MapPin, Phone, ShieldCheck, User } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { publicApi } from '../lib/api';
import type { PublicBrandInfo } from '../shared/types';

interface LegalPageViewProps {
  brand: PublicBrandInfo;
  page: 'about' | 'contact' | 'terms' | 'privacy' | 'refund' | 'shipping';
  onBack: () => void;
}

export function LegalPageView({ brand, page, onBack }: LegalPageViewProps) {
  const [identity, setIdentity] = useState({
    ownerName: 'Arman Kumar Mohanty',
    supportEmail: 'support@adyansh.academy',
    supportPhone: '+91 98765 43210',
    businessAddress: 'Bhubaneswar, Odisha, India — 751024',
    supportAvailability: 'Monday to Saturday, 9:00 AM – 7:00 PM IST',
  });

  useEffect(() => {
    publicApi
      .get<{
        businessIdentity?: {
          ownerName?: string;
          supportEmail?: string;
          supportPhone?: string;
          businessAddress?: string;
          supportAvailability?: string;
        };
      }>('/api/public/platform-info')
      .then((res) => {
        if (res.businessIdentity) {
          setIdentity((prev) => ({ ...prev, ...res.businessIdentity }));
        }
      })
      .catch(() => {});
  }, []);

  const titles: Record<typeof page, string> = {
    about: 'About Us',
    contact: 'Contact Us & Support',
    terms: 'Terms & Conditions',
    privacy: 'Privacy Policy',
    refund: 'Refund & Cancellation Policy',
    shipping: 'Shipping & Course Delivery Policy',
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex flex-col">
      {/* Top Header */}
      <header className="h-16 px-4 sm:px-8 bg-white/95 dark:bg-surface-low/95 backdrop-blur border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo name={brand.platformName} logoUrl={brand.logoUrl} size="sm" />
            <span className="font-display font-bold text-base truncate">{brand.platformName}</span>
          </div>
        </div>
        <span className="font-mono text-xs uppercase tracking-wider text-slate-400 dark:text-outline hidden sm:inline">
          Official Compliance Page
        </span>
      </header>

      {/* Standalone Page Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto p-4 sm:p-8 lg:p-12 space-y-8 animate-surface-enter">
        <div className="space-y-3 pb-6 border-b border-slate-200 dark:border-outline-variant">
          <span className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--brand-text)]">
            {brand.platformName} &middot; Legal Disclosures
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
            {titles[page]}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-on-surface-variant">
            Verified Individual Proprietorship Business Identity &amp; Operating Policies.
          </p>
        </div>

        {page === 'about' && (
          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <div className="p-6 rounded-[20px] border border-[var(--brand-border)] bg-[var(--brand-soft)] space-y-2">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface">
                Learn. Practice. Achieve.
              </h3>
              <p className="text-xs sm:text-sm">
                <strong>{brand.platformName}</strong> is an independent online learning platform providing educational courses, competitive examination preparation, structured chapter practice tests, and digital learning resources.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-on-surface text-sm">
                  <User className="w-4 h-4 text-[var(--brand-text)]" />
                  <span>Legal Ownership</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-on-surface-variant">
                  Business operated by: <strong>{identity.ownerName}</strong> (Individual Proprietorship). Not represented as a Private Limited Company or LLP.
                </p>
              </div>

              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-on-surface text-sm">
                  <BookOpen className="w-4 h-4 text-[var(--brand-text)]" />
                  <span>Services Offered</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-on-surface-variant">
                  Online competitive exam courses, timed MCQ practice tests, automated study group management, and downloadable student scorecards.
                </p>
              </div>
            </div>
          </div>
        )}

        {page === 'contact' && (
          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p>
              We are committed to resolving your queries promptly. Reach out to our customer support and grievance officer through any of the official channels below.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase">Legal Owner</p>
                  <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface mt-0.5">{identity.ownerName}</p>
                </div>
              </div>

              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase">Support Email</p>
                  <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface mt-0.5">{identity.supportEmail}</p>
                </div>
              </div>

              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                  <Phone className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase">Phone Number</p>
                  <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface mt-0.5">{identity.supportPhone}</p>
                </div>
              </div>

              <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                  <MapPin className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase">Business Address</p>
                  <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface mt-0.5">{identity.businessAddress}</p>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-[14px] border border-emerald-200 dark:border-success/30 bg-emerald-50 dark:bg-success/10 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-success" />
              <span>Customer support availability: {identity.supportAvailability}</span>
            </div>
          </div>
        )}

        {page === 'terms' && (
          <div className="space-y-4 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p className="text-xs text-slate-400">Last updated: January 2026</p>
            <p>Welcome to <strong>{brand.platformName}</strong>. By accessing our website, Telegram Mini App, or purchasing our educational courses, you agree to these Terms and Conditions.</p>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface pt-2">1. Individual Proprietorship &amp; Ownership</h3>
            <p>{brand.platformName} is an independent online education platform operated solely as an individual proprietorship by <strong>{identity.ownerName}</strong>.</p>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface pt-2">2. Course Validity &amp; Access Conditions</h3>
            <p>All course enrollments grant personal, non-transferable access for the specified validity period. Account sharing or redistribution of test materials is strictly prohibited.</p>
          </div>
        )}

        {page === 'privacy' && (
          <div className="space-y-4 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p className="text-xs text-slate-400">Last updated: January 2026</p>
            <p>At <strong>{brand.platformName}</strong>, operated by <strong>{identity.ownerName}</strong>, we respect your privacy and protect your personal information.</p>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface pt-2">1. Data Collection &amp; Usage</h3>
            <p>We collect student name, mobile number, and Telegram ID when signing in through our verified Telegram Mini App. UTR payment screenshots are processed solely for manual UPI order reconciliation.</p>
          </div>
        )}

        {page === 'refund' && (
          <div className="space-y-4 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p className="text-xs text-slate-400">Last updated: January 2026</p>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface pt-2">1. Digital Goods &amp; Refund Eligibility</h3>
            <p>Because {brand.platformName} provides digital educational content and practice test series, refund requests are accepted within 3 days of purchase only if technical issues prevent course access or in case of duplicate billing.</p>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface pt-2">2. Failed Payment Handling</h3>
            <p>If funds are debited but your order remains pending, email <a href={`mailto:${identity.supportEmail}`} className="text-[var(--brand-text)] underline font-semibold">{identity.supportEmail}</a> with your UTR/RRN reference for instant verification or reversal.</p>
          </div>
        )}

        {page === 'shipping' && (
          <div className="space-y-4 text-sm sm:text-base text-slate-700 dark:text-on-surface-variant leading-relaxed">
            <p className="text-xs text-slate-400">Last updated: January 2026</p>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface pt-2">1. Digital Delivery Only</h3>
            <p>As {brand.platformName} provides 100% digital online education, video lectures, chapter MCQ test series, and PDF scorecards, no physical shipping of goods is applicable.</p>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface pt-2">2. Instant Provisioning</h3>
            <p>Course access and Telegram study group invite links are provisioned instantly inside your student dashboard upon successful payment verification.</p>
          </div>
        )}

        <div className="pt-8 border-t border-slate-200 dark:border-outline-variant flex items-center justify-between">
          <button
            type="button"
            onClick={onBack}
            className="h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold transition-colors cursor-pointer"
          >
            Back to Home
          </button>
          <span className="text-xs text-slate-400 font-mono">
            Operated by {identity.ownerName} (Individual)
          </span>
        </div>
      </main>
    </div>
  );
}
