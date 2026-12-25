import type { BusinessIdentity } from '../shared/types';

export type LegalPageSlug = 'about' | 'contact' | 'terms' | 'privacy' | 'refund' | 'shipping';

export const DEFAULT_BUSINESS_IDENTITY: BusinessIdentity = {
  ownerName: 'Arman Kumar Mohanty',
  supportEmail: 'support@adyansh.academy',
  supportPhone: '+91 98765 43210',
  businessAddress: 'Bhubaneswar, Odisha, India — 751024',
  supportAvailability: 'Monday to Saturday, 9:00 AM – 7:00 PM IST',
};

export interface LegalPageRouteMeta {
  slug: LegalPageSlug;
  path: string;
  label: string;
  shortLabel: string;
  title: string;
}

export const LEGAL_PAGE_ROUTES: LegalPageRouteMeta[] = [
  {
    slug: 'about',
    path: '/about',
    label: 'About Us',
    shortLabel: 'About Us',
    title: 'About Us',
  },
  {
    slug: 'contact',
    path: '/contact',
    label: 'Contact Us',
    shortLabel: 'Contact Us',
    title: 'Contact Us',
  },
  {
    slug: 'terms',
    path: '/terms',
    label: 'Terms & Conditions',
    shortLabel: 'Terms',
    title: 'Terms & Conditions',
  },
  {
    slug: 'privacy',
    path: '/privacy',
    label: 'Privacy Policy',
    shortLabel: 'Privacy',
    title: 'Privacy Policy',
  },
  {
    slug: 'refund',
    path: '/refund-policy',
    label: 'No Refund & Cancellation Policy',
    shortLabel: 'No Refund Policy',
    title: 'No Refund & Cancellation Policy',
  },
  {
    slug: 'shipping',
    path: '/shipping-policy',
    label: 'Shipping & Delivery Policy',
    shortLabel: 'Delivery Policy',
    title: 'Shipping & Delivery Policy',
  },
];

const PATH_TO_LEGAL_PAGE: Record<string, LegalPageSlug> = {
  '/about': 'about',
  '/about-us': 'about',
  '/contact': 'contact',
  '/contact-us': 'contact',
  '/terms': 'terms',
  '/terms-and-conditions': 'terms',
  '/terms-of-service': 'terms',
  '/privacy': 'privacy',
  '/privacy-policy': 'privacy',
  '/refund': 'refund',
  '/refund-policy': 'refund',
  '/no-refund-policy': 'refund',
  '/refund-and-cancellation': 'refund',
  '/shipping': 'shipping',
  '/shipping-policy': 'shipping',
  '/delivery': 'shipping',
  '/delivery-policy': 'shipping',
};

export function parseLegalPageFromPath(pathname: string): LegalPageSlug | null {
  const normalized = pathname.trim().toLowerCase().replace(/\/+$/, '') || '/';
  return PATH_TO_LEGAL_PAGE[normalized] ?? null;
}

export function getLegalPageMeta(slug: LegalPageSlug): LegalPageRouteMeta {
  return LEGAL_PAGE_ROUTES.find((item) => item.slug === slug) || LEGAL_PAGE_ROUTES[0];
}

export function getLegalPagePath(slug: LegalPageSlug): string {
  return getLegalPageMeta(slug).path;
}

export function resolveBusinessIdentity(
  incoming?: Partial<BusinessIdentity> | null,
  fallbackSupportContact?: string,
): BusinessIdentity {
  const rawEmail = incoming?.supportEmail?.trim() || '';
  const fallbackEmail =
    fallbackSupportContact && fallbackSupportContact.includes('@')
      ? fallbackSupportContact.trim()
      : '';
  return {
    ownerName: incoming?.ownerName?.trim() || DEFAULT_BUSINESS_IDENTITY.ownerName,
    supportEmail: rawEmail || fallbackEmail || DEFAULT_BUSINESS_IDENTITY.supportEmail,
    supportPhone: incoming?.supportPhone?.trim() || DEFAULT_BUSINESS_IDENTITY.supportPhone,
    businessAddress: incoming?.businessAddress?.trim() || DEFAULT_BUSINESS_IDENTITY.businessAddress,
    supportAvailability:
      incoming?.supportAvailability?.trim() || DEFAULT_BUSINESS_IDENTITY.supportAvailability,
  };
}

export const APP_NAVIGATE_EVENT = 'app:navigate';

export function navigateToPath(targetPath: string, state?: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  try {
    const nextUrl = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
    if (window.location.pathname !== nextUrl) {
      window.history.pushState(state ?? {}, '', nextUrl);
    }
    window.dispatchEvent(new CustomEvent(APP_NAVIGATE_EVENT, { detail: { path: nextUrl } }));
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  } catch {
    window.location.href = targetPath;
  }
}
