import { parseLegalPageFromPath, type LegalPageSlug } from './legalRoutes.ts';

export type AdminRouteSection =
  | 'dashboard'
  | 'categories'
  | 'teachers'
  | 'students'
  | 'courses'
  | 'live_classes'
  | 'payments'
  | 'coupons'
  | 'communities'
  | 'announcements'
  | 'notifications'
  | 'bot_settings'
  | 'settings'
  | 'profile';

export type TeacherRouteSection =
  | 'dashboard'
  | 'courses'
  | 'live_classes'
  | 'announcements'
  | 'profile'
  | 'login'
  | 'reset_password';

export type MiniAppRoute =
  | { view: 'home' }
  | { view: 'courses' }
  | { view: 'course_detail'; courseId: string }
  | { view: 'checkout'; courseId: string }
  | { view: 'payment_status'; orderId: string }
  | { view: 'account' }
  | { view: 'practice'; setId: string }
  | { view: 'leaderboard'; setId: string }
  | { view: 'live_classroom'; classId: string };

export type AppRoute =
  | { kind: 'legal'; slug: LegalPageSlug }
  | { kind: 'miniapp'; route: MiniAppRoute }
  | { kind: 'teacher'; section: TeacherRouteSection }
  | { kind: 'admin'; section: AdminRouteSection };

const ADMIN_PATH_MAP: Record<string, AdminRouteSection> = {
  dashboard: 'dashboard',
  categories: 'categories',
  teachers: 'teachers',
  students: 'students',
  courses: 'courses',
  'live-classes': 'live_classes',
  live: 'live_classes',
  payments: 'payments',
  coupons: 'coupons',
  communities: 'communities',
  groups: 'communities',
  announcements: 'announcements',
  notifications: 'notifications',
  'bot-settings': 'bot_settings',
  bot: 'bot_settings',
  settings: 'settings',
  profile: 'profile',
};

const ADMIN_SECTION_PATH: Record<AdminRouteSection, string> = {
  dashboard: '/admin/dashboard',
  categories: '/admin/categories',
  teachers: '/admin/teachers',
  students: '/admin/students',
  courses: '/admin/courses',
  live_classes: '/admin/live-classes',
  payments: '/admin/payments',
  coupons: '/admin/coupons',
  communities: '/admin/communities',
  announcements: '/admin/announcements',
  notifications: '/admin/notifications',
  bot_settings: '/admin/bot-settings',
  settings: '/admin/settings',
  profile: '/admin/profile',
};

const TEACHER_PATH_MAP: Record<string, TeacherRouteSection> = {
  dashboard: 'dashboard',
  courses: 'courses',
  'live-classes': 'live_classes',
  live: 'live_classes',
  announcements: 'announcements',
  profile: 'profile',
  login: 'login',
  'reset-password': 'reset_password',
};

const TEACHER_SECTION_PATH: Record<TeacherRouteSection, string> = {
  dashboard: '/teacher/dashboard',
  courses: '/teacher/courses',
  live_classes: '/teacher/live-classes',
  announcements: '/teacher/announcements',
  profile: '/teacher/profile',
  login: '/teacher/login',
  reset_password: '/teacher/reset-password',
};

function cleanPath(pathname: string): string {
  const withoutQuery = (pathname || '/').split('?')[0].split('#')[0];
  const collapsed = withoutQuery.replace(/\/+/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed || '/';
}

function safeDecodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function getAdminSectionPath(section: AdminRouteSection): string {
  return ADMIN_SECTION_PATH[section] || '/admin/dashboard';
}

export function getTeacherSectionPath(section: TeacherRouteSection): string {
  return TEACHER_SECTION_PATH[section] || '/teacher/dashboard';
}

export function buildMiniAppPath(route: MiniAppRoute): string {
  switch (route.view) {
    case 'home':
      return '/miniapp';
    case 'courses':
      return '/miniapp/courses';
    case 'course_detail':
      return `/miniapp/courses/${encodeURIComponent(route.courseId)}`;
    case 'checkout':
      return `/miniapp/checkout/${encodeURIComponent(route.courseId)}`;
    case 'payment_status':
      return `/miniapp/payment/${encodeURIComponent(route.orderId)}`;
    case 'account':
      return '/miniapp/account';
    case 'practice':
      return `/miniapp/practice/${encodeURIComponent(route.setId)}`;
    case 'leaderboard':
      return `/miniapp/leaderboard/${encodeURIComponent(route.setId)}`;
    case 'live_classroom':
      return `/miniapp/live/${encodeURIComponent(route.classId)}`;
    default:
      return '/miniapp';
  }
}

export function parseAppRoute(pathname: string, search = ''): AppRoute {
  const path = cleanPath(pathname);
  const lower = path.toLowerCase();

  const legal = parseLegalPageFromPath(lower);
  if (legal) {
    return { kind: 'legal', slug: legal };
  }

  // Top-level checkout alias: /checkout/:courseId
  const topCheckout = path.match(/^\/checkout\/([^/]+)$/i);
  if (topCheckout) {
    return {
      kind: 'miniapp',
      route: { view: 'checkout', courseId: safeDecodeSegment(topCheckout[1]) },
    };
  }

  // Top-level payment status alias: /payment/:orderId or /payment/status/:orderId
  const topPayment = path.match(/^\/payment(?:\/status)?\/([^/]+)$/i);
  if (topPayment) {
    return {
      kind: 'miniapp',
      route: { view: 'payment_status', orderId: safeDecodeSegment(topPayment[1]) },
    };
  }

  // Top-level course detail alias: /courses/:courseId
  const topCourse = path.match(/^\/courses\/([^/]+)$/i);
  if (topCourse) {
    return {
      kind: 'miniapp',
      route: { view: 'course_detail', courseId: safeDecodeSegment(topCourse[1]) },
    };
  }

  // Top-level live classroom alias: /live/:classId
  const topLive = path.match(/^\/live\/([^/]+)$/i);
  if (topLive) {
    return {
      kind: 'miniapp',
      route: { view: 'live_classroom', classId: safeDecodeSegment(topLive[1]) },
    };
  }

  // Student Mini App routes
  if (lower === '/miniapp' || lower.startsWith('/miniapp/')) {
    const rest = path.slice('/miniapp'.length);
    const restLower = rest.toLowerCase();

    if (!rest || rest === '/') {
      const tabParam = new URLSearchParams(search || '').get('tab');
      if (tabParam === 'courses') return { kind: 'miniapp', route: { view: 'courses' } };
      if (tabParam === 'profile' || tabParam === 'account') {
        return { kind: 'miniapp', route: { view: 'account' } };
      }
      return { kind: 'miniapp', route: { view: 'home' } };
    }

    if (restLower === '/courses' || restLower === '/my-courses') {
      return { kind: 'miniapp', route: { view: 'courses' } };
    }
    if (restLower === '/account' || restLower === '/profile') {
      return { kind: 'miniapp', route: { view: 'account' } };
    }

    const courseMatch = rest.match(/^\/courses?\/([^/]+)$/i);
    if (courseMatch) {
      return {
        kind: 'miniapp',
        route: { view: 'course_detail', courseId: safeDecodeSegment(courseMatch[1]) },
      };
    }

    const checkoutMatch = rest.match(/^\/checkout\/([^/]+)$/i);
    if (checkoutMatch) {
      return {
        kind: 'miniapp',
        route: { view: 'checkout', courseId: safeDecodeSegment(checkoutMatch[1]) },
      };
    }

    const paymentMatch = rest.match(/^\/payments?(?:\/status)?\/([^/]+)$/i);
    if (paymentMatch) {
      return {
        kind: 'miniapp',
        route: { view: 'payment_status', orderId: safeDecodeSegment(paymentMatch[1]) },
      };
    }

    const practiceMatch = rest.match(/^\/practice\/([^/]+)$/i);
    if (practiceMatch) {
      return {
        kind: 'miniapp',
        route: { view: 'practice', setId: safeDecodeSegment(practiceMatch[1]) },
      };
    }

    const leaderboardMatch = rest.match(/^\/leaderboard\/([^/]+)$/i);
    if (leaderboardMatch) {
      return {
        kind: 'miniapp',
        route: { view: 'leaderboard', setId: safeDecodeSegment(leaderboardMatch[1]) },
      };
    }

    const liveMatch = rest.match(/^\/live\/([^/]+)$/i);
    if (liveMatch) {
      return {
        kind: 'miniapp',
        route: { view: 'live_classroom', classId: safeDecodeSegment(liveMatch[1]) },
      };
    }

    return { kind: 'miniapp', route: { view: 'home' } };
  }

  // Teacher Portal routes
  if (lower === '/teacher' || lower.startsWith('/teacher/')) {
    const rest = path.slice('/teacher'.length).replace(/^\/+/, '').split('/')[0]?.toLowerCase() || 'dashboard';
    return { kind: 'teacher', section: TEACHER_PATH_MAP[rest] || 'dashboard' };
  }

  // Admin Console routes
  if (lower === '/admin' || lower.startsWith('/admin/')) {
    const rest = path.slice('/admin'.length).replace(/^\/+/, '').split('/')[0]?.toLowerCase() || 'dashboard';
    return { kind: 'admin', section: ADMIN_PATH_MAP[rest] || 'dashboard' };
  }

  return { kind: 'admin', section: 'dashboard' };
}
