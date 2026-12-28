import type { MouseEvent } from 'react';
import { BookOpen, Clock, Mail, MapPin, Phone, ShieldCheck } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import {
  LEGAL_PAGE_ROUTES,
  navigateToPath,
  resolveBusinessIdentity,
} from '../utils/legalRoutes';
import type { PublicBrandInfo } from '../shared/types';

interface GlobalFooterProps {
  brand: PublicBrandInfo;
  compact?: boolean;
}

export function GlobalFooter({ brand, compact = false }: GlobalFooterProps) {
  const identity = resolveBusinessIdentity(brand.businessIdentity, brand.supportContact);

  const handleNavClick = (e: MouseEvent<HTMLAnchorElement>, path: string) => {
    // Allow new-tab / modifier clicks to work naturally as real links
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigateToPath(path);
  };

  return (
    <footer
      className={`w-full border-t border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-700 dark:text-on-surface-variant transition-colors ${
        compact ? 'pt-8 pb-10 px-4' : 'pt-10 pb-12 sm:pt-12 sm:pb-14 px-4 sm:px-8 lg:px-12'
      }`}
    >
      <div
        className={
          compact
            ? 'w-full grid grid-cols-1 gap-7'
            : 'max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-10'
        }
      >
        {/* Brand & Legal Ownership Column */}
        <div className={compact ? 'space-y-4' : 'md:col-span-5 space-y-4'}>
          <div className="flex items-center gap-3">
            <BrandLogo
              name={brand.platformName}
              logoUrl={brand.logoUrl}
              logoUrlLight={brand.logoUrlLight}
              logoUrlDark={brand.logoUrlDark}
              size="md"
            />
            <div className="min-w-0">
              <p className="font-display text-lg font-bold text-slate-900 dark:text-on-surface truncate">
                {brand.platformName}
              </p>
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--brand-text)]">
                Learn. Practice. Achieve.
              </p>
            </div>
          </div>
          <p className={compact ? 'text-xs text-slate-600 dark:text-on-surface-variant leading-relaxed' : 'text-xs sm:text-sm text-slate-600 dark:text-on-surface-variant leading-relaxed'}>
            {brand.platformName} is an online learning platform providing educational courses, competitive examination preparation, practice tests and digital learning resources.
          </p>
          <div className="p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-lowest space-y-1 text-xs">
            <p className="font-semibold text-slate-900 dark:text-on-surface break-words">
              Business operated by: {identity.ownerName}
            </p>
            <p className="text-slate-600 dark:text-on-surface-variant text-[11.5px]">
              Business Type: Individual
            </p>
          </div>
        </div>

        {/* Dedicated Public Pages Navigation Column */}
        <div className={compact ? 'space-y-3' : 'md:col-span-4 space-y-3'}>
          <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-on-surface">
            Information &amp; Policies
          </h4>
          <ul className={compact ? 'space-y-2 text-xs font-medium' : 'space-y-2 text-xs sm:text-sm font-medium'}>
            {LEGAL_PAGE_ROUTES.map((route) => (
              <li key={route.slug}>
                <a
                  href={route.path}
                  onClick={(e) => handleNavClick(e, route.path)}
                  className="inline-flex items-center hover:text-[var(--brand-text)] transition-colors"
                >
                  {route.label}
                </a>
              </li>
            ))}
          </ul>
        </div>

        {/* Contact & Verification Column */}
        <div className={compact ? 'space-y-3' : 'md:col-span-3 space-y-3'}>
          <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-on-surface">
            Support &amp; Operations
          </h4>
          <div className="space-y-2 text-xs text-slate-600 dark:text-on-surface-variant">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-success shrink-0" />
              <span>Individual Online Education Business</span>
            </div>
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
              <span>Digital Course Delivery</span>
            </div>
          </div>
          <div className="space-y-1.5 pt-2 text-xs text-slate-600 dark:text-on-surface-variant">
            <a
              href={`mailto:${identity.supportEmail}`}
              className="flex items-center gap-2 hover:text-[var(--brand-text)] transition-colors break-all"
            >
              <Mail className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-outline" />
              <span>{identity.supportEmail}</span>
            </a>
            <a
              href={`tel:${identity.supportPhone.replace(/[^\d+]/g, '')}`}
              className="flex items-center gap-2 hover:text-[var(--brand-text)] transition-colors"
            >
              <Phone className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-outline" />
              <span>{identity.supportPhone}</span>
            </a>
            {identity.businessAddress && (
              <div className="flex items-start gap-2">
                <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-outline mt-0.5" />
                <span className="leading-snug">{identity.businessAddress}</span>
              </div>
            )}
            {identity.supportAvailability && (
              <div className="flex items-start gap-2">
                <Clock className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-outline mt-0.5" />
                <span className="leading-snug">{identity.supportAvailability}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Copyright Bar */}
      <div
        className={`pt-5 border-t border-slate-200/80 dark:border-outline-variant flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-outline ${
          compact
            ? 'mt-7 flex-col text-center'
            : 'max-w-7xl mx-auto mt-8 sm:mt-10 sm:pt-6 flex-col sm:flex-row text-center sm:text-left'
        }`}
      >
        <p>&copy; 2026 {brand.platformName}. All rights reserved.</p>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <a
            href="/about"
            onClick={(e) => handleNavClick(e, '/about')}
            className="hover:text-[var(--brand-text)] hover:underline"
          >
            About
          </a>
          <span aria-hidden="true">&middot;</span>
          <a
            href="/privacy"
            onClick={(e) => handleNavClick(e, '/privacy')}
            className="hover:text-[var(--brand-text)] hover:underline"
          >
            Privacy
          </a>
          <span aria-hidden="true">&middot;</span>
          <a
            href="/terms"
            onClick={(e) => handleNavClick(e, '/terms')}
            className="hover:text-[var(--brand-text)] hover:underline"
          >
            Terms
          </a>
          <span aria-hidden="true">&middot;</span>
          <a
            href="/refund-policy"
            onClick={(e) => handleNavClick(e, '/refund-policy')}
            className="hover:text-[var(--brand-text)] hover:underline"
          >
            No Refund Policy
          </a>
          <span aria-hidden="true">&middot;</span>
          <a
            href="/contact"
            onClick={(e) => handleNavClick(e, '/contact')}
            className="hover:text-[var(--brand-text)] hover:underline"
          >
            Support
          </a>
        </div>
      </div>
    </footer>
  );
}
