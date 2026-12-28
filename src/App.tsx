/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { createRealtimeSocket, publicApi, setAdminToken, setTeacherToken } from './lib/api';
import {
  ALL_REALTIME_CHANNELS,
  bumpRealtimeChannels,
  createInitialRealtimeSignals,
  mapRealtimeEventToChannels,
  type RealtimeChannel,
  type RealtimeChannelSignals,
} from './utils/realtimeChannels';
import { toast } from './utils/toastStore';
import { resolveAdminBackAction, useHardwareBackNavigation } from './utils/backNavigation';
import { AdminAuthGate } from './components/AdminAuthGate';
import { AppPreloader } from './components/AppPreloader';
import { ToastViewport } from './components/ToastViewport';
import { ActionLoaderViewport } from './components/ActionLoaderViewport';
import { AdminLayout, type AdminHeaderOverride, type AdminSection } from './components/admin/AdminLayout';
import type { CommunitiesRouteTarget } from './components/admin/CommunitiesView';
import { TeacherAuthGate } from './components/teacher/TeacherAuthGate';
import { TeacherLayout, type TeacherHeaderOverride, type TeacherNavSection } from './components/teacher/TeacherLayout';

const DashboardView = lazy(() =>
  import('./components/admin/DashboardView').then((m) => ({ default: m.DashboardView })),
);
const StudentsView = lazy(() =>
  import('./components/admin/StudentsView').then((m) => ({ default: m.StudentsView })),
);
const CoursesView = lazy(() =>
  import('./components/admin/CoursesView').then((m) => ({ default: m.CoursesView })),
);
const PaymentsView = lazy(() =>
  import('./components/admin/PaymentsView').then((m) => ({ default: m.PaymentsView })),
);
const CouponsView = lazy(() =>
  import('./components/admin/CouponsView').then((m) => ({ default: m.CouponsView })),
);
const CommunitiesView = lazy(() =>
  import('./components/admin/CommunitiesView').then((m) => ({ default: m.CommunitiesView })),
);
const AnnouncementsView = lazy(() =>
  import('./components/admin/OperationsViews').then((m) => ({ default: m.AnnouncementsView })),
);
const NotificationsView = lazy(() =>
  import('./components/admin/OperationsViews').then((m) => ({ default: m.NotificationsView })),
);
const SettingsView = lazy(() =>
  import('./components/admin/OperationsViews').then((m) => ({ default: m.SettingsView })),
);
const StudentMiniApp = lazy(() =>
  import('./components/miniapp/StudentMiniApp').then((m) => ({ default: m.StudentMiniApp })),
);
const LegalPageView = lazy(() =>
  import('./components/LegalPageView').then((m) => ({ default: m.LegalPageView })),
);
const CategoriesView = lazy(() =>
  import('./components/admin/CategoriesView').then((m) => ({ default: m.CategoriesView })),
);
const TeachersView = lazy(() =>
  import('./components/admin/TeachersView').then((m) => ({ default: m.TeachersView })),
);
const TeacherDashboardView = lazy(() =>
  import('./components/teacher/TeacherDashboardView').then((m) => ({ default: m.TeacherDashboardView })),
);
const TeacherCoursesView = lazy(() =>
  import('./components/teacher/TeacherCoursesView').then((m) => ({ default: m.TeacherCoursesView })),
);
const TeacherAnnouncementsView = lazy(() =>
  import('./components/teacher/TeacherAnnouncementsView').then((m) => ({ default: m.TeacherAnnouncementsView })),
);
const TeacherProfileView = lazy(() =>
  import('./components/teacher/TeacherProfileView').then((m) => ({ default: m.TeacherProfileView })),
);
const LiveClassesManager = lazy(() =>
  import('./components/classroom/LiveClassesManager').then((m) => ({ default: m.LiveClassesManager })),
);
const LiveClassroomPage = lazy(() =>
  import('./components/classroom/LiveClassroomPage').then((m) => ({ default: m.LiveClassroomPage })),
);
import {
  APP_NAVIGATE_EVENT,
  DEFAULT_BUSINESS_IDENTITY,
  getLegalPageMeta,
  navigateToPath,
  parseLegalPageFromPath,
  resolveBusinessIdentity,
} from './utils/legalRoutes';
import { getAdminSectionPath, getTeacherSectionPath, parseAppRoute } from './utils/appRoutes';
import { resolveThemeLogo } from './utils/brandLogo';
import type { PublicBrandInfo, TeacherPublicInfo } from './shared/types';

type AppMode = 'admin' | 'miniapp' | 'teacher';
type ThemePreference = 'system' | 'light' | 'dark';

const DEFAULT_BRAND: PublicBrandInfo = {
  platformName: 'Adyansh Academy',
  logoUrl: '',
  logoUrlLight: '',
  logoUrlDark: '',
  brandColor: '#F5A623',
  themeMode: 'dark',
  brandTagline: 'Competitive Exam Prep Platform',
  botUsername: '',
  supportContact: DEFAULT_BUSINESS_IDENTITY.supportEmail,
  businessIdentity: DEFAULT_BUSINESS_IDENTITY,
};

function resolveSystemTheme(): 'light' | 'dark' {
  const tg = (window as unknown as { Telegram?: { WebApp?: { colorScheme?: string } } }).Telegram?.WebApp;
  if (tg?.colorScheme === 'dark') return 'dark';
  if (tg?.colorScheme === 'light') return 'light';
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = /^#[0-9a-f]{6}$/i.test(hex.trim()) ? hex.trim() : '#F5A623';
  return [
    parseInt(clean.slice(1, 3), 16),
    parseInt(clean.slice(3, 5), 16),
    parseInt(clean.slice(5, 7), 16),
  ];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function toHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${c(r).toString(16).padStart(2, '0')}${c(g).toString(16).padStart(2, '0')}${c(b).toString(16).padStart(2, '0')}`;
}

function applyBrandVariables(brand: PublicBrandInfo, isDark: boolean) {
  const [r, g, b] = parseHexRgb(brand.brandColor);
  const lum = relativeLuminance(r, g, b);
  const root = document.documentElement;
  const primaryHex = toHex(r, g, b);

  root.style.setProperty('--brand-primary', primaryHex);
  root.style.setProperty(
    '--brand-primary-hover',
    isDark && lum > 0.35
      ? toHex(r + (255 - r) * 0.24, g + (255 - g) * 0.24, b + (255 - b) * 0.24)
      : toHex(r * 0.84, g * 0.84, b * 0.84),
  );

  // Automatic high-contrast foreground on primary buttons (#291800 on warm amber-gold, #FFFFFF on dark colors)
  const onPrimary = lum > 0.36 ? (r > 180 && g > 120 ? '#291800' : '#07090C') : '#FFFFFF';
  root.style.setProperty('--brand-on-primary', onPrimary);

  const lightHex = toHex(r + (255 - r) * 0.38, g + (255 - g) * 0.38, b + (255 - b) * 0.38);
  root.style.setProperty('--brand-primary-light', lightHex);

  // Ensure accessible link/accent text on both dark slate-navy and light backgrounds
  const brandTextHex = isDark
    ? lum < 0.22
      ? lightHex
      : primaryHex === '#F5A623'
        ? '#FFC880'
        : primaryHex
    : lum > 0.35
      ? toHex(r * 0.56, g * 0.5, b * 0.4)
      : primaryHex;
  root.style.setProperty('--brand-text', brandTextHex);
  root.style.setProperty('--brand-soft', `rgba(${r}, ${g}, ${b}, ${isDark ? 0.14 : 0.11})`);
  root.style.setProperty('--brand-border', `rgba(${r}, ${g}, ${b}, ${isDark ? 0.38 : 0.32})`);

  const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.content = isDark ? '#07090C' : '#F4F7FA';
  }

  document.title = brand.brandTagline
    ? `${brand.platformName} — ${brand.brandTagline}`
    : brand.platformName;

  // Dynamic favicon
  let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!iconLink) {
    iconLink = document.createElement('link');
    iconLink.rel = 'icon';
    document.head.appendChild(iconLink);
  }
  const activeFaviconLogo = resolveThemeLogo(brand, isDark);
  if (activeFaviconLogo) {
    iconLink.href = activeFaviconLogo;
  } else {
    const initials = (brand.platformName || 'AA')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'AA';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0D1014" stroke="${primaryHex}" stroke-width="4"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-family="system-ui,sans-serif" font-size="24" font-weight="800" fill="${primaryHex}">${initials.replace(/[<>&"]/g, '')}</text></svg>`;
    iconLink.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }
}

export default function App() {
  const [brand, setBrand] = useState<PublicBrandInfo>(DEFAULT_BRAND);
  const [themePref, setThemePref] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem('app-theme-override');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // ignore
    }
    return 'dark';
  });
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(resolveSystemTheme);
  const theme: 'light' | 'dark' = themePref === 'system' ? systemTheme : themePref;

  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');
  const [searchStr, setSearchStr] = useState<string>(() => window.location.search || '');
  const parsedRoute = parseAppRoute(pathname, searchStr);
  const lastAppPathRef = useRef<string>(
    parseAppRoute(window.location.pathname || '/', window.location.search || '').kind === 'miniapp'
      ? window.location.pathname || '/miniapp'
      : '/',
  );
  const mode: AppMode =
    parsedRoute.kind === 'miniapp'
      ? 'miniapp'
      : parsedRoute.kind === 'teacher'
        ? 'teacher'
        : 'admin';
  const activeLegalPage = parsedRoute.kind === 'legal' ? parsedRoute.slug : null;

  useEffect(() => {
    if (!parseLegalPageFromPath(pathname)) {
      const nextParsed = parseAppRoute(pathname, searchStr);
      lastAppPathRef.current = nextParsed.kind === 'miniapp' ? pathname || '/miniapp' : pathname || '/';
    }
  }, [pathname, searchStr]);

  useEffect(() => {
    const syncPath = () => {
      setPathname(window.location.pathname || '/');
      setSearchStr(window.location.search || '');
    };
    window.addEventListener('popstate', syncPath);
    window.addEventListener(APP_NAVIGATE_EVENT, syncPath);
    return () => {
      window.removeEventListener('popstate', syncPath);
      window.removeEventListener(APP_NAVIGATE_EVENT, syncPath);
    };
  }, []);
  const [authStatus, setAuthStatus] = useState<{
    loaded: boolean;
    setupRequired: boolean;
    envConfigured: boolean;
    admin: { name: string; email: string; role: string; avatarUrl: string } | null;
  }>({ loaded: false, setupRequired: false, envConfigured: false, admin: null });

  const [section, setSection] = useState<AdminSection>(() => {
    const initial = parseAppRoute(window.location.pathname || '/', window.location.search || '');
    return initial.kind === 'admin' ? initial.section : 'dashboard';
  });
  useEffect(() => {
    if (parsedRoute.kind === 'admin') {
      setSection(parsedRoute.section);
    }
  }, [parsedRoute.kind, parsedRoute.kind === 'admin' ? parsedRoute.section : '']);

  const navigateAdminSection = useCallback((nextSection: AdminSection) => {
    setHeaderOverride(null);
    setActiveAdminLiveClassId(null);
    setSection(nextSection);
    navigateToPath(getAdminSectionPath(nextSection));
  }, []);

  const [adminDrawerOpen, setAdminDrawerOpen] = useState(false);
  const [communityRoute, setCommunityRoute] = useState<CommunitiesRouteTarget | null>(null);
  const [headerOverride, setHeaderOverride] = useState<AdminHeaderOverride | null>(null);
  const [activeAdminLiveClassId, setActiveAdminLiveClassId] = useState<string | null>(null);

  // Teacher Portal State
  const [teacherAuth, setTeacherAuth] = useState<{
    loaded: boolean;
    mustChangePassword: boolean;
    teacher: TeacherPublicInfo | null;
  }>({ loaded: false, mustChangePassword: false, teacher: null });
  const [teacherSection, setTeacherSection] = useState<TeacherNavSection>(() => {
    const initial = parseAppRoute(window.location.pathname || '/', window.location.search || '');
    if (initial.kind === 'teacher' && initial.section !== 'login' && initial.section !== 'reset_password') {
      return initial.section;
    }
    return 'dashboard';
  });
  const [teacherHeaderOverride, setTeacherHeaderOverride] = useState<TeacherHeaderOverride | null>(null);
  const [teacherCourseTarget, setTeacherCourseTarget] = useState('');
  const [activeTeacherLiveClassId, setActiveTeacherLiveClassId] = useState<string | null>(null);

  useEffect(() => {
    if (
      parsedRoute.kind === 'teacher' &&
      parsedRoute.section !== 'login' &&
      parsedRoute.section !== 'reset_password'
    ) {
      setTeacherSection(parsedRoute.section);
    }
  }, [parsedRoute.kind, parsedRoute.kind === 'teacher' ? parsedRoute.section : '']);

  const navigateTeacherSection = useCallback((next: TeacherNavSection) => {
    setTeacherHeaderOverride(null);
    setActiveTeacherLiveClassId(null);
    setTeacherSection(next);
    navigateToPath(getTeacherSectionPath(next));
  }, []);

  const [signals, setSignals] = useState<RealtimeChannelSignals>(() => createInitialRealtimeSignals());
  const pendingChannelsRef = useRef<Set<RealtimeChannel>>(new Set());
  const flushTimerRef = useRef<number | null>(null);
  const isAdminAuthedRef = useRef(false);

  useEffect(() => {
    isAdminAuthedRef.current = mode === 'admin' && Boolean(authStatus.admin);
  }, [mode, authStatus.admin]);

  const loadBrand = (overrideThemeWithAdminDefault = false) => {
    publicApi
      .get<PublicBrandInfo>('/api/public/platform-info')
      .then((info) => {
        const isLegacyDefaultColor = (info.brandColor || '').toLowerCase() === '#4338ca';
        const isLegacyDefaultName = (info.platformName || '').trim() === 'ExamSphere';
        const resolvedIdentity = resolveBusinessIdentity(info.businessIdentity, info.supportContact);
        const next: PublicBrandInfo = {
          platformName: isLegacyDefaultName ? 'Adyansh Academy' : info.platformName || 'Adyansh Academy',
          logoUrl: info.logoUrl || '',
          logoUrlLight: info.logoUrlLight ?? (info.logoUrl || ''),
          logoUrlDark: info.logoUrlDark ?? '',
          brandColor: !isLegacyDefaultColor && /^#[0-9a-f]{6}$/i.test(info.brandColor || '') ? info.brandColor : '#F5A623',
          themeMode: info.themeMode && info.themeMode !== 'system' ? info.themeMode : 'dark',
          brandTagline: info.brandTagline || 'Competitive Exam Prep Platform',
          botUsername: info.botUsername || '',
          supportBotUrl: info.supportBotUrl || '',
          supportContact: info.supportContact || resolvedIdentity.supportEmail,
          businessIdentity: resolvedIdentity,
        };
        setBrand(next);
        try {
          const hasUserOverride = Boolean(localStorage.getItem('app-theme-override'));
          if (overrideThemeWithAdminDefault || !hasUserOverride) {
            setThemePref(next.themeMode);
            if (overrideThemeWithAdminDefault) {
              localStorage.removeItem('app-theme-override');
            }
          }
        } catch {
          setThemePref(next.themeMode);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const handleSystem = () => setSystemTheme(resolveSystemTheme());
    mq?.addEventListener?.('change', handleSystem);

    const tg = (window as unknown as {
      Telegram?: {
        WebApp?: {
          colorScheme?: string;
          onEvent?: (name: string, cb: () => void) => void;
          offEvent?: (name: string, cb: () => void) => void;
        };
      };
    }).Telegram?.WebApp;
    tg?.onEvent?.('themeChanged', handleSystem);
    return () => {
      mq?.removeEventListener?.('change', handleSystem);
      tg?.offEvent?.('themeChanged', handleSystem);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
    applyBrandVariables(brand, theme === 'dark');
    if (activeLegalPage) {
      document.title = `${getLegalPageMeta(activeLegalPage).title} — ${brand.platformName}`;
    }
  }, [theme, brand, activeLegalPage]);

  useEffect(() => {
    loadBrand(false);

    publicApi
      .get<{
        setupRequired: boolean;
        envConfigured: boolean;
        authenticated?: boolean;
        admin?: { name: string; email: string; role: string; avatarUrl: string } | null;
      }>('/api/auth/admin/status')
      .then((res) =>
        setAuthStatus({
          loaded: true,
          setupRequired: res.setupRequired,
          envConfigured: res.envConfigured,
          admin: res.authenticated && res.admin ? res.admin : null,
        }),
      )
      .catch(() => setAuthStatus({ loaded: true, setupRequired: false, envConfigured: false, admin: null }));

    publicApi
      .get<{
        authenticated: boolean;
        mustChangePassword: boolean;
        teacher: TeacherPublicInfo | null;
      }>('/api/auth/teacher/status')
      .then((res) =>
        setTeacherAuth({
          loaded: true,
          mustChangePassword: Boolean(res.mustChangePassword),
          teacher: res.authenticated && res.teacher ? res.teacher : null,
        }),
      )
      .catch(() => setTeacherAuth({ loaded: true, mustChangePassword: false, teacher: null }));

    const enqueueChannels = (channels: RealtimeChannel[]) => {
      if (channels.length === 0) return;
      for (const ch of channels) {
        pendingChannelsRef.current.add(ch);
      }
      if (flushTimerRef.current !== null) return;
      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        const batch = Array.from(pendingChannelsRef.current);
        pendingChannelsRef.current.clear();
        if (batch.length > 0) {
          setSignals((prev) => bumpRealtimeChannels(prev, batch));
        }
      }, 120);
    };

    const disconnect = createRealtimeSocket((event, payload) => {
      const p = (payload && typeof payload === 'object' ? payload : null) as Record<string, unknown> | null;

      if (event === 'settings:updated') {
        const brandPatch = p as Partial<PublicBrandInfo> | null;
        if (brandPatch && brandPatch.platformName) {
          setBrand((prev) => {
            const nextIdentity = brandPatch.businessIdentity
              ? resolveBusinessIdentity(brandPatch.businessIdentity, brandPatch.supportContact)
              : prev.businessIdentity;
            return {
              platformName: brandPatch.platformName || prev.platformName,
              logoUrl: brandPatch.logoUrl ?? prev.logoUrl,
              logoUrlLight: brandPatch.logoUrlLight ?? prev.logoUrlLight,
              logoUrlDark: brandPatch.logoUrlDark ?? prev.logoUrlDark,
              brandColor: brandPatch.brandColor || prev.brandColor,
              themeMode: brandPatch.themeMode || prev.themeMode,
              brandTagline: brandPatch.brandTagline ?? prev.brandTagline,
              botUsername: brandPatch.botUsername ?? prev.botUsername,
              supportBotUrl: brandPatch.supportBotUrl ?? prev.supportBotUrl,
              supportContact: brandPatch.supportContact ?? nextIdentity?.supportEmail ?? prev.supportContact,
              businessIdentity: nextIdentity,
            };
          });
          if (brandPatch.themeMode) {
            setThemePref(brandPatch.themeMode);
            try {
              localStorage.removeItem('app-theme-override');
            } catch {
              // ignore
            }
          }
        } else {
          loadBrand(true);
        }
      }

      if (event === 'realtime:reconnected') {
        enqueueChannels(ALL_REALTIME_CHANNELS);
        if (p?.source !== 'visibility') {
          toast.info('Back online — synced live data.', { dedupeKey: 'realtime:reconnected' });
        }
        return;
      }

      const mapped = mapRealtimeEventToChannels(event);
      if (mapped.length > 0) {
        enqueueChannels(mapped);
      }

      // Surface high-signal incoming external events for signed-in admins
      if (isAdminAuthedRef.current && p) {
        if (event === 'student:updated' && p.isNew === true) {
          const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'A new student';
          toast.info(`${name} joined via Telegram.`, {
            title: 'New student registered',
            dedupeKey: `new-student:${String(p.studentId || name)}`,
          });
        } else if (event === 'payment:updated' && p.source === 'student') {
          const path = typeof p.path === 'string' ? p.path : '';
          if (path.includes('submit') || path.includes('proof')) {
            toast.info('A student submitted payment proof for verification.', {
              title: 'New UPI proof received',
              dedupeKey: `upi-proof:${path}`,
            });
          }
        }
      }
    });
    return () => {
      disconnect();
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingChannelsRef.current.clear();
    };
  }, []);

  const toggleTheme = () => {
    setThemePref((prev) => {
      const current = prev === 'system' ? systemTheme : prev;
      const next = current === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('app-theme-override', next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleBrandUpdated = (next: Partial<PublicBrandInfo>) => {
    setBrand((prev) => ({
      ...prev,
      ...next,
    }));
    if (next.themeMode) {
      setThemePref(next.themeMode);
      try {
        localStorage.removeItem('app-theme-override');
      } catch {
        // ignore
      }
    }
  };


  const handleConsumeCommunityRoute = useCallback(() => {
    setCommunityRoute(null);
  }, []);

  const adminBackResolution = resolveAdminBackAction({
    drawerOpen: adminDrawerOpen,
    hasHeaderBack: Boolean(headerOverride?.onBack),
    section,
  });

  useHardwareBackNavigation({
    enabled: !activeLegalPage && mode === 'admin' && Boolean(authStatus.admin) && adminBackResolution !== 'exit',
    onBack: () => {
      if (adminBackResolution === 'close_drawer') {
        setAdminDrawerOpen(false);
      } else if (adminBackResolution === 'header_back') {
        headerOverride?.onBack?.();
      } else if (adminBackResolution === 'go_dashboard') {
        navigateAdminSection('dashboard');
      }
    },
  });

  let content;
  if (activeLegalPage) {
    content = (
      <Suspense fallback={<AppPreloader brand={brand} message="Loading page..." />}>
        <LegalPageView
          brand={brand}
          page={activeLegalPage}
          theme={theme}
          onToggleTheme={toggleTheme}
          onBack={() => navigateToPath(lastAppPathRef.current || '/')}
        />
      </Suspense>
    );
  } else if (mode === 'miniapp') {
    content = (
      <Suspense fallback={<AppPreloader brand={brand} message="Loading..." />}>
        <StudentMiniApp
          brand={brand}
          theme={theme}
          onToggleTheme={toggleTheme}
          pathname={pathname}
          search={searchStr}
          refreshSignal={
            signals.courses +
            signals.payments +
            signals.exams +
            signals.settings +
            signals.live_classes
          }
        />
      </Suspense>
    );
  } else if (mode === 'teacher') {
    if (!teacherAuth.loaded) {
      content = <AppPreloader brand={brand} message="Preparing faculty workspace..." />;
    } else if (!teacherAuth.teacher || teacherAuth.mustChangePassword) {
      content = (
        <TeacherAuthGate
          brand={brand}
          theme={theme}
          onToggleTheme={toggleTheme}
          teacher={teacherAuth.teacher}
          mustChangePassword={teacherAuth.mustChangePassword}
          onAuthenticated={(teacher, mustChange) => {
            setTeacherAuth({ loaded: true, mustChangePassword: mustChange, teacher });
            navigateToPath(mustChange ? '/teacher/reset-password' : '/teacher/dashboard');
          }}
          onPasswordChanged={(teacher) => {
            setTeacherAuth({ loaded: true, mustChangePassword: false, teacher });
            navigateToPath('/teacher/dashboard');
          }}
          onLogout={() => {
            publicApi.post('/api/auth/teacher/logout', {}).catch(() => {});
            setTeacherToken(null);
            setTeacherAuth({ loaded: true, mustChangePassword: false, teacher: null });
            navigateToPath('/teacher/login');
          }}
        />
      );
    } else if (activeTeacherLiveClassId) {
      content = (
        <Suspense fallback={<AppPreloader brand={brand} message="Opening live classroom..." />}>
          <LiveClassroomPage
            classId={activeTeacherLiveClassId}
            role="teacher"
            refreshSignal={signals.live_classes}
            onBack={() => setActiveTeacherLiveClassId(null)}
          />
        </Suspense>
      );
    } else {
      content = (
        <TeacherLayout
          brand={brand}
          teacher={teacherAuth.teacher}
          active={teacherSection}
          onSelect={navigateTeacherSection}
          theme={theme}
          onToggleTheme={toggleTheme}
          headerOverride={teacherHeaderOverride}
          onSignOut={() => {
            publicApi.post('/api/auth/teacher/logout', {}).catch(() => {});
            setTeacherToken(null);
            setTeacherHeaderOverride(null);
            setTeacherAuth({ loaded: true, mustChangePassword: false, teacher: null });
            navigateToPath('/teacher/login');
          }}
        >
          <Suspense
            fallback={
              <AppPreloader
                fullScreen={false}
                variant={
                  teacherSection === 'dashboard'
                    ? 'admin_dashboard'
                    : teacherSection === 'courses'
                      ? 'admin_courses'
                      : 'admin_list'
                }
                message="Loading workspace..."
              />
            }
          >
            {teacherSection === 'dashboard' && (
              <TeacherDashboardView
                refreshSignal={signals.courses + signals.announcements}
                onNavigate={navigateTeacherSection}
                onOpenCourse={(courseId) => {
                  setTeacherCourseTarget(courseId);
                  navigateTeacherSection('courses');
                }}
              />
            )}
            {teacherSection === 'courses' && (
              <TeacherCoursesView
                initialCourseId={teacherCourseTarget}
                onConsumeInitialCourse={() => setTeacherCourseTarget('')}
                onHeaderChange={setTeacherHeaderOverride}
                refreshSignal={signals.courses + signals.announcements}
              />
            )}
            {teacherSection === 'live_classes' && (
              <LiveClassesManager
                role="teacher"
                refreshSignal={signals.live_classes + signals.courses}
                onEnterClassroom={(classId) => setActiveTeacherLiveClassId(classId)}
              />
            )}
            {teacherSection === 'announcements' && (
              <TeacherAnnouncementsView refreshSignal={signals.announcements} />
            )}
            {teacherSection === 'profile' && (
              <TeacherProfileView
                teacher={teacherAuth.teacher}
                onUpdated={(updated) =>
                  setTeacherAuth((prev) => ({ ...prev, teacher: updated }))
                }
              />
            )}
          </Suspense>
        </TeacherLayout>
      );
    }
  } else if (!authStatus.loaded) {
    content = <AppPreloader brand={brand} message="Preparing your learning workspace..." />;
  } else if (!authStatus.admin) {
    content = (
      <AdminAuthGate
        brand={brand}
        setupRequired={authStatus.setupRequired}
        envConfigured={authStatus.envConfigured}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={(admin) => setAuthStatus((prev) => ({ ...prev, setupRequired: false, admin }))}
      />
    );
  } else if (activeAdminLiveClassId) {
    content = (
      <Suspense fallback={<AppPreloader brand={brand} message="Opening live classroom..." />}>
        <LiveClassroomPage
          classId={activeAdminLiveClassId}
          role="admin"
          refreshSignal={signals.live_classes}
          onBack={() => setActiveAdminLiveClassId(null)}
        />
      </Suspense>
    );
  } else {
    content = (
      <AdminLayout
        brand={brand}
        active={section}
        onSelect={navigateAdminSection}
        admin={authStatus.admin}
        headerOverride={headerOverride}
        drawerOpen={adminDrawerOpen}
        onDrawerOpenChange={setAdminDrawerOpen}
        onSignOut={() => {
          publicApi.post('/api/auth/admin/logout', {}).catch(() => {});
          setAdminToken(null);
          setAdminDrawerOpen(false);
          setHeaderOverride(null);
          navigateAdminSection('dashboard');
          setAuthStatus((prev) => ({ ...prev, admin: null }));
        }}
      >
        <Suspense
          fallback={
            <AppPreloader
              fullScreen={false}
              variant={
                section === 'dashboard'
                  ? 'admin_dashboard'
                  : section === 'students'
                    ? 'admin_students'
                    : section === 'courses'
                      ? 'admin_courses'
                      : section === 'payments'
                        ? 'admin_payments'
                        : section === 'coupons'
                          ? 'admin_coupons'
                          : section === 'communities'
                            ? 'admin_groups'
                            : section === 'bot_settings' || section === 'settings' || section === 'profile'
                              ? 'admin_settings'
                              : 'admin_list'
              }
              message="Loading workspace..."
            />
          }
        >
          {section === 'dashboard' && (
            <DashboardView
              onNavigate={navigateAdminSection}
              refreshSignal={signals.dashboard}
            />
          )}
          {section === 'categories' && (
            <CategoriesView refreshSignal={signals.categories} onHeaderChange={setHeaderOverride} />
          )}
          {section === 'teachers' && (
            <TeachersView refreshSignal={signals.teachers} onHeaderChange={setHeaderOverride} />
          )}
          {section === 'students' && <StudentsView refreshSignal={signals.students} />}
          {section === 'courses' && (
            <CoursesView refreshSignal={signals.courses} onHeaderChange={setHeaderOverride} />
          )}
          {section === 'live_classes' && (
            <LiveClassesManager
              role="admin"
              refreshSignal={signals.live_classes + signals.courses}
              onEnterClassroom={(classId) => setActiveAdminLiveClassId(classId)}
            />
          )}
          {section === 'payments' && (
            <PaymentsView refreshSignal={signals.payments} onHeaderChange={setHeaderOverride} />
          )}
          {section === 'coupons' && (
            <CouponsView refreshSignal={signals.payments} onHeaderChange={setHeaderOverride} />
          )}
          {section === 'communities' && (
            <CommunitiesView
              refreshSignal={signals.communities}
              onHeaderChange={setHeaderOverride}
              initialRoute={communityRoute}
              onConsumeInitialRoute={handleConsumeCommunityRoute}
            />
          )}
          {section === 'announcements' && <AnnouncementsView refreshSignal={signals.announcements} />}
          {section === 'notifications' && <NotificationsView refreshSignal={signals.notifications} />}
          {(section === 'bot_settings' || section === 'settings' || section === 'profile') && (
            <SettingsView mode={section} onBrandUpdated={handleBrandUpdated} refreshSignal={signals.settings} />
          )}
        </Suspense>
      </AdminLayout>
    );
  }

  return (
    <>
      {content}
      <ActionLoaderViewport />
      <ToastViewport />
    </>
  );
}
