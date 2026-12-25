import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Home,
  BookOpen,
  User,
  ArrowLeft,
  Sun,
  Moon,
  ExternalLink,
  Trophy,
  ChevronRight,
  RotateCcw,
  Receipt,
  Calendar,
  Clock,
  Search,
  SlidersHorizontal,
  X,
  Check,
  Send,
  MessageCircle,
  Award,
  FileText,
  Play,
  Target,
  CheckCircle2,
} from 'lucide-react';
import { publicApi, setStudentToken, studentApi } from '../../lib/api';
import { SubjectIcon } from '../SubjectIcon';
import { BrandLogo } from '../BrandLogo';
import { GlobalFooter } from '../GlobalFooter';
import { AppPreloader } from '../AppPreloader';
import { StudentAvatar } from '../StudentAvatar';
import { McqLeaderboardView } from '../McqLeaderboardView';
import { PracticeRoom } from './PracticeRoom';
import { AutoMarqueeTitle } from './AutoMarqueeTitle';
import { StoreCourseCard } from './StoreCourseCard';
import { UpiCheckoutModal, type UpiCheckoutData } from './UpiCheckoutModal';
import { StudentBottomNav } from './StudentBottomNav';
import { CheckoutPage } from './CheckoutPage';
import { PaymentStatusView } from './PaymentStatusView';
import { computeExpiryVisuals } from '../../utils/expiry';
import { resolveMiniAppBackAction, useHardwareBackNavigation } from '../../utils/backNavigation';
import { toast } from '../../utils/toastStore';
import { navigateToPath } from '../../utils/legalRoutes';
import { buildMiniAppPath, parseAppRoute } from '../../utils/appRoutes';
import {
  getPaymentStatusMeta,
  normalizePaymentStatus,
  UNDER_VERIFICATION_MESSAGE,
} from '../../utils/upiReconciliation';
import type { Chapter, Course, McqSet, PaymentOrder, PublicBrandInfo, Student, Subject } from '../../shared/types';

type MiniTab = 'courses' | 'home' | 'profile';

interface StudentMiniAppProps {
  brand: PublicBrandInfo;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  pathname?: string;
  search?: string;
  refreshSignal: number;
}

interface CatalogCourse extends Course {
  hasAccess: boolean;
  isEnrolled?: boolean;
  enrollmentStatus: string;
  grantedAt?: string;
  expiresAt?: string;
  daysLeft?: number | null;
  subjectCount: number;
  chapterCount?: number;
  mcqSetCount?: number;
  questionCount?: number;
  hasCommunity: boolean;
  communityName?: string;
  inviteUrl?: string;
  membershipStatus?: 'invited' | 'active' | 'removed' | 'expired' | 'not_joined' | 'no_group';
  joinedAt?: string | null;
}

interface OfficialAttemptSummary {
  finalScore: number;
  maxMarks: number;
  percentage: number;
  accuracy: number;
  timeTakenSeconds: number;
  submittedAt: string;
  rank: number | null;
}

interface HierarchyMcqSet extends McqSet {
  questionCount: number;
  attemptsUsed: number;
  totalParticipants?: number;
  officialAttempt?: OfficialAttemptSummary | null;
}

interface HierarchyChapter extends Chapter {
  mcqSets: HierarchyMcqSet[];
}

interface HierarchySubject extends Subject {
  chapters: HierarchyChapter[];
}

interface HierarchyPayload {
  course: Course;
  enrollment?: { grantedAt?: string; expiresAt: string; daysLeft: number | null } | null;
  subjects: HierarchySubject[];
  community: {
    groupName: string;
    inviteUrl?: string;
    membershipStatus?: string;
    joinedAt?: string | null;
  } | null;
}

interface OrderRecord extends Partial<PaymentOrder> {
  id: string;
  orderCode: string;
  courseId: string;
  courseName: string;
  expectedAmount: number;
  status: PaymentOrder['status'];
  utrReference: string;
  createdAt: string;
  hasReceiptImage?: boolean;
  verificationMessage?: string;
  upiUri?: string;
  qrDataUrl?: string;
}

export function StudentMiniApp({
  brand,
  theme,
  onToggleTheme,
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/miniapp',
  search = typeof window !== 'undefined' ? window.location.search : '',
  refreshSignal,
}: StudentMiniAppProps) {
  const [student, setStudent] = useState<Student | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string>('');
  const [sendingReceiptId, setSendingReceiptId] = useState('');
  const [sentReceiptIds, setSentReceiptIds] = useState<Record<string, boolean>>({});
  const [authState, setAuthState] = useState<'checking' | 'outside_telegram' | 'error'>('checking');
  const [authError, setAuthError] = useState('');
  const [tab, setTab] = useState<MiniTab>(() => {
    const parsed = parseAppRoute(pathname, search);
    if (parsed.kind === 'miniapp') {
      if (parsed.route.view === 'courses') return 'courses';
      if (parsed.route.view === 'account') return 'profile';
    }
    return 'home';
  });
  const [activeCheckoutCourseId, setActiveCheckoutCourseId] = useState<string | null>(() => {
    const parsed = parseAppRoute(pathname, search);
    return parsed.kind === 'miniapp' && parsed.route.view === 'checkout' ? parsed.route.courseId : null;
  });
  const [activePaymentOrderId, setActivePaymentOrderId] = useState<string | null>(() => {
    const parsed = parseAppRoute(pathname, search);
    return parsed.kind === 'miniapp' && parsed.route.view === 'payment_status' ? parsed.route.orderId : null;
  });
  const [activePracticeSetId, setActivePracticeSetId] = useState<string | null>(() => {
    const parsed = parseAppRoute(pathname, search);
    return parsed.kind === 'miniapp' && parsed.route.view === 'practice' ? parsed.route.setId : null;
  });
  const [activePracticeTitle, setActivePracticeTitle] = useState('');
  const [activeLeaderboardSetId, setActiveLeaderboardSetId] = useState<string | null>(() => {
    const parsed = parseAppRoute(pathname, search);
    return parsed.kind === 'miniapp' && parsed.route.view === 'leaderboard' ? parsed.route.setId : null;
  });

  const [dashboard, setDashboard] = useState<{
    avatarProxyUrl?: string;
    enrollments: Array<{
      id: string;
      courseId: string;
      course?: Course;
      expiresAt: string;
      daysLeft?: number | null;
      community?: { groupName: string };
      inviteUrl?: string;
      membershipStatus?: string;
      joinedAt?: string | null;
    }>;
    orders?: OrderRecord[];
    notifications: Array<{ id: string; title: string; body: string; createdAt: string }>;
  } | null>(null);

  const [catalog, setCatalog] = useState<CatalogCourse[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [hierarchy, setHierarchy] = useState<HierarchyPayload | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null);
  const [hierarchyLoading, setHierarchyLoading] = useState(false);
  const [titleMarqueeId, setTitleMarqueeId] = useState<string | null>(null);
  const [showChapterNotice, setShowChapterNotice] = useState(false);
  const [clockNowMs, setClockNowMs] = useState(() => Date.now());
  const [storeSearch, setStoreSearch] = useState('');
  const [storeSort, setStoreSort] = useState<'default' | 'price_asc' | 'price_desc'>('default');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedStoreCourseId, setSelectedStoreCourseId] = useState<string | null>(() => {
    const parsed = parseAppRoute(pathname, search);
    return parsed.kind === 'miniapp' && parsed.route.view === 'course_detail' ? parsed.route.courseId : null;
  });
  const [buyBusy, setBuyBusy] = useState(false);

  // Sync internal view state whenever browser URL changes (back/forward/direct links)
  useEffect(() => {
    const parsed = parseAppRoute(pathname, search);
    if (parsed.kind !== 'miniapp') return;
    const r = parsed.route;
    if (r.view === 'home') {
      setTab('home');
      setSelectedStoreCourseId(null);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
    } else if (r.view === 'courses') {
      setTab('courses');
      setSelectedStoreCourseId(null);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
    } else if (r.view === 'account') {
      setTab('profile');
      setSelectedStoreCourseId(null);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
    } else if (r.view === 'course_detail') {
      setTab('home');
      setSelectedStoreCourseId(r.courseId);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
    } else if (r.view === 'checkout') {
      setTab('home');
      setActiveCheckoutCourseId(r.courseId);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
    } else if (r.view === 'payment_status') {
      setActivePaymentOrderId(r.orderId);
      setActiveCheckoutCourseId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
    } else if (r.view === 'practice') {
      setActivePracticeSetId(r.setId);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActiveLeaderboardSetId(null);
    } else if (r.view === 'leaderboard') {
      setActiveLeaderboardSetId(r.setId);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
    }
  }, [pathname, search]);
  const [headerOverflowing, setHeaderOverflowing] = useState(false);
  const filterDropdownRef = useRef<HTMLDivElement | null>(null);
  const headerTitleContainerRef = useRef<HTMLDivElement | null>(null);
  const headerTitleTextRef = useRef<HTMLSpanElement | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);

  // Payment checkout & refund state
  const [checkout, setCheckout] = useState<UpiCheckoutData | null>(null);
  const [paymentMeta, setPaymentMeta] = useState<{
    upiId: string;
    upiMerchantName: string;
    instructions: string;
  }>({ upiId: '', upiMerchantName: '', instructions: '' });
  const [refundOrder, setRefundOrder] = useState<OrderRecord | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);

  useEffect(() => {
    // Authenticate exclusively via verified Telegram WebApp initData
    const tg = (window as unknown as { Telegram?: { WebApp?: { initData?: string; ready?: () => void; expand?: () => void } } }).Telegram?.WebApp;
    if (tg?.initData) {
      tg.ready?.();
      tg.expand?.();
      publicApi
        .post<{ token: string; student: Student & { avatarProxyUrl?: string } }>('/api/auth/student/telegram', { initData: tg.initData })
        .then((res) => {
          setStudentToken(res.token);
          setStudent(res.student);
          if (res.student.avatarProxyUrl) {
            setAvatarUrl(res.student.avatarProxyUrl);
          }
        })
        .catch((err) => {
          setAuthError(err instanceof Error ? err.message : 'Unable to verify your Telegram session.');
          setAuthState('error');
        });
    } else {
      setAuthState('outside_telegram');
    }
  }, []);

  const loadAll = async () => {
    if (!student) return;
    if (catalog.length === 0) setCatalogLoading(true);
    try {
      const [d, c, p] = await Promise.all([
        studentApi.get<typeof dashboard>('/api/student/dashboard'),
        studentApi.get<{ courses: CatalogCourse[] }>('/api/student/courses'),
        studentApi.get<{
          orders: OrderRecord[];
          upiId?: string;
          upiMerchantName?: string;
          instructions?: string;
        }>('/api/student/payments'),
      ]);
      setDashboard(d);
      if (d?.avatarProxyUrl) {
        setAvatarUrl(d.avatarProxyUrl);
      }
      setCatalog(c.courses);
      setOrders(p.orders);
      setPaymentMeta({
        upiId: p.upiId || '',
        upiMerchantName: p.upiMerchantName || brand.platformName,
        instructions: p.instructions || '',
      });
    } finally {
      setCatalogLoading(false);
    }
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, [student, refreshSignal]);

  // Close custom price filter dropdown on outside click or Escape
  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (filterDropdownRef.current && !filterDropdownRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [filterOpen]);

  const selectedStoreCourse = useMemo(
    () => (selectedStoreCourseId ? catalog.find((c) => c.id === selectedStoreCourseId) || null : null),
    [selectedStoreCourseId, catalog],
  );

  // Detect overflow on Course Detail header title so long names auto-scroll smoothly
  useEffect(() => {
    const checkOverflow = () => {
      const container = headerTitleContainerRef.current;
      const text = headerTitleTextRef.current;
      if (!container || !text) {
        setHeaderOverflowing(false);
        return;
      }
      setHeaderOverflowing(text.scrollWidth > container.clientWidth + 2);
    };
    const raf = requestAnimationFrame(checkOverflow);
    window.addEventListener('resize', checkOverflow);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', checkOverflow);
    };
  }, [selectedStoreCourse?.name, tab]);

  // Keep remaining-days countdown synced across midnight or when returning to the app
  useEffect(() => {
    const refreshClock = () => setClockNowMs(Date.now());
    const id = window.setInterval(refreshClock, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshClock();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const miniAppBackCallbackRef = useRef<() => void>(() => {});
  const hasMiniAppContentBack = Boolean(
    !activePracticeSetId &&
      ((tab === 'home' && selectedStoreCourse) ||
        (tab === 'courses' && (selectedChapterId || selectedSubjectId || hierarchy))),
  );
  const miniAppBackAction = resolveMiniAppBackAction({
    studentLoggedIn: Boolean(student),
    practiceActive: Boolean(activePracticeSetId),
    hasRefundModal: Boolean(refundOrder),
    hasCheckoutModal: Boolean(checkout),
    hasLeaderboard: Boolean(activeLeaderboardSetId),
    hasContentBack: hasMiniAppContentBack,
    tab,
  });

  useHardwareBackNavigation({
    enabled: miniAppBackAction !== 'noop' && miniAppBackAction !== 'exit',
    syncTelegramBackButton: true,
    onBack: () => miniAppBackCallbackRef.current(),
  });

  if (!student && authState === 'checking') {
    return <AppPreloader brand={brand} message="Verifying your Telegram account..." />;
  }

  if (!student) {
    const botHandle = (brand.botUsername || '').replace(/^@/, '');
    const botUrl = botHandle ? `https://t.me/${botHandle}` : '';
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex flex-col">
        <header className="h-16 px-4 lg:px-8 bg-white/95 dark:bg-surface-low/95 backdrop-blur border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo name={brand.platformName} logoUrl={brand.logoUrl} size="sm" />
            <span className="font-display font-bold text-base truncate">{brand.platformName}</span>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0 transition-colors"
          >
            {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md p-6 sm:p-8 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-5 text-center animate-surface-enter">
            <div className="mx-auto flex justify-center">
              <BrandLogo name={brand.platformName} logoUrl={brand.logoUrl} size="lg" />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-[var(--brand-text)] text-balance">
                {brand.platformName}{brand.brandTagline ? ` · ${brand.brandTagline}` : ''}
              </p>
              <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-on-surface">
                {authState === 'checking'
                  ? 'Verifying Telegram...'
                  : authState === 'error'
                    ? 'Verification Failed'
                    : 'Open in Telegram'}
              </h1>
              <p className="text-sm text-slate-600 dark:text-on-surface-variant text-balance">
                {authState === 'checking'
                  ? 'Signing you in automatically with your verified Telegram account.'
                  : authState === 'error'
                    ? authError
                    : `Students sign in exclusively through Telegram. Launch ${brand.platformName} directly from the Telegram bot to access your courses, chapter MCQ sets, and purchase receipts.`}
              </p>
            </div>

            {botUrl && authState !== 'checking' && (
              <a
                href={botUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-11 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
              >
                <span className="truncate">Open @{botHandle}</span>
                <ExternalLink className="w-4 h-4 shrink-0" />
              </a>
            )}
          </div>
        </main>
        <GlobalFooter brand={brand} />
      </div>
    );
  }

  const exitPracticeRoom = () => {
    const currentCourseId = hierarchy?.course.id;
    setActivePracticeSetId(null);
    setActivePracticeTitle('');
    loadAll().catch(() => {});
    if (currentCourseId) {
      studentApi
        .get<HierarchyPayload>(`/api/student/courses/${currentCourseId}/hierarchy`)
        .then((res) => setHierarchy(res))
        .catch(() => setHierarchy(null));
    }
  };

  const openCourse = async (course: CatalogCourse) => {
    if (!course.hasAccess) {
      if (course.isFree) {
        setBuyBusy(true);
        try {
          await studentApi.post('/api/student/payments/orders', { courseId: course.id });
          await loadAll();
          setSelectedStoreCourseId(null);
          setTab('courses');
          navigateToPath(buildMiniAppPath({ view: 'courses' }));
          toast.success(`${course.name} unlocked! Countdown starts from today in My Courses.`);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Unable to enroll in free course.');
        } finally {
          setBuyBusy(false);
        }
        return;
      }
      // Paid course -> Navigate to dedicated single Checkout page
      setActiveCheckoutCourseId(course.id);
      navigateToPath(buildMiniAppPath({ view: 'checkout', courseId: course.id }));
      return;
    }
    setActiveCheckoutCourseId(null);
    setActivePaymentOrderId(null);
    setSelectedStoreCourseId(null);
    setTab('courses');
    navigateToPath(buildMiniAppPath({ view: 'courses' }));
    setHierarchyLoading(true);
    try {
      const res = await studentApi.get<HierarchyPayload>(`/api/student/courses/${course.id}/hierarchy`);
      setHierarchy(res);
      setSelectedSubjectId(null);
      setSelectedChapterId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to open course.');
    } finally {
      setHierarchyLoading(false);
    }
  };

  const openLeaderboard = (mcqSetId: string) => {
    setActivePracticeSetId(null);
    setActivePracticeTitle('');
    setActiveLeaderboardSetId(mcqSetId);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const exitLeaderboard = () => {
    const currentCourseId = hierarchy?.course.id;
    setActiveLeaderboardSetId(null);
    loadAll().catch(() => {});
    if (currentCourseId) {
      studentApi
        .get<HierarchyPayload>(`/api/student/courses/${currentCourseId}/hierarchy`)
        .then((res) => setHierarchy(res))
        .catch(() => setHierarchy(null));
    }
  };

  const resetCourseDrilldown = () => {
    setHierarchy(null);
    setSelectedSubjectId(null);
    setSelectedChapterId(null);
    setShowChapterNotice(false);
    setActiveLeaderboardSetId(null);
  };

  const switchTab = (nextTab: MiniTab) => {
    setActivePracticeSetId(null);
    setActivePracticeTitle('');
    setActiveLeaderboardSetId(null);
    setActiveCheckoutCourseId(null);
    setActivePaymentOrderId(null);
    setSelectedStoreCourseId(null);
    setFilterOpen(false);
    setClockNowMs(Date.now());
    resetCourseDrilldown();
    setTab(nextTab);
    navigateToPath(
      buildMiniAppPath({
        view: nextTab === 'courses' ? 'courses' : nextTab === 'profile' ? 'account' : 'home',
      }),
    );
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const openExistingOrderCheckout = (o: OrderRecord) => {
    setCheckout({
      order: {
        id: o.id,
        orderCode: o.orderCode,
        paymentReference: o.paymentReference || o.orderCode,
        studentId: student.id,
        studentMobile: o.studentMobile || student.mobile || '',
        courseId: o.courseId,
        expectedAmount: o.expectedAmount,
        status: normalizePaymentStatus(o.status),
        utrReference: o.utrReference || '',
        screenshotUrl: o.screenshotUrl || '',
        reviewerNotes: o.reviewerNotes || '',
        createdAt: o.createdAt,
        updatedAt: o.updatedAt || o.createdAt,
        logs: o.logs || [],
        paymentMethod: o.paymentMethod,
        ocrData: o.ocrData,
        paidDate: o.paidDate,
        paidTime: o.paidTime,
        displayedStatus: o.displayedStatus,
        payerUpiId: o.payerUpiId,
        upiAppName: o.upiAppName,
      },
      courseName: o.courseName,
      upiId: paymentMeta.upiId,
      upiMerchantName: paymentMeta.upiMerchantName || brand.platformName,
      upiUri: o.upiUri || '',
      qrDataUrl: o.qrDataUrl || '',
      instructions: paymentMeta.instructions,
      defaultMobile: student.mobile || '',
    });
  };

  const submitRefundRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!refundOrder) return;
    if (refundReason.trim().length < 5) {
      toast.error('Please enter a short reason for your refund request.');
      return;
    }
    setRefundBusy(true);
    try {
      await studentApi.post(`/api/student/payments/${refundOrder.id}/request-refund`, {
        reason: refundReason.trim(),
      });
      toast.success('Refund request submitted. Our team will review it shortly.');
      setRefundOrder(null);
      setRefundReason('');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to submit refund request.');
    } finally {
      setRefundBusy(false);
    }
  };

  const navItems: Array<{ id: MiniTab; label: string; icon: typeof Home }> = [
    { id: 'courses', label: 'My Courses', icon: BookOpen },
    { id: 'home', label: 'Home', icon: Home },
    { id: 'profile', label: 'My Account', icon: User },
  ];

  // Dynamic header title & contextual Back navigation (ONLY when drilled down inside courses/practice)
  const headerSubject = hierarchy && selectedSubjectId
    ? hierarchy.subjects.find((s) => s.id === selectedSubjectId) || null
    : null;
  const headerChapter = headerSubject && selectedChapterId
    ? headerSubject.chapters.find((ch) => ch.id === selectedChapterId) || null
    : null;
  const headerChapterIdx = headerSubject && headerChapter
    ? headerSubject.chapters.findIndex((ch) => ch.id === headerChapter.id)
    : -1;

  let headerTitle = brand.platformName;
  let handleBack: (() => void) | null = null;
  if (activePracticeSetId) {
    headerTitle = activePracticeTitle || 'MCQ Test';
    // Keep back button hidden while taking an MCQ exam
    handleBack = null;
  } else if (activePaymentOrderId) {
    headerTitle = 'Payment Status';
    handleBack = () => switchTab('profile');
  } else if (activeCheckoutCourseId) {
    headerTitle = 'Checkout';
    handleBack = () => {
      const targetCourse = activeCheckoutCourseId;
      setActiveCheckoutCourseId(null);
      setSelectedStoreCourseId(targetCourse);
      navigateToPath(buildMiniAppPath({ view: 'course_detail', courseId: targetCourse }));
    };
  } else if (tab === 'home' && selectedStoreCourse) {
    headerTitle = selectedStoreCourse.name;
    handleBack = () => {
      setSelectedStoreCourseId(null);
      navigateToPath(buildMiniAppPath({ view: 'home' }));
    };
  } else if (tab === 'courses' && headerChapter) {
    headerTitle = headerChapterIdx >= 0 ? `${headerChapterIdx + 1}. ${headerChapter.name}` : headerChapter.name;
    handleBack = () => {
      setSelectedChapterId(null);
      setShowChapterNotice(false);
    };
  } else if (tab === 'courses' && headerSubject) {
    headerTitle = headerSubject.name;
    handleBack = () => {
      setSelectedSubjectId(null);
      setSelectedChapterId(null);
      setShowChapterNotice(false);
    };
  } else if (tab === 'courses' && hierarchy) {
    headerTitle = hierarchy.course.name;
    handleBack = resetCourseDrilldown;
  } else if (tab === 'courses') {
    headerTitle = 'My Courses';
  } else if (tab === 'profile') {
    headerTitle = 'My Account';
  }

  miniAppBackCallbackRef.current = () => {
    if (miniAppBackAction === 'close_refund') {
      setRefundOrder(null);
    } else if (miniAppBackAction === 'close_checkout') {
      setCheckout(null);
    } else if (miniAppBackAction === 'close_leaderboard') {
      exitLeaderboard();
    } else if (miniAppBackAction === 'content_back') {
      handleBack?.();
    } else if (miniAppBackAction === 'go_home') {
      switchTab('home');
    }
  };

  const isStoreDetailOpen = Boolean(tab === 'home' && selectedStoreCourse && !activeCheckoutCourseId && !activePaymentOrderId);
  const isChapterPopupVisible = Boolean(
    tab === 'courses' &&
      hierarchy &&
      selectedSubjectId &&
      selectedChapterId &&
      !activePracticeSetId &&
      !activeLeaderboardSetId &&
      !activeCheckoutCourseId &&
      !activePaymentOrderId &&
      showChapterNotice,
  );
  const hideBottomNav = Boolean(
    activeLeaderboardSetId ||
      activePracticeSetId ||
      activeCheckoutCourseId ||
      activePaymentOrderId ||
      isStoreDetailOpen ||
      (tab === 'courses' && hierarchy),
  );

  const sendReceiptToTelegram = async (orderId: string) => {
    setSendingReceiptId(orderId);
    try {
      const res = await studentApi.post<{ ok: boolean; message?: string }>(
        `/api/student/payments/${orderId}/send-receipt`,
        {},
      );
      setSentReceiptIds((prev) => ({ ...prev, [orderId]: true }));
      toast.success(res.message || 'Receipt sent to your Telegram chat.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to send receipt to Telegram.');
    } finally {
      setSendingReceiptId('');
    }
  };

  return (
    <div className={`min-h-screen overflow-x-clip bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface ${isStoreDetailOpen ? 'pb-28' : isChapterPopupVisible ? 'pb-28' : hideBottomNav ? 'pb-6' : 'pb-28 md:pb-8'}`}>
      {!activeLeaderboardSetId && (
        <header className="sticky top-0 z-30 h-16 px-4 lg:px-8 bg-white/95 dark:bg-surface-low/95 backdrop-blur border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {handleBack ? (
              <button
                type="button"
                onClick={handleBack}
                aria-label="Go back"
                className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <BrandLogo name={brand.platformName} logoUrl={brand.logoUrl} size="sm" />
            )}
            {isStoreDetailOpen ? (
              <div
                ref={headerTitleContainerRef}
                className="title-marquee-container min-w-0 flex-1"
                data-auto-scroll={headerOverflowing ? 'true' : undefined}
                title={headerTitle}
              >
                <span
                  ref={headerTitleTextRef}
                  className="title-marquee-text font-display font-bold text-base text-slate-900 dark:text-on-surface"
                >
                  {headerTitle}
                </span>
              </div>
            ) : (
              <span className="font-display font-bold text-base truncate">{headerTitle}</span>
            )}
          </div>
          {!activePracticeSetId && !isStoreDetailOpen && (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium shrink-0">
              {navItems.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => switchTab(n.id)}
                  className={`whitespace-nowrap transition-colors ${tab === n.id ? 'text-[var(--brand-text)]' : 'text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface'}`}
                >
                  {n.label}
                </button>
              ))}
            </nav>
          )}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high transition-colors"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
          </div>
        </header>
      )}

      {activeLeaderboardSetId ? (
        <main className="max-w-3xl mx-auto p-0 sm:py-4 sm:px-4">
          <McqLeaderboardView
            mcqSetId={activeLeaderboardSetId}
            mode="student"
            brandName={brand.platformName}
            refreshSignal={refreshSignal}
            onBack={exitLeaderboard}
          />
        </main>
      ) : activePracticeSetId ? (
        <PracticeRoom
          mcqSetId={activePracticeSetId}
          brand={brand}
          hideTopBack
          onLoadedTitle={setActivePracticeTitle}
          onOpenLeaderboard={openLeaderboard}
          onExit={exitPracticeRoom}
        />
      ) : activePaymentOrderId ? (
        <main className="max-w-5xl mx-auto p-4 sm:p-6 lg:p-8">
          <PaymentStatusView
            orderId={activePaymentOrderId}
            onVerifiedRefresh={loadAll}
            onGoToMyCourses={async () => {
              await loadAll();
              switchTab('courses');
            }}
            onRetryPayment={(courseId) => {
              setActivePaymentOrderId(null);
              setActiveCheckoutCourseId(courseId);
              navigateToPath(buildMiniAppPath({ view: 'checkout', courseId }));
            }}
            onBackToAccount={() => switchTab('profile')}
          />
        </main>
      ) : activeCheckoutCourseId ? (
        <main className="max-w-6xl mx-auto p-4 sm:p-6 lg:p-8">
          <CheckoutPage
            brand={brand}
            courseId={activeCheckoutCourseId}
            onBackToCourse={(courseId) => {
              setActiveCheckoutCourseId(null);
              setSelectedStoreCourseId(courseId);
              navigateToPath(buildMiniAppPath({ view: 'course_detail', courseId }));
            }}
            onGoToCourse={(courseId) => {
              const found = catalog.find((c) => c.id === courseId);
              if (found) {
                void openCourse({ ...found, hasAccess: true });
              } else {
                switchTab('courses');
              }
            }}
            onPaymentResolved={async (orderId, outcome) => {
              if (outcome === 'verified') {
                await loadAll();
              }
              setActiveCheckoutCourseId(null);
              setActivePaymentOrderId(orderId);
              navigateToPath(buildMiniAppPath({ view: 'payment_status', orderId }));
            }}
          />
        </main>
      ) : (

      <main className="max-w-6xl mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
        {/* HOME: COURSE STOREFRONT & COURSE DETAIL PAGE */}
        {tab === 'home' && !selectedStoreCourse && (() => {
          const buyableCourses = catalog.filter((c) => !c.hasAccess);
          const q = storeSearch.trim().toLowerCase();
          const filteredCourses = buyableCourses
            .filter((c) => {
              if (!q) return true;
              return (
                c.name.toLowerCase().includes(q) ||
                (c.description || '').toLowerCase().includes(q)
              );
            })
            .slice()
            .sort((a, b) => {
              const priceA = a.isFree ? 0 : a.priceInr;
              const priceB = b.isFree ? 0 : b.priceInr;
              if (storeSort === 'price_asc') return priceA - priceB;
              if (storeSort === 'price_desc') return priceB - priceA;
              return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
            });

          const sortOptions: Array<{ value: 'default' | 'price_asc' | 'price_desc'; label: string }> = [
            { value: 'default', label: 'Default Order' },
            { value: 'price_asc', label: 'Price: Low to High' },
            { value: 'price_desc', label: 'Price: High to Low' },
          ];
          const activeSortLabel = storeSort === 'price_asc' ? 'Low to High' : storeSort === 'price_desc' ? 'High to Low' : 'Filter';

          return (
            <div className="space-y-4 animate-surface-enter">
              {/* Search Bar & Custom Filter Dropdown directly below header */}
              <div className="flex items-center gap-2.5">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={storeSearch}
                    onChange={(e) => setStoreSearch(e.target.value)}
                    placeholder="Search courses..."
                    aria-label="Search courses"
                    className="w-full h-11 pl-10 pr-9 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-sm text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
                  />
                  {storeSearch && (
                    <button
                      type="button"
                      onClick={() => setStoreSearch('')}
                      aria-label="Clear search"
                      className="h-7 w-7 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-on-surface absolute right-2 top-1/2 -translate-y-1/2"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Custom Filter Dropdown (zero native <select>) */}
                <div ref={filterDropdownRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setFilterOpen((o) => !o)}
                    aria-expanded={filterOpen}
                    aria-haspopup="listbox"
                    className={`h-11 px-3.5 rounded-[12px] border text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                      storeSort !== 'default'
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                        : 'border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-700 dark:text-on-surface hover:border-slate-300 dark:hover:border-outline'
                    }`}
                  >
                    <SlidersHorizontal className="w-4 h-4 shrink-0" />
                    <span>{activeSortLabel}</span>
                  </button>

                  {filterOpen && (
                    <div
                      role="listbox"
                      aria-label="Sort courses by price"
                      className="absolute right-0 top-[calc(100%+8px)] z-40 w-52 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-low p-1.5 shadow-xl shadow-slate-950/10 dark:shadow-black/40 animate-surface-enter"
                    >
                      <p className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-outline">
                        Sort by Price
                      </p>
                      {sortOptions.map((opt) => {
                        const isActive = storeSort === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            onClick={() => {
                              setStoreSort(opt.value);
                              setFilterOpen(false);
                            }}
                            className={`w-full h-9 px-2.5 rounded-[10px] text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                              isActive
                                ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                                : 'text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {catalogLoading && catalog.length === 0 ? (
                <AppPreloader variant="storefront" fullScreen={false} message="Loading courses..." />
              ) : catalog.length === 0 ? (
                <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-1">
                  <p className="text-sm font-medium text-slate-900 dark:text-on-surface">No courses published yet</p>
                  <p className="text-xs text-slate-500 dark:text-outline">Courses published by your academy will appear here automatically.</p>
                </div>
              ) : buyableCourses.length === 0 ? (
                <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
                  <p className="text-sm font-medium text-slate-900 dark:text-on-surface">You have unlocked all available courses</p>
                  <button
                    type="button"
                    onClick={() => switchTab('courses')}
                    className="h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    Open My Courses
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              ) : filteredCourses.length === 0 ? (
                <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-2">
                  <p className="text-sm font-medium text-slate-900 dark:text-on-surface">No matching courses found</p>
                  <button
                    type="button"
                    onClick={() => {
                      setStoreSearch('');
                      setStoreSort('default');
                    }}
                    className="h-9 px-3.5 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-medium hover:bg-slate-100 dark:hover:bg-surface-high"
                  >
                    Reset Search &amp; Filter
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {filteredCourses.map((c) => (
                    <StoreCourseCard
                      key={c.id}
                      course={c}
                      academyName={brand.platformName}
                      onSelect={(courseId) => {
                        setSelectedStoreCourseId(courseId);
                        setFilterOpen(false);
                        navigateToPath(buildMiniAppPath({ view: 'course_detail', courseId }));
                        window.scrollTo({ top: 0, behavior: 'auto' });
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* HOME: COURSE DETAIL PAGE (Bottom nav replaced by sticky Slide-to-Buy bar) */}
        {tab === 'home' && selectedStoreCourse && (() => {
          const startDateLabel = (() => {
            const src = selectedStoreCourse.startDate || selectedStoreCourse.createdAt;
            const ms = src ? new Date(src).getTime() : NaN;
            if (!Number.isFinite(ms)) return 'Available Now';
            return new Date(ms).toLocaleDateString('en-IN', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            });
          })();

          return (
            <div className="max-w-3xl mx-auto space-y-5 animate-surface-enter">
              {/* Course Thumbnail */}
              <div className="aspect-[16/9] w-full rounded-[16px] border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-high overflow-hidden">
                {selectedStoreCourse.thumbnailUrl ? (
                  <img
                    src={selectedStoreCourse.thumbnailUrl}
                    alt={selectedStoreCourse.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-outline">
                    <BookOpen className="w-12 h-12" />
                  </div>
                )}
              </div>

              {/* Title & Price */}
              <div className="flex items-start justify-between gap-3">
                <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-on-surface leading-snug">
                  {selectedStoreCourse.name}
                </h1>
                <span className="shrink-0 px-3 py-1.5 rounded-[10px] bg-[var(--brand-soft)] border border-[var(--brand-border)] font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums">
                  {selectedStoreCourse.isFree ? 'Free' : `₹${selectedStoreCourse.priceInr}`}
                </span>
              </div>

              {/* Start Date & Validity Info Cards */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-1">
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-outline">
                    <Calendar className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
                    <span>Start Date</span>
                  </p>
                  <p className="font-mono text-sm font-bold text-slate-900 dark:text-on-surface tabular-nums">
                    {startDateLabel}
                  </p>
                </div>

                <div className="p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-1">
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-outline">
                    <Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-success shrink-0" />
                    <span>Validity</span>
                  </p>
                  <p className="font-mono text-sm font-bold text-slate-900 dark:text-on-surface tabular-nums">
                    {selectedStoreCourse.validityDays} {selectedStoreCourse.validityDays === 1 ? 'Day' : 'Days'}
                  </p>
                </div>
              </div>

              {/* Full Course Description */}
              <section className="p-4 sm:p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                  About this Course
                </h2>
                <p className="text-sm leading-relaxed text-slate-600 dark:text-on-surface-variant whitespace-pre-line">
                  {selectedStoreCourse.description || 'Complete structured learning batch with subjects, chapters, and MCQ practice tests. Your validity countdown starts from the day you enroll.'}
                </p>
                <p className="text-xs text-slate-500 dark:text-outline pt-1">
                  Validity countdown begins on the date you enroll.
                </p>
              </section>
            </div>
          );
        })()}

        {/* MY COURSES: HORIZONTAL EXPIRY PROGRESS CARDS */}
        {tab === 'courses' && !hierarchy && (() => {
          const enrolledCourses = catalog.filter((c) => c.hasAccess);
          return (
            <div className="space-y-4 animate-surface-enter">
              {hierarchyLoading ? (
                <AppPreloader variant="hierarchy" fullScreen={false} message="Loading course subjects..." />
              ) : catalogLoading && catalog.length === 0 ? (
                <AppPreloader variant="courses" fullScreen={false} message="Loading your courses..." />
              ) : enrolledCourses.length === 0 ? (
                <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
                  <p className="text-sm font-medium text-slate-900 dark:text-on-surface">No enrolled courses yet</p>
                  <button
                    type="button"
                    onClick={() => switchTab('home')}
                    className="h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    Browse Courses
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {enrolledCourses.map((c) => {
                    const expiry = computeExpiryVisuals({
                      grantedAt: c.grantedAt,
                      expiresAt: c.expiresAt,
                      daysLeft: c.daysLeft,
                      validityDays: c.validityDays,
                      isDark: theme === 'dark',
                      nowMs: clockNowMs,
                    });
                    const isMarqueeActive = titleMarqueeId === c.id;
                    return (
                      <article
                        key={c.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => openCourse(c)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openCourse(c);
                          }
                        }}
                        className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-slate-300 dark:hover:border-outline p-3 sm:p-3.5 flex items-center gap-3.5 sm:gap-4 transition-colors cursor-pointer"
                      >
                        <div className="w-32 sm:w-40 aspect-[16/9] rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-high overflow-hidden shrink-0">
                          {c.thumbnailUrl ? (
                            <img src={c.thumbnailUrl} alt={c.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-outline">
                              <BookOpen className="w-6 h-6" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1 flex flex-col justify-center gap-2.5">
                          <div
                            className="title-marquee-container min-w-0"
                            data-scrolling={isMarqueeActive ? 'true' : undefined}
                            onClick={(e) => {
                              e.stopPropagation();
                              setTitleMarqueeId((prev) => (prev === c.id ? null : c.id));
                            }}
                            title={c.name}
                          >
                            <h2 className="title-marquee-text font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-on-surface leading-snug">
                              {c.name}
                            </h2>
                          </div>

                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <span
                              className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-medium min-w-0 truncate"
                              style={{ color: expiry.color }}
                            >
                              <Calendar className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">Expires on {expiry.expiryDateLabel}</span>
                            </span>
                            <span
                              className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold tabular-nums whitespace-nowrap border"
                              style={{
                                color: expiry.color,
                                backgroundColor: expiry.softBg,
                                borderColor: expiry.softBorder,
                              }}
                            >
                              {expiry.label}
                            </span>
                          </div>

                          <div
                            className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-surface-highest overflow-hidden"
                            aria-label={`Course validity progress: ${expiry.elapsedPercent}% elapsed`}
                          >
                            <div
                              className="h-full w-full rounded-full origin-left transition-transform duration-300"
                              style={{
                                backgroundColor: expiry.color,
                                transform: `scaleX(${expiry.elapsedPercent / 100})`,
                              }}
                            />
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {/* COURSE -> SUBJECT -> NUMBERED CHAPTER -> MCQ SET DRILL-DOWN (header owns title & back) */}
        {tab === 'courses' && hierarchy && (() => {
          const activeSubject = selectedSubjectId
            ? hierarchy.subjects.find((s) => s.id === selectedSubjectId) || null
            : null;
          const activeChapter = activeSubject && selectedChapterId
            ? activeSubject.chapters.find((ch) => ch.id === selectedChapterId) || null
            : null;

          return (
            <div className="space-y-4 animate-surface-enter">
              {/* LEVEL 1: SUBJECTS */}
              {!activeSubject && (
                <section>
                  {hierarchy.subjects.length === 0 ? (
                    <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
                      No subjects added to this course yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      {hierarchy.subjects.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => {
                            setSelectedSubjectId(sub.id);
                            setSelectedChapterId(null);
                            setShowChapterNotice(false);
                          }}
                          className="p-4 sm:p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-[var(--brand-primary)] text-left flex items-center justify-between gap-4 transition-colors"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <div className="w-11 h-11 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                              <SubjectIcon name={sub.icon} className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-display text-base font-semibold text-slate-900 dark:text-on-surface truncate">{sub.name}</p>
                              <p className="text-xs font-mono text-slate-500 dark:text-outline tabular-nums">
                                {sub.chapters.length} {sub.chapters.length === 1 ? 'chapter' : 'chapters'}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 dark:text-outline shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* LEVEL 2: NUMBERED CHAPTERS */}
              {activeSubject && !activeChapter && (
                <section>
                  {activeSubject.chapters.length === 0 ? (
                    <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
                      No published chapters in this subject yet.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {activeSubject.chapters.map((ch, idx) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => {
                            setSelectedChapterId(ch.id);
                            setShowChapterNotice(true);
                          }}
                          className="w-full p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-[var(--brand-primary)] text-left flex items-center justify-between gap-4 transition-colors"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <span className="w-9 h-9 rounded-[10px] bg-slate-100 dark:bg-surface-high text-slate-700 dark:text-on-surface font-mono text-sm font-bold flex items-center justify-center shrink-0 tabular-nums">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="font-display text-sm font-semibold text-slate-900 dark:text-on-surface truncate">{ch.name}</p>
                              <p className="text-xs font-mono text-slate-500 dark:text-outline tabular-nums">
                                {ch.mcqSets.length} MCQ {ch.mcqSets.length === 1 ? 'set' : 'sets'}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 dark:text-outline shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* LEVEL 3: SLIM MCQ SET CARDS (header owns chapter title; official attempt notice is a floating popup) */}
              {activeSubject && activeChapter && (
                <section>
                  {activeChapter.mcqSets.length === 0 ? (
                    <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
                      No MCQ sets published in this chapter yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {activeChapter.mcqSets.map((set) => {
                        const off = set.officialAttempt;
                        const hasAttempted = set.attemptsUsed > 0;
                        return (
                          <article
                            key={set.id}
                            className="p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-slate-300 dark:hover:border-outline flex flex-col gap-2.5 transition-colors"
                          >
                            {/* Title row with auto-scrolling marquee when overflowing */}
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <AutoMarqueeTitle
                                text={set.title}
                                className="font-display text-sm sm:text-[15px] font-bold text-slate-900 dark:text-on-surface leading-snug"
                              />
                              {hasAttempted && (
                                <span
                                  title={`${set.attemptsUsed} ${set.attemptsUsed === 1 ? 'attempt' : 'attempts'}`}
                                  className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-[6px] bg-slate-100 dark:bg-surface-high text-slate-600 dark:text-on-surface-variant shrink-0 tabular-nums"
                                >
                                  <RotateCcw className="w-2.5 h-2.5" />
                                  {set.attemptsUsed}x
                                </span>
                              )}
                            </div>

                            {/* Optional single-line description */}
                            {set.description && (
                              <p className="text-[11px] text-slate-500 dark:text-outline truncate leading-tight -mt-1">
                                {set.description}
                              </p>
                            )}

                            {/* Slim icon metadata strip */}
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-on-surface-variant">
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <FileText className="w-3.5 h-3.5 text-slate-400 dark:text-secondary shrink-0" />
                                {set.questionCount} Qs
                              </span>
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <Clock className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
                                {set.durationMinutes || 30}m
                              </span>
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <Target className="w-3.5 h-3.5 text-emerald-600 dark:text-success shrink-0" />
                                +{set.marksPerCorrect}/-{set.negativeMarking}
                              </span>
                            </div>

                            {/* Compact official 1st attempt summary bar (shown only once attempted) */}
                            {off && (
                              <div className="px-2.5 py-1.5 rounded-[10px] bg-[var(--brand-soft)] border border-[var(--brand-border)] flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                                <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-slate-900 dark:text-on-surface font-semibold">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
                                  <span className="truncate">
                                    1st: {off.finalScore}/{off.maxMarks} ({off.accuracy}%)
                                  </span>
                                </span>
                                {off.rank && (
                                  <span className="inline-flex items-center gap-1 shrink-0 font-bold text-[var(--brand-text)]">
                                    <Award className="w-3.5 h-3.5 shrink-0" />
                                    #{off.rank}
                                    <span className="font-normal text-slate-500 dark:text-outline">
                                      /{set.totalParticipants || 1}
                                    </span>
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Slim action buttons */}
                            <div className="mt-auto flex items-center gap-2 pt-0.5">
                              <button
                                type="button"
                                disabled={set.questionCount === 0}
                                onClick={() => setActivePracticeSetId(set.id)}
                                className="flex-1 h-9 px-3 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-45 text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                              >
                                {hasAttempted ? (
                                  <>
                                    <RotateCcw className="w-3.5 h-3.5" /> Reattempt
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-3.5 h-3.5 fill-current" /> Start Test
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => openLeaderboard(set.id)}
                                className="h-9 px-3 rounded-[10px] border border-slate-300 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                              >
                                <Trophy className="w-3.5 h-3.5 text-amber-500 dark:text-primary" />
                                <span>Leaderboard</span>
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>
          );
        })()}

        {/* MY ACCOUNT: ACCOUNT DETAILS & PURCHASE HISTORY ONLY */}
        {tab === 'profile' && (
          catalogLoading && !dashboard ? (
            <AppPreloader variant="profile" fullScreen={false} message="Loading account details..." />
          ) : (
          <div className="space-y-6 animate-surface-enter">
            {/* Account Details */}
            <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <StudentAvatar
                    name={student.name}
                    avatarUrl={avatarUrl}
                    size="lg"
                    className="ring-2 ring-[var(--brand-border)]"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-medium text-[var(--brand-text)]">
                      {brand.platformName} · Verified Telegram Account
                    </p>
                    <h1 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface truncate">{student.name}</h1>
                    <p className="text-xs font-mono text-slate-500 dark:text-outline truncate">
                      @{student.telegramUsername} · ID: {student.telegramId}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-center shrink-0">
                  {brand.supportBotUrl && (
                    <a
                      href={brand.supportBotUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="h-9 px-3.5 rounded-[12px] border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      Customer Support
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setStudentToken(null);
                      setStudent(null);
                    }}
                    className="h-9 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-medium transition-colors"
                  >
                    Switch Account
                  </button>
                </div>
              </div>
            </section>

            {/* Purchase History */}
            <section className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[var(--brand-text)]" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-on-surface">Purchase History</h2>
              </div>
              {orders.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-outline">No course purchases recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-outline-variant">
                  {orders.map((o) => {
                    const isSending = sendingReceiptId === o.id;
                    const isSent = Boolean(sentReceiptIds[o.id]);
                    const normStatus = normalizePaymentStatus(o.status);
                    const meta = getPaymentStatusMeta(normStatus);
                    const canResume =
                      normStatus === 'INITIATED' ||
                      normStatus === 'WAITING_FOR_PAYMENT' ||
                      normStatus === 'RECEIPT_RECEIVED';
                    const isVerified = normStatus === 'VERIFIED';
                    const isUnderVerification = normStatus === 'UNDER_VERIFICATION';
                    const toneClass =
                      meta.tone === 'success'
                        ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900'
                        : meta.tone === 'danger'
                          ? 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900'
                          : meta.tone === 'warning'
                            ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900'
                            : meta.tone === 'info'
                              ? 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-900'
                              : 'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-surface-high border-slate-200 dark:border-outline-variant';

                    return (
                      <div key={o.id} className="space-y-2.5 text-xs py-3.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="space-y-0.5 min-w-0">
                            <p className="font-medium text-sm text-slate-900 dark:text-on-surface truncate">
                              {o.courseName}{' '}
                              <span className="font-mono text-xs text-slate-500 dark:text-outline">· {o.orderCode}</span>
                            </p>
                            <p className="text-slate-500 dark:text-outline font-mono break-all">
                              {o.paymentGateway === 'razorpay'
                                ? `Razorpay · ${o.razorpayPaymentId || o.razorpayOrderId || 'Pending confirmation'}`
                                : `Ref: ${o.paymentReference || o.orderCode}${o.utrReference ? ` · UTR: ${o.utrReference}` : ' · UTR pending'}`}
                              {o.couponCode ? ` · Coupon ${o.couponCode}` : ''}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-outline font-mono">
                              {o.paidDate ? `${o.paidDate}${o.paidTime ? ` ${o.paidTime}` : ''}` : o.createdAt ? new Date(o.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''}
                              {o.refundReference ? ` · Refund Ref: ${o.refundReference}` : ''}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center shrink-0">
                            <span className="font-mono font-semibold tabular-nums text-sm text-slate-900 dark:text-on-surface">
                              ₹{o.finalAmount ?? o.expectedAmount}
                            </span>
                            <span className={`px-2 py-0.5 rounded-[6px] border text-[11px] font-semibold tracking-tight whitespace-nowrap ${toneClass}`}>
                              {meta.label}
                            </span>
                            {o.paymentGateway === 'razorpay' && !isVerified && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (normStatus === 'FAILED') {
                                    setActiveCheckoutCourseId(o.courseId);
                                    navigateToPath(buildMiniAppPath({ view: 'checkout', courseId: o.courseId }));
                                  } else {
                                    setActivePaymentOrderId(o.id);
                                    navigateToPath(buildMiniAppPath({ view: 'payment_status', orderId: o.id }));
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] font-semibold transition-colors"
                              >
                                {normStatus === 'FAILED' ? 'Retry Payment' : 'Check Status'}
                              </button>
                            )}
                            {o.paymentGateway !== 'razorpay' && canResume && (
                              <button
                                type="button"
                                onClick={() => openExistingOrderCheckout(o)}
                                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] font-semibold transition-colors"
                              >
                                {normStatus === 'RECEIPT_RECEIVED' ? 'Review & Submit' : 'Resume / Upload Receipt'}
                              </button>
                            )}
                            {isVerified && (
                              <>
                                <button
                                  type="button"
                                  disabled={isSending}
                                  onClick={() => sendReceiptToTelegram(o.id)}
                                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)] hover:opacity-90 font-semibold disabled:opacity-50 transition-all"
                                >
                                  {isSent ? <Check className="w-3.5 h-3.5" /> : <Send className="w-3 h-3" />}
                                  {isSending ? 'Sending...' : isSent ? 'Sent to Chat' : 'Send Receipt'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRefundOrder(o);
                                    setRefundReason('');
                                  }}
                                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[10px] border border-slate-300 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface font-medium transition-colors"
                                >
                                  Request Refund
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {isUnderVerification && (
                          <div className="p-3 rounded-[10px] border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/25 text-[11px] leading-relaxed text-amber-900 dark:text-amber-200">
                            {o.verificationMessage || UNDER_VERIFICATION_MESSAGE}
                          </div>
                        )}
                        {normStatus === 'REVIEW_REQUIRED' && o.reviewReason && (
                          <div className="p-2.5 rounded-[10px] border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 text-[11px] text-amber-900 dark:text-amber-200">
                            Note: {o.reviewReason}
                          </div>
                        )}
                        {normStatus === 'REFUND_REJECTED' && o.refundRejectedReason && (
                          <div className="p-2.5 rounded-[10px] border border-red-200 dark:border-red-900 bg-red-50/50 dark:bg-red-950/20 text-[11px] text-red-800 dark:text-red-300">
                            Refund Declined: {o.refundRejectedReason}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
          )
        )}
      </main>
      )}

      {/* UPI Checkout Modal (Pay Through UPI + Dynamic QR + Screenshot OCR + Under Verification) */}
      {checkout && (
        <UpiCheckoutModal
          brand={brand}
          checkout={checkout}
          onClose={() => setCheckout(null)}
          onSubmitted={async () => {
            await loadAll();
          }}
        />
      )}

      {/* Refund Request Modal */}
      {refundOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={submitRefundRequest}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">Request Refund</h3>
                <p className="text-xs text-slate-500 dark:text-outline font-mono mt-0.5">
                  {refundOrder.courseName} · {refundOrder.orderCode} · ₹{refundOrder.expectedAmount}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRefundOrder(null)}
                aria-label="Close refund dialog"
                className="w-8 h-8 rounded-[8px] border border-slate-200 dark:border-outline-variant inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-on-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label htmlFor="refund-reason-input" className="block text-xs font-medium mb-1.5 text-slate-700 dark:text-on-surface-variant">
                Reason for refund request
              </label>
              <textarea
                id="refund-reason-input"
                required
                minLength={5}
                maxLength={500}
                rows={3}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Explain briefly why you are requesting a refund..."
                className="w-full p-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundOrder(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={refundBusy}
                className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-50 text-[var(--brand-on-primary)] text-xs font-semibold"
              >
                {refundBusy ? 'Submitting...' : 'Submit Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sticky Course Action Bottom Bar (Buy Now / Go to Course / Free Enroll) */}
      {isStoreDetailOpen && selectedStoreCourse && (
        <div className="fixed bottom-0 left-0 right-0 z-40 px-4 py-3 bg-white/95 dark:bg-surface-low/95 backdrop-blur border-t border-slate-200 dark:border-outline-variant">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[11px] text-slate-500 dark:text-outline truncate">
                {selectedStoreCourse.hasAccess ? 'Enrolled & Active' : 'Course Price'}
              </p>
              <p className="font-mono text-lg font-bold text-slate-900 dark:text-on-surface tabular-nums">
                {selectedStoreCourse.hasAccess
                  ? 'Active'
                  : selectedStoreCourse.isFree
                    ? 'Free'
                    : `₹${selectedStoreCourse.priceInr}`}
              </p>
            </div>
            <button
              type="button"
              disabled={buyBusy}
              onClick={() => openCourse(selectedStoreCourse)}
              className="h-12 px-6 sm:px-8 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-55 text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors shadow-lg shadow-black/15 cursor-pointer"
            >
              {selectedStoreCourse.hasAccess ? (
                <>
                  <span>Go to Course</span>
                  <ChevronRight className="w-4 h-4" />
                </>
              ) : selectedStoreCourse.isFree ? (
                <span>{buyBusy ? 'Enrolling...' : 'Enroll Free'}</span>
              ) : (
                <span>Buy Now</span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Floating Official 1st Attempt Bottom Popup (reappears every time student enters a chapter) */}
      {isChapterPopupVisible && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-3 right-3 z-40 max-w-2xl mx-auto animate-toast-up"
        >
          <div className="relative overflow-hidden rounded-[16px] border border-[var(--brand-primary)]/45 bg-white/95 dark:bg-[#12212C]/95 backdrop-blur-md shadow-2xl shadow-black/25 dark:shadow-black/50 p-3.5 flex items-start gap-3">
            <div className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-[var(--brand-primary)]" />
            <div className="w-9 h-9 rounded-[11px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
              <Award className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0 flex-1 pr-1">
              <p className="font-display text-xs font-bold text-slate-900 dark:text-on-surface tracking-tight">
                Official 1st Attempt
              </p>
              <p className="text-[11px] leading-snug text-slate-600 dark:text-on-surface-variant mt-0.5">
                Your 1st submission counts for your official score &amp; leaderboard rank. Reattempts are for practice only.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowChapterNotice(false)}
              aria-label="Dismiss notice"
              className="w-7 h-7 rounded-full border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-slate-500 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface hover:border-slate-300 dark:hover:border-outline inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Floating Mobile Bottom Dock (hidden inside courses, course detail, MCQ exams, and leaderboard) */}
      {!hideBottomNav && (
        <StudentBottomNav
          activeTab={tab}
          onSelect={switchTab}
          enrolledCount={catalog.filter((c) => c.hasAccess).length}
        />
      )}
    </div>
  );
}
