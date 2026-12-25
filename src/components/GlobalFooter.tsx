import { useState, useEffect } from 'react';
import { BookOpen, ShieldCheck } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { LegalPageView } from './LegalPageView';
import type { PublicBrandInfo } from '../shared/types';

interface GlobalFooterProps {
  brand: PublicBrandInfo;
}

export function GlobalFooter({ brand }: GlobalFooterProps) {
  const [activeLegalPage, setActiveLegalPage] = useState<'about' | 'contact' | 'terms' | 'privacy' | 'refund' | 'shipping' | null>(null);

  if (activeLegalPage) {
    return (
      <LegalPageView
        brand={brand}
        page={activeLegalPage}
        onBack={() => setActiveLegalPage(null)}
      />
    );
  }

  return (
    <footer className="w-full border-t border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-700 dark:text-on-surface-variant pt-12 pb-16 px-4 sm:px-8 lg:px-12 transition-colors">
      <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-10">
        {/* Brand & Mission Column */}
        <div className="md:col-span-5 space-y-4">
          <div className="flex items-center gap-3">
            <BrandLogo name={brand.platformName} logoUrl={brand.logoUrl} size="md" />
            <div className="min-w-0">
              <p className="font-display text-lg font-bold text-slate-900 dark:text-on-surface truncate">
                {brand.platformName}
              </p>
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--brand-text)]">
                Learn. Practice. Achieve.
              </p>
            </div>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-on-surface-variant leading-relaxed">
            {brand.platformName} is an online learning platform providing educational courses, competitive examination preparation, practice tests and digital learning resources.
          </p>
          <div className="p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-lowest space-y-1 text-xs">
            <p className="font-semibold text-slate-900 dark:text-on-surface">
              Business operated by: Arman Kumar Mohanty
            </p>
            <p className="text-slate-500 dark:text-outline font-mono text-[11px]">
              Business Type: Individual (Sole Proprietorship)
            </p>
          </div>
        </div>

        {/* Quick Links Column */}
        <div className="md:col-span-4 space-y-3">
          <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-on-surface">
            Compliance &amp; Legal Policies
          </h4>
          <ul className="space-y-2 text-xs sm:text-sm font-medium">
            <li>
              <button
                type="button"
                onClick={() => setActiveLegalPage('about')}
                className="hover:text-[var(--brand-text)] transition-colors cursor-pointer text-left"
              >
                About Us
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => setActiveLegalPage('contact')}
                className="hover:text-[var(--brand-text)] transition-colors cursor-pointer text-left"
              >
                Contact Us
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => setActiveLegalPage('terms')}
                className="hover:text-[var(--brand-text)] transition-colors cursor-pointer text-left"
              >
                Terms &amp; Conditions
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => setActiveLegalPage('privacy')}
                className="hover:text-[var(--brand-text)] transition-colors cursor-pointer text-left"
              >
                Privacy Policy
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => setActiveLegalPage('refund')}
                className="hover:text-[var(--brand-text)] transition-colors cursor-pointer text-left"
              >
                Refund &amp; Cancellation Policy
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => setActiveLegalPage('shipping')}
                className="hover:text-[var(--brand-text)] transition-colors cursor-pointer text-left"
              >
                Shipping &amp; Course Delivery Policy
              </button>
            </li>
          </ul>
        </div>

        {/* Trust & Verification Column */}
        <div className="md:col-span-3 space-y-3">
          <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-on-surface">
            Secure Operations
          </h4>
          <div className="space-y-2.5 text-xs text-slate-600 dark:text-on-surface-variant">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-success shrink-0" />
              <span>Verified Individual Merchant</span>
            </div>
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
              <span>Instant Digital Course Delivery</span>
            </div>
          </div>
          <p className="text-[11px] text-slate-400 dark:text-outline pt-2">
            Support Email: support@adyansh.academy<br />
            Phone: +91 98765 43210
          </p>
        </div>
      </div>

      {/* Bottom Copyright Bar */}
      <div className="max-w-7xl mx-auto mt-10 pt-6 border-t border-slate-200/80 dark:border-outline-variant flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-outline">
        <p>&copy; 2026 {brand.platformName}. All rights reserved.</p>
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => setActiveLegalPage('privacy')} className="hover:underline cursor-pointer">
            Privacy
          </button>
          <span>&middot;</span>
          <button type="button" onClick={() => setActiveLegalPage('terms')} className="hover:underline cursor-pointer">
            Terms
          </button>
          <span>&middot;</span>
          <button type="button" onClick={() => setActiveLegalPage('contact')} className="hover:underline cursor-pointer">
            Support
          </button>
        </div>
      </div>
    </footer>
  );
}
