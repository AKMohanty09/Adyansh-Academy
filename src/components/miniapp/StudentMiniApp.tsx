import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  BookOpen,
  ArrowLeft,
  Sun,
  Moon,
  ExternalLink,
  Trophy,
  ChevronDown,
  ChevronRight,
  FolderTree,
  RotateCcw,
  Receipt,
  Calendar,
  Clock,
  Search,
  X,
  Check,
  Send,
  MessageCircle,
  Award,
  FileText,
  Play,
  Target,
  CheckCircle2,
  Share2,
  Copy,
  Radio,
  Video,
} from 'lucide-react';
import { publicApi, setStudentToken, studentApi } from '../../lib/api';
import { SubjectIconTile } from '../SubjectIcon';
import { BrandLogo } from '../BrandLogo';
import { GlobalFooter } from '../GlobalFooter';
import { AppPreloader } from '../AppPreloader';
import { StudentAvatar } from '../StudentAvatar';
import { McqLeaderboardView } from '../McqLeaderboardView';
import { PracticeRoom } from './PracticeRoom';
import { AutoMarqueeTitle } from './AutoMarqueeTitle';
import { CourseDetailsPage } from './CourseDetailsPage';
import { StoreCourseCard } from './StoreCourseCard';
import { StudentBottomNav } from './StudentBottomNav';
import { CheckoutPage } from './CheckoutPage';
import { PaymentStatusView } from './PaymentStatusView';
import { GoalSelectionPage, type SelectedGoalInfo } from './GoalSelectionPage';
import { LiveClassroomPage } from '../classroom/LiveClassroomPage';
import { InAppPdfViewer } from '../classroom/InAppPdfViewer';
import { InAppVideoPlayer } from '../classroom/InAppVideoPlayer';
import { formatClassDateAndTime, formatRecordedVideoMeta } from '../../utils/liveClassroom';
import { computeExpiryVisuals } from '../../utils/expiry';
import {
  computeCourseDiscount,
  formatCoursePrice,
} from '../../utils/courseCard';
import { buildCourseSharePayload } from '../../utils/courseShare';
import { resolveMiniAppBackAction, useHardwareBackNavigation } from '../../utils/backNavigation';
import { toast } from '../../utils/toastStore';
import { navigateToPath } from '../../utils/legalRoutes';
import { buildMiniAppPath, parseAppRoute } from '../../utils/appRoutes';
import {
  getPaymentStatusMeta,
  isAdminVisiblePayment,
  normalizePaymentStatus,
} from '../../utils/upiReconciliation';
import type { Category, Chapter, Course, CourseTeacherPublic, McqSet, PaymentOrder, PublicBrandInfo, Student, Subcategory, Subject } from '../../shared/types';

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
  categoryName?: string;
  categoryIconUrl?: string;
  categoryBgColor?: string;
  categoryBgColorDark?: string;
  subcategoryName?: string;
  teachers?: CourseTeacherPublic[];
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

interface HierarchyLiveClass {
  id: string;
  courseId: string;
  subjectId: string;
  chapterId: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  scheduledDate: string;
  scheduledTime: string;
  scheduledAt: string;
  liveStatus: 'scheduled' | 'live' | 'ended' | 'cancelled';
  hostName: string;
  startedAt?: string;
  endedAt?: string;
}

interface HierarchyMaterial {
  id: string;
  courseId: string;
  subjectId: string;
  chapterId: string;
  title: string;
  description?: string;
  materialType: string;
  sourceType?: string;
  sizeBytes?: number;
  createdAt: string;
}

interface HierarchyRecordedVideo {
  id: string;
  liveClassId?: string | null;
  courseId: string;
  subjectId: string;
  chapterId: string;
  title: string;
  thumbnailUrl: string;
  videoProvider: string;
  classStartedAt: string;
  classEndedAt?: string;
  isPrimary: boolean;
}

interface HierarchyChapter extends Chapter {
  mcqSets: HierarchyMcqSet[];
  liveClasses?: HierarchyLiveClass[];
  materials?: HierarchyMaterial[];
  recordedVideos?: HierarchyRecordedVideo[];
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
  const [joiningGroupCourseId, setJoiningGroupCourseId] = useState('');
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
  const [activeLiveClassId, setActiveLiveClassId] = useState<string | null>(() => {
    const parsed = parseAppRoute(pathname, search);
    return parsed.kind === 'miniapp' && parsed.route.view === 'live_classroom' ? parsed.route.classId : null;
  });
  const [viewerPdf, setViewerPdf] = useState<HierarchyMaterial | null>(null);
  const [viewerVideo, setViewerVideo] = useState<HierarchyRecordedVideo | null>(null);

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
  const [goalPageOpen, setGoalPageOpen] = useState(false);
  const [homeCatalogShimmer, setHomeCatalogShimmer] = useState(false);
  const [goalIconFailed, setGoalIconFailed] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const goalLoadSeqRef = useRef(0);
  const homeShimmerSeqRef = useRef(0);
  const [selectedGoal, setSelectedGoal] = useState<SelectedGoalInfo | null>(() => {
    try {
      const saved = window.localStorage.getItem('adyansh_selected_goal');
      if (!saved) return null;
      const parsed = JSON.parse(saved) as SelectedGoalInfo;
      return parsed?.subcategoryId && parsed?.subcategoryName ? parsed : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    setGoalIconFailed(false);
  }, [selectedGoal?.categoryIconUrl]);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [selectedStoreCourseId, setSelectedStoreCourseId] = useState<string | null>(() => {
    const parsed = parseAppRoute(pathname, search);
    return parsed.kind === 'miniapp' && parsed.route.view === 'course_detail' ? parsed.route.courseId : null;
  });
  const [buyBusy, setBuyBusy] = useState(false);
  const [isCourseOverlayOpen, setIsCourseOverlayOpen] = useState(false);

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
      setActiveLiveClassId(null);
    } else if (r.view === 'courses') {
      setTab('courses');
      setSelectedStoreCourseId(null);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
      setActiveLiveClassId(null);
    } else if (r.view === 'account') {
      setTab('profile');
      setSelectedStoreCourseId(null);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
      setActiveLiveClassId(null);
    } else if (r.view === 'course_detail') {
      setTab('home');
      setSelectedStoreCourseId(r.courseId);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
      setActiveLiveClassId(null);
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
      setActiveLiveClassId(null);
    } else if (r.view === 'live_classroom') {
      setActiveLiveClassId(r.classId);
      setActiveCheckoutCourseId(null);
      setActivePaymentOrderId(null);
      setActivePracticeSetId(null);
      setActiveLeaderboardSetId(null);
    }
  }, [pathname, search]);
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [orders, setOrders] = useState<OrderRecord[]>([]);

  useEffect(() => {
    // Authenticate exclusively via verified Telegram WebApp initData
    const tg = (window as unknown as { Telegram?: { WebApp?: { initData?: string; ready?: () => void; expand?: () => void } } }).Telegram?.WebApp;
    if (tg?.initData) {
      tg.ready?.();
      tg.expand?.();
      publicApi
        .post<{ token: string; student: Student & { avatarProxyUrl?: string } }>(
          '/api/auth/student/telegram',
          { initData: tg.initData },
          { silent: true },
        )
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
    setCategoriesLoading(categories.length === 0);
    try {
      const [d, c, p, catRes] = await Promise.all([
        studentApi.get<typeof dashboard>('/api/student/dashboard'),
        studentApi.get<{ courses: CatalogCourse[] }>('/api/student/courses'),
        studentApi.get<{ orders: OrderRecord[] }>('/api/student/payments'),
        studentApi
          .get<{ categories: Category[]; subcategories: Subcategory[]; ok?: boolean }>('/api/student/categories')
          .then((res) => ({ ...res, ok: true }))
          .catch(() => ({ categories: [] as Category[], subcategories: [] as Subcategory[], ok: false })),
      ]);
      setDashboard(d);
      if (d?.avatarProxyUrl) {
        setAvatarUrl(d.avatarProxyUrl);
      }
      setCatalog(c.courses);
      setOrders(p.orders);
      if (catRes.ok) {
        setCategories(catRes.categories || []);
        setSubcategories(catRes.subcategories || []);
      }
      // Keep selectedGoal icon/color/name synced with latest category settings
      setSelectedGoal((prev) => {
        if (!prev || !catRes.ok) return prev;
        const freshSub = (catRes.subcategories || []).find((sc) => sc.id === prev.subcategoryId);
        const freshCat = (catRes.categories || []).find((ct) => ct.id === (freshSub?.categoryId || prev.categoryId));
        if (!freshSub || !freshCat) {
          if ((catRes.categories || []).length > 0) {
            try {
              window.localStorage.removeItem('adyansh_selected_goal');
            } catch {
              // ignore storage errors
            }
            return null;
          }
          return prev;
        }
        const updated: SelectedGoalInfo = {
          categoryId: freshCat.id,
          categoryName: freshCat.name,
          categoryIconUrl: freshCat.iconUrl || undefined,
          categoryBgColor: freshCat.bgColor || undefined,
          categoryBgColorDark: freshCat.bgColorDark || undefined,
          subcategoryId: freshSub.id,
          subcategoryName: freshSub.name,
        };
        try {
          window.localStorage.setItem('adyansh_selected_goal', JSON.stringify(updated));
        } catch {
          // ignore storage quota errors
        }
        return updated;
      });
    } finally {
      setCatalogLoading(false);
      setCategoriesLoading(false);
    }
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, [student, refreshSignal]);

  const openGoalPage = async () => {
    const seq = ++goalLoadSeqRef.current;
    setGoalPageOpen(true);
    setCategoriesLoading(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
    const startedAt = Date.now();
    try {
      const catRes = await studentApi
        .get<{ categories: Category[]; subcategories: Subcategory[] }>('/api/student/categories')
        .catch(() => null);
      if (catRes && seq === goalLoadSeqRef.current) {
        setCategories(catRes.categories || []);
        setSubcategories(catRes.subcategories || []);
      }
    } finally {
      const elapsed = Date.now() - startedAt;
      if (elapsed < 260) {
        await new Promise((r) => window.setTimeout(r, 260 - elapsed));
      }
      if (seq === goalLoadSeqRef.current) {
        setCategoriesLoading(false);
      }
    }
  };

  const refreshHomeCatalogWithShimmer = async () => {
    const seq = ++homeShimmerSeqRef.current;
    setHomeCatalogShimmer(true);
    const startedAt = Date.now();
    try {
      const c = await studentApi
        .get<{ courses: CatalogCourse[] }>('/api/student/courses')
        .catch(() => null);
      if (c && seq === homeShimmerSeqRef.current) {
        setCatalog(c.courses);
      }
    } finally {
      const elapsed = Date.now() - startedAt;
      if (elapsed < 260) {
        await new Promise((r) => window.setTimeout(r, 260 - elapsed));
      }
      if (seq === homeShimmerSeqRef.current) {
        setHomeCatalogShimmer(false);
      }
    }
  };

  const handleSelectGoal = (goal: SelectedGoalInfo) => {
    setSelectedGoal(goal);
    try {
      window.localStorage.setItem('adyansh_selected_goal', JSON.stringify(goal));
    } catch {
      // ignore storage errors
    }
    setGoalPageOpen(false);
    setSelectedStoreCourseId(null);
    setTab('home');
    navigateToPath(buildMiniAppPath({ view: 'home' }));
    window.scrollTo({ top: 0, behavior: 'auto' });
    void refreshHomeCatalogWithShimmer();
  };

  const handleBackFromGoalPage = () => {
    setGoalPageOpen(false);
    setSelectedStoreCourseId(null);
    setTab('home');
    navigateToPath(buildMiniAppPath({ view: 'home' }));
    window.scrollTo({ top: 0, behavior: 'auto' });
    void refreshHomeCatalogWithShimmer();
  };

  const selectedStoreCourse = useMemo(
    () => (selectedStoreCourseId ? catalog.find((c) => c.id === selectedStoreCourseId) || null : null),
    [selectedStoreCourseId, catalog],
  );

  // Reset share sheet when changing course or tab
  useEffect(() => {
    setShareSheetOpen(false);
    setLinkCopied(false);
  }, [selectedStoreCourse?.id, tab]);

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
    hasCheckoutModal: false,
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
    return <AppPreloader brand={brand} message="Loading..." />;
  }

  if (!student) {
    const botHandle = (brand.botUsername || '').replace(/^@/, '');
    const botUrl = botHandle ? `https://t.me/${botHandle}` : '';
    return (
      <div className="min-h-screen w-full bg-slate-100/80 dark:bg-surface-lowest">
        <div className="student-mobile-viewport min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex flex-col sm:border-x sm:border-slate-200/80 dark:sm:border-outline-variant/60 sm:shadow-[0_0_80px_-20px_rgba(15,23,42,0.14)] dark:sm:shadow-[0_0_90px_-10px_rgba(0,0,0,0.8)]">
          <header className="h-16 px-4 bg-white/95 dark:bg-surface-low/95 backdrop-blur border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <BrandLogo
                name={brand.platformName}
                logoUrl={brand.logoUrl}
                logoUrlLight={brand.logoUrlLight}
                logoUrlDark={brand.logoUrlDark}
                size="md"
              />
              <span className="font-display font-bold text-[15px] tracking-[-0.01em] truncate">{brand.platformName}</span>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0 transition-colors cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
          </header>

          <main className="flex-1 flex items-center justify-center p-4">
            <div className="w-full p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-5 text-center animate-surface-enter shadow-xs">
              <div className="mx-auto flex justify-center">
                <BrandLogo
                  name={brand.platformName}
                  logoUrl={brand.logoUrl}
                  logoUrlLight={brand.logoUrlLight}
                  logoUrlDark={brand.logoUrlDark}
                  size="lg"
                />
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
                <p className="text-sm text-slate-600 dark:text-on-surface-variant text-balance leading-relaxed">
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
          <GlobalFooter brand={brand} compact />
        </div>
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

  const openLiveClass = (classId: string) => {
    setViewerPdf(null);
    setViewerVideo(null);
    setActiveLiveClassId(classId);
    navigateToPath(buildMiniAppPath({ view: 'live_classroom', classId }));
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const exitLiveClass = () => {
    setActiveLiveClassId(null);
    navigateToPath(buildMiniAppPath({ view: 'courses' }));
  };

  const resetCourseDrilldown = () => {
    setHierarchy(null);
    setSelectedSubjectId(null);
    setSelectedChapterId(null);
    setShowChapterNotice(false);
    setActiveLeaderboardSetId(null);
    setActiveLiveClassId(null);
    setViewerPdf(null);
    setViewerVideo(null);
  };

  const switchTab = (nextTab: MiniTab) => {
    setActivePracticeSetId(null);
    setActivePracticeTitle('');
    setActiveLeaderboardSetId(null);
    setActiveLiveClassId(null);
    setViewerPdf(null);
    setViewerVideo(null);
    setActiveCheckoutCourseId(null);
    setActivePaymentOrderId(null);
    setSelectedStoreCourseId(null);
    setGoalPageOpen(false);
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
    if (miniAppBackAction === 'close_leaderboard') {
      exitLeaderboard();
    } else if (miniAppBackAction === 'content_back') {
      handleBack?.();
    } else if (miniAppBackAction === 'go_home') {
      switchTab('home');
    }
  };

  const isStoreDetailLoading = Boolean(
    tab === 'home' &&
      selectedStoreCourseId &&
      !selectedStoreCourse &&
      catalogLoading &&
      !activeCheckoutCourseId &&
      !activePaymentOrderId,
  );
  const isStoreDetailOpen = Boolean(
    tab === 'home' &&
      (selectedStoreCourse || isStoreDetailLoading) &&
      !activeCheckoutCourseId &&
      !activePaymentOrderId,
  );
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

  const joinCourseTelegramGroup = async (courseId: string, fallbackUrl?: string) => {
    setJoiningGroupCourseId(courseId);
    try {
      let targetUrl = '';
      try {
        const res = await studentApi.post<{ ok: boolean; inviteUrl?: string }>(
          `/api/student/courses/${encodeURIComponent(courseId)}/group-invite`,
          {},
        );
        targetUrl = res.inviteUrl || '';
      } catch (err) {
        if (fallbackUrl && /^https:\/\/t\.me\//i.test(fallbackUrl)) {
          targetUrl = fallbackUrl;
        } else {
          throw err;
        }
      }
      if (!targetUrl) {
        throw new Error('Group join link is not available right now. Please contact support.');
      }
      const tgWebApp = (
        window as unknown as {
          Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } };
        }
      ).Telegram?.WebApp;
      if (tgWebApp?.openTelegramLink && /^https:\/\/t\.me\//i.test(targetUrl)) {
        tgWebApp.openTelegramLink(targetUrl);
      } else {
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to open Telegram group.');
    } finally {
      setJoiningGroupCourseId('');
    }
  };

  if (goalPageOpen) {
    return (
      <GoalSelectionPage
        categories={categories}
        subcategories={subcategories}
        loading={categoriesLoading}
        theme={theme}
        onToggleTheme={onToggleTheme}
        selectedSubcategoryId={selectedGoal?.subcategoryId}
        onSelectSubcategory={handleSelectGoal}
        onBack={handleBackFromGoalPage}
      />
    );
  }

  if (activeLiveClassId) {
    return (
      <LiveClassroomPage
        classId={activeLiveClassId}
        role="student"
        refreshSignal={refreshSignal}
        onBack={exitLiveClass}
      />
    );
  }

  return (
    <div className="min-h-screen w-full bg-slate-100/80 dark:bg-surface-lowest">
      <div className={`student-mobile-viewport min-h-screen overflow-x-clip bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface sm:border-x sm:border-slate-200/80 dark:sm:border-outline-variant/60 sm:shadow-[0_0_80px_-20px_rgba(15,23,42,0.14)] dark:sm:shadow-[0_0_90px_-10px_rgba(0,0,0,0.8)] ${activePaymentOrderId ? 'pb-0' : isStoreDetailOpen ? 'pb-28' : isChapterPopupVisible ? 'pb-28' : hideBottomNav ? 'pb-6' : 'pb-28'}`}>
      {!activeLeaderboardSetId && !activePaymentOrderId && !isStoreDetailOpen && (
        <header className="sticky top-0 z-30 h-16 px-3.5 bg-white/95 dark:bg-surface-low/95 backdrop-blur border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {handleBack ? (
              <button
                type="button"
                onClick={handleBack}
                aria-label="Go back"
                className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <BrandLogo
                name={brand.platformName}
                logoUrl={brand.logoUrl}
                logoUrlLight={brand.logoUrlLight}
                logoUrlDark={brand.logoUrlDark}
                size="md"
              />
            )}
            {isStoreDetailOpen ? (
              <AutoMarqueeTitle
                text={headerTitle}
                className="font-display font-bold text-[15px] tracking-[-0.01em] text-slate-900 dark:text-on-surface"
              />
            ) : (
              <span className="font-display font-bold text-[15px] tracking-[-0.01em] truncate">{headerTitle}</span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isStoreDetailOpen && selectedStoreCourse ? (
              <button
                type="button"
                onClick={() => {
                  setLinkCopied(false);
                  setShareSheetOpen(true);
                }}
                aria-label="Share course"
                className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-slate-800 dark:text-on-surface transition-colors cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
              </button>
            ) : (
              <>
                {tab === 'home' && !activePracticeSetId && !activeCheckoutCourseId && (
                  <button
                    type="button"
                    onClick={() => void openGoalPage()}
                    aria-label={selectedGoal ? `Change exam goal from ${selectedGoal.subcategoryName}` : 'Select exam goal'}
                    className="h-10 pl-1 pr-2 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-container hover:border-[var(--brand-primary)] inline-flex items-center gap-1.5 max-w-[164px] transition-colors cursor-pointer"
                  >
                    <span
                      style={{
                        ['--tint-light' as string]: selectedGoal?.categoryBgColor || '#E0F2FE',
                        ['--tint-dark' as string]: selectedGoal?.categoryBgColorDark || '#CBE7F8',
                        ['--tint-border-light' as string]: 'rgba(15,23,42,0.08)',
                        ['--tint-border-dark' as string]: 'rgba(255,255,255,0.14)',
                      }}
                      className="theme-tint-surface w-8 h-8 rounded-[8px] border shrink-0 flex items-center justify-center overflow-hidden p-0.5"
                    >
                      {selectedGoal?.categoryIconUrl && !goalIconFailed ? (
                        <img
                          src={selectedGoal.categoryIconUrl}
                          alt=""
                          onError={() => setGoalIconFailed(true)}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <FolderTree className="w-4 h-4 text-slate-700" />
                      )}
                    </span>
                    <span className="text-[11.5px] sm:text-xs font-bold text-slate-800 dark:text-on-surface truncate">
                      {selectedGoal?.subcategoryName || 'Select Exam'}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-outline shrink-0" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label="Toggle theme"
                  className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high transition-colors cursor-pointer"
                >
                  {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                </button>
              </>
            )}
          </div>
        </header>
      )}

      {activeLeaderboardSetId ? (
        <main className="w-full p-0">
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
        <main className="min-h-screen w-full flex items-center justify-center px-4 py-6">
          <PaymentStatusView
            orderId={activePaymentOrderId}
            brand={brand}
            onVerifiedRefresh={loadAll}
            onGoToMyCourses={async () => {
              await loadAll();
              switchTab('courses');
            }}
            onStartLearning={async (courseId) => {
              await loadAll();
              const found = catalog.find((c) => c.id === courseId);
              if (found) {
                setActivePaymentOrderId(null);
                void openCourse({ ...found, hasAccess: true });
              } else {
                setActivePaymentOrderId(null);
                switchTab('courses');
              }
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
        <main className="w-full p-4">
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

      <main className={isStoreDetailOpen ? 'w-full p-0' : 'w-full p-4 space-y-5'}>
        {/* HOME: COURSE STOREFRONT & COURSE DETAIL PAGE */}
        {tab === 'home' && !selectedStoreCourse && !isStoreDetailLoading && (() => {
          const buyableCourses = catalog.filter((c) => !c.hasAccess);
          const goalFiltered = selectedGoal
            ? buyableCourses.filter((c) => c.subcategoryId === selectedGoal.subcategoryId)
            : buyableCourses;
          const q = storeSearch.trim().toLowerCase();
          const filteredCourses = goalFiltered
            .filter((c) => {
              if (!q) return true;
              return (
                c.name.toLowerCase().includes(q) ||
                (c.courseIsFor || '').toLowerCase().includes(q) ||
                (c.subcategoryName || '').toLowerCase().includes(q) ||
                (c.description || '').toLowerCase().includes(q)
              );
            })
            .slice()
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

          return (
            <div className="space-y-4 animate-surface-enter">
              {/* Search Bar directly below header (Filter button removed per request) */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={storeSearch}
                  onChange={(e) => setStoreSearch(e.target.value)}
                  placeholder={selectedGoal ? `Search ${selectedGoal.subcategoryName} courses...` : 'Search courses...'}
                  aria-label="Search courses"
                  className="w-full h-11 pl-10 pr-9 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-sm text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
                />
                {storeSearch && (
                  <button
                    type="button"
                    onClick={() => setStoreSearch('')}
                    aria-label="Clear search"
                    className="h-7 w-7 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-on-surface absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {catalogLoading || homeCatalogShimmer ? (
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
                    className="h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    Open My Courses
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              ) : filteredCourses.length === 0 ? (
                <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
                  <p className="text-sm font-medium text-slate-900 dark:text-on-surface">
                    {selectedGoal && !storeSearch.trim()
                      ? `No courses available under ${selectedGoal.subcategoryName} yet`
                      : 'No matching courses found'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {storeSearch && (
                      <button
                        type="button"
                        onClick={() => setStoreSearch('')}
                        className="h-9 px-3.5 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-medium hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                      >
                        Clear Search
                      </button>
                    )}
                    {selectedGoal && (
                      <button
                        type="button"
                        onClick={() => void openGoalPage()}
                        className="h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                      >
                        Change Exam Goal
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 items-start">
                  {filteredCourses.map((c) => (
                    <StoreCourseCard
                      key={c.id}
                      course={c}
                      academyName={brand.platformName}
                      onSelect={(courseId) => {
                        setSelectedStoreCourseId(courseId);
                        setOpenFaqId(null);
                        navigateToPath(buildMiniAppPath({ view: 'course_detail', courseId }));
                        window.scrollTo({ top: 0, behavior: 'auto' });
                      }}
                      onBuy={() => {
                        void openCourse(c);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* HOME: COURSE DETAIL PAGE (Bottom nav replaced by sticky Buy Now bar) */}
        {tab === 'home' && isStoreDetailLoading && (
          <AppPreloader
            variant="course_details"
            fullScreen={false}
            message="Loading course details..."
          />
        )}
        {tab === 'home' && selectedStoreCourse && (
          <CourseDetailsPage
            course={selectedStoreCourse}
            clockNowMs={clockNowMs}
            openFaqId={openFaqId}
            onToggleFaq={setOpenFaqId}
            onBack={handleBack || undefined}
            onShare={() => {
              setLinkCopied(false);
              setShareSheetOpen(true);
            }}
            onOverlayOpenChange={setIsCourseOverlayOpen}
          />
        )}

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
                <div className="grid grid-cols-1 gap-3.5">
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
                        className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-slate-300 dark:hover:border-outline p-3 flex items-center gap-3 transition-colors cursor-pointer"
                      >
                        <div className="w-[116px] aspect-[2/1] rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-high overflow-hidden shrink-0">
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
                              className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums whitespace-nowrap border"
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
                <section className="space-y-4">
                  {hierarchy.community && (
                    <div className="p-4 rounded-[16px] border border-[var(--brand-border)] bg-[var(--brand-soft)]/50 dark:bg-surface-container flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] flex items-center justify-center shrink-0">
                          <MessageCircle className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate">
                            {hierarchy.community.groupName}
                          </p>
                          <p className="text-[11.5px] text-slate-600 dark:text-on-surface-variant truncate">
                            {hierarchy.community.membershipStatus === 'active'
                              ? 'You are verified inside the official Telegram group.'
                              : 'Join the official course Telegram group for schedules & updates.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={joiningGroupCourseId === hierarchy.course.id}
                        onClick={() =>
                          joinCourseTelegramGroup(hierarchy.course.id, hierarchy.community?.inviteUrl)
                        }
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {joiningGroupCourseId === hierarchy.course.id ? 'Opening...' : 'Join Group'}
                      </button>
                    </div>
                  )}

                  {hierarchy.subjects.length === 0 ? (
                    <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
                      No subjects added to this course yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3">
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
                            <SubjectIconTile icon={sub.icon} size="md" alt={sub.name} />
                            <div className="min-w-0">
                              <p className="font-display text-base font-semibold text-slate-900 dark:text-on-surface truncate">{sub.name}</p>
                              <p className="text-xs font-medium text-slate-500 dark:text-outline tabular-nums mt-0.5">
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
                            <span className="w-9 h-9 rounded-[10px] bg-slate-100 dark:bg-surface-high text-slate-700 dark:text-on-surface font-display text-sm font-bold flex items-center justify-center shrink-0 tabular-nums">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="font-display text-sm font-semibold text-slate-900 dark:text-on-surface truncate">{ch.name}</p>
                              <p className="text-xs font-medium text-slate-500 dark:text-outline tabular-nums mt-0.5 truncate">
                                {[
                                  (ch.liveClasses?.length || 0) > 0
                                    ? `${ch.liveClasses!.length} live`
                                    : null,
                                  (ch.recordedVideos?.length || 0) > 0
                                    ? `${ch.recordedVideos!.length} ${ch.recordedVideos!.length === 1 ? 'video' : 'videos'}`
                                    : null,
                                  (ch.materials?.length || 0) > 0
                                    ? `${ch.materials!.length} ${ch.materials!.length === 1 ? 'PDF' : 'PDFs'}`
                                    : null,
                                  `${ch.mcqSets.length} MCQ ${ch.mcqSets.length === 1 ? 'set' : 'sets'}`,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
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

              {/* LEVEL 3: LIVE CLASSES, PDFs, RECORDED VIDEOS & SLIM MCQ SET CARDS */}
              {activeSubject && activeChapter && (
                <div className="space-y-5">
                  {/* Live Classes */}
                  {(activeChapter.liveClasses?.length || 0) > 0 && (
                    <section className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <Radio className="w-4 h-4 text-[var(--brand-text)]" />
                        <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                          Live Classes
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 gap-3">
                        {activeChapter.liveClasses!.map((lc) => {
                          const { dateLabel, timeLabel } = formatClassDateAndTime(lc.startedAt || lc.scheduledAt);
                          const isLive = lc.liveStatus === 'live';
                          const isEnded = lc.liveStatus === 'ended';
                          return (
                            <article
                              key={lc.id}
                              className="p-3 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex gap-3 items-start"
                            >
                              <div className="w-24 aspect-video rounded-[10px] overflow-hidden bg-slate-100 dark:bg-surface-high shrink-0 relative border border-slate-200/70 dark:border-outline-variant">
                                {lc.thumbnailUrl ? (
                                  <img src={lc.thumbnailUrl} alt={lc.title} className="w-full h-full object-cover" />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-outline">
                                    <Radio className="w-5 h-5" />
                                  </div>
                                )}
                                {isLive && (
                                  <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded-[5px] bg-red-600 text-white text-[9.5px] font-bold inline-flex items-center gap-1">
                                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                                    LIVE
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <p className="font-display text-[13.5px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                                  {lc.title}
                                </p>
                                <p className="text-[11px] font-medium text-slate-500 dark:text-outline truncate">
                                  By {lc.hostName}
                                </p>
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-outline tabular-nums">
                                  <span className="inline-flex items-center gap-1">
                                    <Calendar className="w-3 h-3" /> {dateLabel}
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3" /> {timeLabel}
                                  </span>
                                </div>
                                <div className="pt-0.5 flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openLiveClass(lc.id)}
                                    className={`h-8 px-3 rounded-[9px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                      isLive
                                        ? 'bg-red-600 hover:bg-red-700 text-white'
                                        : isEnded
                                          ? 'border border-slate-300 dark:border-outline-variant text-slate-700 dark:text-on-surface hover:bg-slate-50 dark:hover:bg-surface-high'
                                          : 'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)]'
                                    }`}
                                  >
                                    <Radio className="w-3.5 h-3.5" />
                                    {isLive ? 'Join Live Class' : isEnded ? 'View Class Summary' : 'Open Classroom'}
                                  </button>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Recorded Videos (Auto AWS S3 Live Recordings + Standalone Direct Lectures) */}
                  {(activeChapter.recordedVideos?.length || 0) > 0 && (
                    <section className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <Video className="w-4 h-4 text-[var(--brand-text)]" />
                        <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                          Recorded Videos
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 gap-3">
                        {activeChapter.recordedVideos!.map((rv) => {
                          const meta = formatRecordedVideoMeta(rv);
                          return (
                            <button
                              key={rv.id}
                              type="button"
                              onClick={() => setViewerVideo(rv)}
                              className="w-full p-3 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-[var(--brand-primary)] text-left flex gap-3 items-center transition-colors cursor-pointer"
                            >
                              <div className="w-24 aspect-video rounded-[10px] overflow-hidden bg-slate-900 shrink-0 relative border border-slate-200/70 dark:border-outline-variant">
                                {rv.thumbnailUrl ? (
                                  <img src={rv.thumbnailUrl} alt={rv.title} className="w-full h-full object-cover opacity-90" />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-white/60">
                                    <Video className="w-5 h-5" />
                                  </div>
                                )}
                                <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                                  <span className="w-7 h-7 rounded-full bg-[var(--brand-primary)] text-[var(--brand-on-primary)] flex items-center justify-center">
                                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                                  </span>
                                </span>
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="font-display text-[13.5px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                                  {rv.title}
                                </p>
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-outline tabular-nums">
                                  <span className="inline-flex items-center gap-1">
                                    <Calendar className="w-3 h-3" /> {meta.dateLabel}
                                  </span>
                                  {meta.timeLabel && (
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="w-3 h-3" /> {meta.timeLabel}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Study PDFs (Private AWS S3 proxy viewer) */}
                  {(activeChapter.materials?.length || 0) > 0 && (
                    <section className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[var(--brand-text)]" />
                        <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                          Study PDFs
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5">
                        {activeChapter.materials!.map((mat) => (
                          <div
                            key={mat.id}
                            className="p-3 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-10 h-10 rounded-[10px] bg-red-500/12 border border-red-500/25 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                                <FileText className="w-4.5 h-4.5" />
                              </span>
                              <div className="min-w-0">
                                <p className="font-display text-[13px] font-semibold text-slate-900 dark:text-on-surface truncate">
                                  {mat.title}
                                </p>
                                {mat.description && (
                                  <p className="text-[11px] text-slate-500 dark:text-outline truncate">
                                    {mat.description}
                                  </p>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setViewerPdf(mat)}
                              className="h-8 px-3 rounded-[9px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] text-xs font-semibold shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
                            >
                              Open PDF
                            </button>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* MCQ Practice Sets */}
                  <section className="space-y-2.5">
                    {((activeChapter.liveClasses?.length || 0) > 0 ||
                      (activeChapter.recordedVideos?.length || 0) > 0 ||
                      (activeChapter.materials?.length || 0) > 0) && (
                      <div className="flex items-center gap-2">
                        <Target className="w-4 h-4 text-[var(--brand-text)]" />
                        <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                          MCQ Sets
                        </h3>
                      </div>
                    )}
                    {activeChapter.mcqSets.length === 0 ? (
                      (activeChapter.liveClasses?.length || 0) === 0 &&
                      (activeChapter.recordedVideos?.length || 0) === 0 &&
                      (activeChapter.materials?.length || 0) === 0 ? (
                        <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
                          No content published in this chapter yet.
                        </div>
                      ) : (
                        <div className="p-5 rounded-[14px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
                          No MCQ sets published in this chapter yet.
                        </div>
                      )
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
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
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-[6px] bg-slate-100 dark:bg-surface-high text-slate-600 dark:text-on-surface-variant shrink-0 tabular-nums"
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
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-medium tabular-nums text-slate-600 dark:text-on-surface-variant">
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
                                <div className="px-2.5 py-1.5 rounded-[10px] bg-[var(--brand-soft)] border border-[var(--brand-border)] flex items-center justify-between gap-2 text-[11.5px] font-medium tabular-nums">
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
                </div>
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
            <section className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
              <div className="flex flex-col gap-3.5">
                <div className="flex items-center gap-3.5 min-w-0">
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
                    <h1 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface truncate">{student.name}</h1>
                    <p className="text-xs font-medium text-slate-500 dark:text-outline truncate">
                      @{student.telegramUsername} · ID: {student.telegramId}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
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
              {(() => {
                const visibleOrders = orders.filter((o) => isAdminVisiblePayment(o));
                if (visibleOrders.length === 0) {
                  return <p className="text-xs text-slate-500 dark:text-outline">No verified course purchases yet.</p>;
                }
                return (
                <div className="divide-y divide-slate-100 dark:divide-outline-variant">
                  {visibleOrders.map((o) => {
                    const isSending = sendingReceiptId === o.id;
                    const isSent = Boolean(sentReceiptIds[o.id]);
                    const normStatus = normalizePaymentStatus(o.status);
                    const meta = getPaymentStatusMeta(normStatus);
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
                              : 'text-slate-700 dark:text-on-surface-variant bg-slate-100 dark:bg-surface-high border-slate-200 dark:border-outline-variant';

                    return (
                      <div key={o.id} className="space-y-2.5 text-xs py-3.5">
                        <div className="flex flex-col gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <p className="font-medium text-sm text-slate-900 dark:text-on-surface truncate">
                              {o.courseName}{' '}
                              <span className="text-xs font-medium text-slate-500 dark:text-outline tabular-nums">· {o.orderCode}</span>
                            </p>
                            <p className="text-slate-500 dark:text-outline break-all">
                              {o.paymentGateway === 'free'
                                ? 'Free Enrollment'
                                : o.paymentGateway === 'coupon_100'
                                  ? `100% Discount${o.couponCode ? ` · ${o.couponCode}` : ''}`
                                  : `Razorpay · ${o.razorpayPaymentId || o.razorpayOrderId || 'Pending confirmation'}`}
                              {o.couponCode && o.paymentGateway !== 'coupon_100' ? ` · Coupon ${o.couponCode}` : ''}
                            </p>
                            <p className="text-[11.5px] text-slate-500 dark:text-outline tabular-nums">
                              {o.paidDate ? `${o.paidDate}${o.paidTime ? ` ${o.paidTime}` : ''}` : o.createdAt ? new Date(o.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display font-bold tabular-nums text-sm text-slate-900 dark:text-on-surface">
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
                            {isVerified && (
                              <button
                                type="button"
                                disabled={isSending}
                                onClick={() => sendReceiptToTelegram(o.id)}
                                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)] hover:opacity-90 font-semibold disabled:opacity-50 transition-all"
                              >
                                {isSent ? <Check className="w-3.5 h-3.5" /> : <Send className="w-3 h-3" />}
                                {isSending ? 'Sending...' : isSent ? 'Sent to Chat' : 'Send Receipt'}
                              </button>
                            )}
                          </div>
                        </div>

                        {isUnderVerification && (
                          <div className="p-3 rounded-[10px] border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/25 text-[11px] leading-relaxed text-amber-900 dark:text-amber-200">
                            {o.verificationMessage || 'Payment confirmation is pending from Razorpay. Your course will unlock automatically once capture is verified.'}
                          </div>
                        )}
                        {normStatus === 'REVIEW_REQUIRED' && o.reviewReason && (
                          <div className="p-2.5 rounded-[10px] border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 text-[11px] text-amber-900 dark:text-amber-200">
                            Note: {o.reviewReason}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                );
              })()}
            </section>
          </div>
          )
        )}
      </main>
      )}

      {/* Share Course Sheet (WhatsApp / Telegram / Copy Link / Native Share) */}
      {shareSheetOpen && selectedStoreCourse && (() => {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        const payload = buildCourseSharePayload(selectedStoreCourse, brand.platformName, origin);
        const discount = computeCourseDiscount(
          selectedStoreCourse.isFree,
          selectedStoreCourse.priceInr,
          selectedStoreCourse.originalPriceInr,
        );

        const copyShareText = async () => {
          try {
            await navigator.clipboard.writeText(payload.text);
            setLinkCopied(true);
            toast.success('Course details & link copied.');
          } catch {
            toast.error('Could not copy link. Please copy manually.');
          }
        };

        const triggerNativeShare = async () => {
          if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
              await navigator.share({
                title: payload.title,
                text: payload.text,
                url: payload.url,
              });
              setShareSheetOpen(false);
            } catch {
              // User cancelled share dialog
            }
          } else {
            await copyShareText();
          }
        };

        return (
          <div
            onClick={() => setShareSheetOpen(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 backdrop-blur-xs"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Share course"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[430px] rounded-t-[24px] border-t border-x border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl animate-teacher-sheet-up"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                    Share Course
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-outline truncate mt-0.5">
                    Includes preview image, title, price &amp; link
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShareSheetOpen(false)}
                  aria-label="Close share dialog"
                  className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant inline-flex items-center justify-center text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Preview Card */}
              <div className="p-2.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high/60 flex items-center gap-3">
                <div className="w-24 aspect-[2/1] rounded-[9px] overflow-hidden bg-surface-lowest shrink-0">
                  {selectedStoreCourse.thumbnailUrl ? (
                    <img
                      src={selectedStoreCourse.thumbnailUrl}
                      alt={selectedStoreCourse.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-outline">
                      <BookOpen className="w-5 h-5" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface line-clamp-1">
                    {selectedStoreCourse.name}
                  </p>
                  <p className="text-xs font-semibold text-slate-700 dark:text-on-surface-variant tabular-nums">
                    {formatCoursePrice(selectedStoreCourse.isFree, selectedStoreCourse.priceInr)}
                    {discount.hasDiscount && discount.originalPrice !== null && (
                      <span className="ml-1.5 text-slate-400 dark:text-outline line-through font-normal">
                        {formatCoursePrice(false, discount.originalPrice)}
                      </span>
                    )}
                    {discount.hasDiscount && (
                      <span className="ml-1.5 text-emerald-700 dark:text-success">
                        {discount.discountPercent}% OFF
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2">
                <a
                  href={payload.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-11 px-4 rounded-[12px] bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  Share on WhatsApp
                </a>
                <a
                  href={payload.telegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-11 px-4 rounded-[12px] bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Send className="w-4 h-4" />
                  Share on Telegram
                </a>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={copyShareText}
                    className="h-11 px-3 rounded-[12px] border border-slate-300 dark:border-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high text-slate-800 dark:text-on-surface text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {linkCopied ? <Check className="w-4 h-4 text-emerald-500 dark:text-success" /> : <Copy className="w-4 h-4" />}
                    {linkCopied ? 'Copied' : 'Copy Details'}
                  </button>
                  <button
                    type="button"
                    onClick={triggerNativeShare}
                    className="h-11 px-3 rounded-[12px] border border-slate-300 dark:border-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high text-slate-800 dark:text-on-surface text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4" />
                    More Apps
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Sticky Course Action Bottom Bar (hidden whenever teacher profile overlay is open) */}
      {isStoreDetailOpen && selectedStoreCourse && !isCourseOverlayOpen && (() => {
        const discount = computeCourseDiscount(
          selectedStoreCourse.isFree,
          selectedStoreCourse.priceInr,
          selectedStoreCourse.originalPriceInr,
        );
        const priceLabel = selectedStoreCourse.hasAccess
          ? 'Active'
          : formatCoursePrice(selectedStoreCourse.isFree, selectedStoreCourse.priceInr);
        const mrpLabel =
          !selectedStoreCourse.hasAccess && discount.hasDiscount && discount.originalPrice !== null
            ? formatCoursePrice(false, discount.originalPrice)
            : null;

        return (
          <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[430px] z-40 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white/95 dark:bg-surface-lowest/95 backdrop-blur border-t border-slate-200 dark:border-outline-variant">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 shrink-0">
                <div className="flex items-baseline gap-2 leading-none">
                  <span className="font-display text-[20px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums tracking-[-0.02em]">
                    {priceLabel}
                  </span>
                  {mrpLabel && (
                    <span className="text-[13px] font-medium text-slate-400 dark:text-outline line-through tabular-nums">
                      {mrpLabel}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 pt-1 border-t-2 border-dotted border-slate-300 dark:border-surface-variant">
                  {selectedStoreCourse.hasAccess ? (
                    <p className="text-[12px] font-bold text-emerald-700 dark:text-success">
                      Enrolled &amp; Active
                    </p>
                  ) : discount.hasDiscount ? (
                    <p className="text-[12.5px] font-bold text-emerald-700 dark:text-success tabular-nums">
                      {discount.discountPercent}% OFF
                    </p>
                  ) : (
                    <p className="text-[12px] font-semibold text-slate-500 dark:text-outline">
                      {selectedStoreCourse.isFree ? 'Free Access' : 'Full Access'}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={buyBusy}
                onClick={() => openCourse(selectedStoreCourse)}
                className="flex-1 max-w-[62%] h-12 px-5 rounded-[14px] bg-slate-900 hover:bg-slate-800 text-white dark:bg-[var(--app-cta-bg)] dark:hover:bg-[var(--app-cta-hover)] dark:text-[var(--app-cta-text)] disabled:opacity-55 text-[15px] font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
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
        );
      })()}

      {/* Floating Official 1st Attempt Bottom Popup (reappears every time student enters a chapter) */}
      {isChapterPopupVisible && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-[406px] z-40 animate-toast-up"
        >
          <div className="relative overflow-hidden rounded-[16px] border border-[var(--brand-primary)]/45 bg-white/95 dark:bg-surface-container/95 backdrop-blur-md shadow-2xl shadow-black/25 dark:shadow-black/60 p-3.5 flex items-start gap-3">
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
        />
      )}

      {/* In-App Private AWS S3 PDF Reader */}
      {viewerPdf && (
        <InAppPdfViewer
          materialId={viewerPdf.id}
          title={viewerPdf.title}
          role="student"
          watermarkText={`${student.name} • ID ${student.telegramId}`}
          onClose={() => setViewerPdf(null)}
        />
      )}

      {/* In-App Recorded Video Player */}
      {viewerVideo && (
        <InAppVideoPlayer
          recordingId={viewerVideo.id}
          liveClassId={viewerVideo.liveClassId}
          title={viewerVideo.title}
          classStartedAt={viewerVideo.classStartedAt}
          classEndedAt={viewerVideo.classEndedAt}
          role="student"
          onClose={() => setViewerVideo(null)}
        />
      )}
      </div>
    </div>
  );
}
