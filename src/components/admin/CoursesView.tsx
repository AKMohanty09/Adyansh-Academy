import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Bell,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  FolderOpen,
  ImagePlus,
  Layers,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { uploadImageFileToDatabase } from '../../utils/mediaUpload';
import { AppPreloader } from '../AppPreloader';
import { ActionSpinner } from '../ActionLoaderViewport';
import { SubjectIconPicker, SubjectIconTile } from '../SubjectIcon';
import { DEFAULT_SUBJECT_ICON_PATH, UNIFORM_SUBJECT_ICON_BG } from '../../utils/subjectIcons';
import { McqLeaderboardView } from '../McqLeaderboardView';
import { McqManagerView } from './McqManagerView';
import { CustomSelect } from '../CustomSelect';
import { CalendarPicker } from '../DateTimePickers';
import { RichCourseHtmlEditor } from './RichCourseHtmlEditor';
import { DEFAULT_MCQ_PUBLISH_TEMPLATE } from '../../utils/mcqNotification';
import {
  computeCourseDiscount,
  formatCoursePrice,
  normalizeCourseTeacherIds,
} from '../../utils/courseCard';
import { resolveTeacherColors } from '../../utils/teacherColors';
import { stripCourseHtmlToText } from '../../utils/courseHtml';
import type { AdminHeaderOverride } from './AdminLayout';
import type {
  Category,
  Chapter,
  Course,
  CourseEnrollment,
  McqSet,
  Question,
  Subcategory,
  Subject,
  TeacherPublicInfo,
} from '../../shared/types';

interface CurriculumData {
  courses: Course[];
  subjects: Subject[];
  chapters: Chapter[];
  mcqSets: McqSet[];
  questions: Question[];
  enrollments: CourseEnrollment[];
  categories?: Category[];
  subcategories?: Subcategory[];
  teachers?: TeacherPublicInfo[];
  mcqPublishMessageTemplate?: string;
}

interface CoursesViewProps {
  onOpenSetQuestions?: (mcqSetId: string) => void;
  refreshSignal?: number;
  onHeaderChange?: (override: AdminHeaderOverride | null) => void;
}

const THUMBNAIL_PRESETS = [
  { label: 'Mathematics', url: '/src/assets/images/course_cds_math_1797940112630.jpg' },
  { label: 'Polity & Law', url: '/src/assets/images/course_indian_polity_1797940112138.jpg' },
  { label: 'Defence', url: '/src/assets/images/course_nda_prep_1797940112381.jpg' },
  { label: 'Foundation', url: '/src/assets/images/course_afcat_prep_1797940114283.jpg' },
];

const THEME_INPUT_CLS =
  'w-full px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]';

export function CoursesView({
  onOpenSetQuestions,
  refreshSignal = 0,
  onHeaderChange,
}: CoursesViewProps) {
  const [data, setData] = useState<CurriculumData | null>(null);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const [activeLeaderboardSetId, setActiveLeaderboardSetId] = useState('');
  const [editingQuestionsSetId, setEditingQuestionsSetId] = useState('');
  const onHeaderChangeRef = useRef(onHeaderChange);
  onHeaderChangeRef.current = onHeaderChange;

  // Course Create / Edit Dedicated Page
  const [coursePageMode, setCoursePageMode] = useState<'create' | 'edit' | null>(null);
  const [savingCourse, setSavingCourse] = useState(false);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [courseForm, setCourseForm] = useState({
    id: '',
    name: '',
    description: '',
    thumbnailUrl: '',
    courseIsFor: '',
    faqs: [] as Array<{ id: string; question: string; answer: string }>,
    isFree: false,
    originalPriceInr: '' as string | number,
    priceInr: 999,
    offerBannerHeading: '',
    offerBannerSubheading: '',
    validityDays: 180,
    startDate: '',
    endDate: '',
    status: 'published' as Course['status'],
    categoryId: '',
    subcategoryId: '',
    assignedTeacherId: '',
    teacherIds: [] as string[],
    enableGroupSetup: false,
    groupName: '',
    groupDescription: '',
    groupPhotoUrl: '',
    groupWelcomeMessage: 'Welcome to the official course group! Live quizzes and announcements will be shared here.',
    strictEnrollmentGuard: true,
    chatLocked: false,
    protectContent: false,
    autoRemoveOnExpiry: true,
  });

  // Subject Create / Edit Modal Overlay
  const [subjectModalMode, setSubjectModalMode] = useState<'create' | 'edit' | null>(null);
  const [subjectForm, setSubjectForm] = useState({ id: '', name: '', icon: DEFAULT_SUBJECT_ICON_PATH, iconBgColor: UNIFORM_SUBJECT_ICON_BG });

  // Chapter Create / Edit Modal Overlay
  const [chapterModalMode, setChapterModalMode] = useState<'create' | 'edit' | null>(null);
  const [chapterForm, setChapterForm] = useState({ id: '', name: '', sortOrder: 1, isPublished: true });

  // MCQ Set Create / Edit Dedicated Page
  const [setPageMode, setSetPageMode] = useState<'create' | 'edit' | null>(null);
  const [setForm, setSetForm] = useState({
    id: '',
    title: '',
    description: '',
    marksPerCorrect: 2,
    negativeMarking: 0.66,
    durationMinutes: 30,
    showExplanations: true,
    status: 'published' as McqSet['status'],
    notifyStudents: true,
    customMessage: DEFAULT_MCQ_PUBLISH_TEMPLATE,
    saveTemplateAsDefault: false,
  });
  const [savingSet, setSavingSet] = useState(false);

  // Manual Publish & Notify modal for individual MCQ sets
  const [mcqAlertSet, setMcqAlertSet] = useState<McqSet | null>(null);
  const [mcqAlertMessage, setMcqAlertMessage] = useState(DEFAULT_MCQ_PUBLISH_TEMPLATE);
  const [mcqAlertSaveDefault, setMcqAlertSaveDefault] = useState(false);
  const [mcqAlertSending, setMcqAlertSending] = useState(false);

  const load = async () => {
    const res = await adminApi.get<CurriculumData>('/api/admin/curriculum');
    setData(res);
  };

  useEffect(() => {
    load().catch(() => {});
  }, []);

  const flash = (msg: string) => {
    toast.success(msg);
  };

  const activeCourse = data?.courses.find((c) => c.id === selectedCourseId);
  const activeSubject = data?.subjects.find((s) => s.id === selectedSubjectId);
  const activeChapter = data?.chapters.find((c) => c.id === selectedChapterId);
  const activeLeaderboardSet = data?.mcqSets.find(
    (m) => m.id === activeLeaderboardSetId && m.chapterId === selectedChapterId,
  );
  const activeQuestionsSet = data?.mcqSets.find(
    (m) => m.id === editingQuestionsSetId && m.chapterId === selectedChapterId,
  );

  const viewLevel:
    | 'courses'
    | 'course_form'
    | 'subjects'
    | 'chapters'
    | 'sets'
    | 'set_form'
    | 'questions'
    | 'leaderboard' = coursePageMode
    ? 'course_form'
    : !activeCourse
      ? 'courses'
      : !activeSubject
        ? 'subjects'
        : !activeChapter
          ? 'chapters'
          : setPageMode
            ? 'set_form'
            : activeQuestionsSet
              ? 'questions'
              : activeLeaderboardSet
                ? 'leaderboard'
                : 'sets';

  const actionsRef = useRef({
    createCourse: () => {},
    addSubject: () => {},
    addChapter: () => {},
    addSet: () => {},
    backToSetsFromQuestions: () => {},
  });

  useEffect(() => {
    const updateHeader = onHeaderChangeRef.current;
    if (!updateHeader) return;
    if (viewLevel === 'courses') {
      updateHeader({
        title: 'Course Management',
        actions: (
          <button
            type="button"
            onClick={() => actionsRef.current.createCourse()}
            className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Create Course</span>
          </button>
        ),
      });
    } else if (viewLevel === 'course_form') {
      updateHeader({
        parent: 'Course Management',
        title: coursePageMode === 'create' ? 'Create Course' : `Edit: ${courseForm.name.trim() || 'Course'}`,
        onBack: () => setCoursePageMode(null),
      });
    } else if (viewLevel === 'subjects' && activeCourse) {
      updateHeader({
        parent: 'Course Management',
        title: activeCourse.name,
        onBack: () => setSelectedCourseId(''),
        actions: (
          <button
            type="button"
            onClick={() => actionsRef.current.addSubject()}
            className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Add Subject</span>
          </button>
        ),
      });
    } else if (viewLevel === 'chapters' && activeSubject) {
      updateHeader({
        parent: activeCourse?.name || 'Course Management',
        title: activeSubject.name,
        onBack: () => setSelectedSubjectId(''),
        actions: (
          <button
            type="button"
            onClick={() => actionsRef.current.addChapter()}
            className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Add Chapter</span>
          </button>
        ),
      });
    } else if (viewLevel === 'sets' && activeChapter) {
      updateHeader({
        parent: activeSubject?.name || 'Chapters',
        title: `${activeChapter.sortOrder}. ${activeChapter.name}`,
        onBack: () => {
          setSelectedChapterId('');
          setActiveLeaderboardSetId('');
          setSetPageMode(null);
        },
        actions: (
          <button
            type="button"
            onClick={() => actionsRef.current.addSet()}
            className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Add MCQ Set</span>
          </button>
        ),
      });
    } else if (viewLevel === 'set_form' && activeChapter) {
      updateHeader({
        parent: `${activeChapter.sortOrder}. ${activeChapter.name}`,
        title: setPageMode === 'create' ? 'Add MCQ Set' : `Edit: ${setForm.title.trim() || 'MCQ Set'}`,
        onBack: () => setSetPageMode(null),
      });
    } else if (viewLevel === 'questions' && activeQuestionsSet) {
      updateHeader({
        parent: activeChapter ? `${activeChapter.sortOrder}. ${activeChapter.name}` : 'MCQ Sets',
        title: `${activeQuestionsSet.title} — Questions`,
        onBack: () => actionsRef.current.backToSetsFromQuestions(),
      });
    } else if (viewLevel === 'leaderboard' && activeLeaderboardSet) {
      updateHeader({
        parent: activeChapter ? `${activeChapter.sortOrder}. ${activeChapter.name}` : 'MCQ Sets',
        title: `${activeLeaderboardSet.title} — Leaderboard`,
        onBack: () => setActiveLeaderboardSetId(''),
        actions: (
          <span className="text-xs font-semibold text-slate-500 dark:text-outline whitespace-nowrap">
            Read-only
          </span>
        ),
      });
    }
  }, [
    viewLevel,
    coursePageMode,
    courseForm.name,
    setPageMode,
    setForm.title,
    activeCourse?.id,
    activeCourse?.name,
    activeSubject?.id,
    activeSubject?.name,
    activeChapter?.id,
    activeChapter?.sortOrder,
    activeChapter?.name,
    activeQuestionsSet?.id,
    activeQuestionsSet?.title,
    activeLeaderboardSet?.id,
    activeLeaderboardSet?.title,
  ]);

  useEffect(() => {
    return () => {
      onHeaderChangeRef.current?.(null);
    };
  }, []);

  if (!data) {
    return <AppPreloader variant="admin_courses" fullScreen={false} message="Loading courses..." />;
  }

  const courseSubjects = data.subjects
    .filter((s) => s.courseId === selectedCourseId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const subjectChapters = data.chapters
    .filter((c) => c.subjectId === selectedSubjectId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const chapterSets = data.mcqSets
    .filter((m) => m.chapterId === selectedChapterId)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  // ---- Course CRUD ----
  const openCreateCourse = () => {
    setCourseForm({
      id: '',
      name: '',
      description: '',
      thumbnailUrl: THUMBNAIL_PRESETS[0].url,
      courseIsFor: '',
      faqs: [],
      isFree: false,
      originalPriceInr: '',
      priceInr: 999,
      offerBannerHeading: '',
      offerBannerSubheading: '',
      validityDays: 180,
      startDate: new Date().toISOString().slice(0, 10),
      endDate: '',
      status: 'published',
      categoryId: '',
      subcategoryId: '',
      assignedTeacherId: '',
      teacherIds: [],
      enableGroupSetup: false,
      groupName: '',
      groupDescription: '',
      groupPhotoUrl: '',
      groupWelcomeMessage: 'Welcome to the official course group! Live quizzes and announcements will be shared here.',
      strictEnrollmentGuard: true,
      chatLocked: false,
      protectContent: false,
      autoRemoveOnExpiry: true,
    });
    setTeacherSearch('');
    setCoursePageMode('create');
  };

  const openEditCourse = (c: Course) => {
    const knownTeacherIds = new Set((data?.teachers || []).map((t) => t.id));
    const cleanedTeacherIds = normalizeCourseTeacherIds(c.teacherIds, c.assignedTeacherId).filter(
      (id) => knownTeacherIds.size === 0 || knownTeacherIds.has(id),
    );
    setCourseForm({
      id: c.id,
      name: c.name,
      description: c.description,
      thumbnailUrl: c.thumbnailUrl || '',
      courseIsFor: (c.courseIsFor || '').toUpperCase(),
      faqs: Array.isArray(c.faqs) ? c.faqs.map((item) => ({ ...item })) : [],
      isFree: c.isFree,
      originalPriceInr: typeof c.originalPriceInr === 'number' && c.originalPriceInr > 0 ? c.originalPriceInr : '',
      priceInr: c.priceInr,
      offerBannerHeading: c.offerBannerHeading || '',
      offerBannerSubheading: c.offerBannerSubheading || '',
      validityDays: c.validityDays,
      startDate: c.startDate ? c.startDate.slice(0, 10) : '',
      endDate: c.endDate ? c.endDate.slice(0, 10) : '',
      status: c.status,
      categoryId: c.categoryId || '',
      subcategoryId: c.subcategoryId || '',
      assignedTeacherId: cleanedTeacherIds[0] || '',
      teacherIds: cleanedTeacherIds,
      enableGroupSetup: false,
      groupName: '',
      groupDescription: '',
      groupPhotoUrl: '',
      groupWelcomeMessage: '',
      strictEnrollmentGuard: true,
      chatLocked: false,
      protectContent: false,
      autoRemoveOnExpiry: true,
    });
    setTeacherSearch('');
    setCoursePageMode('edit');
  };

  const handleThumbUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const uploaded = await uploadImageFileToDatabase(file, {
        category: 'course_thumbnail',
        maxWidth: 1080,
        maxHeight: 540,
        quality: 0.82,
      });
      setCourseForm((f) => ({ ...f, thumbnailUrl: uploaded.url }));
      toast.success('Course thumbnail saved to database.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to upload image to database.');
    }
  };

  const saveCourse = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCourse(true);
    try {
      const sellingPrice = courseForm.isFree ? 0 : Number(courseForm.priceInr);
      const parsedMrp =
        !courseForm.isFree && String(courseForm.originalPriceInr).trim() !== ''
          ? Number(courseForm.originalPriceInr)
          : null;
      const payload = {
        name: courseForm.name.trim(),
        description: courseForm.description.trim(),
        thumbnailUrl: courseForm.thumbnailUrl.trim(),
        isFree: courseForm.isFree,
        priceInr: sellingPrice,
        originalPriceInr:
          parsedMrp !== null && Number.isFinite(parsedMrp) && parsedMrp > sellingPrice
            ? parsedMrp
            : null,
        offerBannerHeading: courseForm.offerBannerHeading.trim() || null,
        offerBannerSubheading: courseForm.offerBannerSubheading.trim() || null,
        validityDays: Number(courseForm.validityDays),
        startDate: courseForm.startDate.trim() || undefined,
        endDate: courseForm.endDate.trim() || null,
        status: courseForm.status,
        categoryId: courseForm.categoryId || null,
        subcategoryId: courseForm.categoryId ? courseForm.subcategoryId || null : null,
        assignedTeacherId: courseForm.teacherIds[0] || null,
        teacherIds: Array.from(new Set(courseForm.teacherIds.filter(Boolean))),
        courseIsFor: courseForm.courseIsFor.trim().toUpperCase() || null,
        faqs: courseForm.faqs
          .map((item, idx) => ({
            id: item.id || `faq_${idx + 1}`,
            question: item.question.trim(),
            answer: item.answer.trim(),
          }))
          .filter((item) => item.question && item.answer),
      };
      if (coursePageMode === 'create') {
        const res = await adminApi.post<{
          course: Course;
          community?: { id: string; groupName: string };
          addBotUrl?: string;
        }>('/api/admin/courses', {
          ...payload,
          ...(courseForm.enableGroupSetup
            ? {
                groupSetup: {
                  enabled: true,
                  groupName: courseForm.groupName.trim() || `${payload.name} Official Group`,
                  description: courseForm.groupDescription.trim() || payload.description,
                  photoUrl: courseForm.groupPhotoUrl.trim() || undefined,
                  welcomeMessage: courseForm.groupWelcomeMessage.trim() || undefined,
                  strictEnrollmentGuard: courseForm.strictEnrollmentGuard,
                  chatLocked: courseForm.chatLocked,
                  protectContent: courseForm.protectContent,
                  autoRemoveOnExpiry: courseForm.autoRemoveOnExpiry,
                },
              }
            : {}),
        });
        setSelectedCourseId(res.course.id);
        setSelectedSubjectId('');
        setSelectedChapterId('');
        if (res.community) {
          flash(`Created "${res.course.name}" & prepared Telegram group "${res.community.groupName}". Open Telegram Groups to connect the bot.`);
        } else {
          flash(`Created "${res.course.name}". Now add subjects inside.`);
        }
      } else if (coursePageMode === 'edit') {
        await adminApi.patch(`/api/admin/courses/${courseForm.id}`, payload);
        flash(`Updated "${payload.name}".`);
      }
      setCoursePageMode(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save course.');
    } finally {
      setSavingCourse(false);
    }
  };

  const deleteCourse = async (c: Course) => {
    try {
      const res = await adminApi.del<{ mode: string; reason?: string }>(`/api/admin/courses/${c.id}`);
      if (selectedCourseId === c.id && res.mode === 'deleted') {
        setSelectedCourseId('');
        setSelectedSubjectId('');
        setSelectedChapterId('');
      }
      flash(res.reason || (res.mode === 'archived' ? `Archived "${c.name}".` : `Deleted "${c.name}".`));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete course.');
    }
  };

  const duplicateCourse = async (id: string) => {
    try {
      await adminApi.post(`/api/admin/courses/${id}/duplicate`, {});
      flash('Course duplicated as draft.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not duplicate course.');
    }
  };

  // ---- Subject CRUD ----
  const saveSubject = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !subjectForm.name.trim()) return;
    try {
      if (subjectModalMode === 'create') {
        await adminApi.post('/api/admin/subjects', {
          courseId: selectedCourseId,
          name: subjectForm.name.trim(),
          icon: subjectForm.icon,
          iconBgColor: subjectForm.iconBgColor || undefined,
        });
        flash(`Added subject "${subjectForm.name.trim()}".`);
      } else if (subjectModalMode === 'edit') {
        await adminApi.patch(`/api/admin/subjects/${subjectForm.id}`, {
          name: subjectForm.name.trim(),
          icon: subjectForm.icon,
          iconBgColor: subjectForm.iconBgColor || undefined,
        });
        flash(`Updated subject "${subjectForm.name.trim()}".`);
      }
      setSubjectModalMode(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save subject.');
    }
  };

  const deleteSubject = async (s: Subject) => {
    try {
      await adminApi.del(`/api/admin/subjects/${s.id}`);
      if (selectedSubjectId === s.id) {
        setSelectedSubjectId('');
        setSelectedChapterId('');
      }
      flash(`Deleted subject "${s.name}".`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete subject.');
    }
  };

  // ---- Chapter CRUD ----
  const saveChapter = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSubjectId || !chapterForm.name.trim()) return;
    try {
      if (chapterModalMode === 'create') {
        await adminApi.post('/api/admin/chapters', {
          subjectId: selectedSubjectId,
          name: chapterForm.name.trim(),
          sortOrder: Number(chapterForm.sortOrder),
          isPublished: chapterForm.isPublished,
        });
        flash(`Added chapter "${chapterForm.name.trim()}".`);
      } else if (chapterModalMode === 'edit') {
        await adminApi.patch(`/api/admin/chapters/${chapterForm.id}`, {
          name: chapterForm.name.trim(),
          sortOrder: Number(chapterForm.sortOrder),
          isPublished: chapterForm.isPublished,
        });
        flash(`Updated chapter "${chapterForm.name.trim()}".`);
      }
      setChapterModalMode(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save chapter.');
    }
  };

  const deleteChapter = async (ch: Chapter) => {
    try {
      await adminApi.del(`/api/admin/chapters/${ch.id}`);
      if (selectedChapterId === ch.id) setSelectedChapterId('');
      flash(`Deleted chapter "${ch.name}".`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete chapter.');
    }
  };

  // ---- MCQ Set CRUD ----
  const openCreateSetPage = () => {
    setSetForm({
      id: '',
      title: '',
      description: '',
      marksPerCorrect: 2,
      negativeMarking: 0.66,
      durationMinutes: 30,
      showExplanations: true,
      status: 'published',
      notifyStudents: true,
      customMessage: data.mcqPublishMessageTemplate || DEFAULT_MCQ_PUBLISH_TEMPLATE,
      saveTemplateAsDefault: false,
    });
    setSetPageMode('create');
  };

  const openEditSetPage = (m: McqSet) => {
    setSetForm({
      id: m.id,
      title: m.title,
      description: m.description,
      marksPerCorrect: m.marksPerCorrect,
      negativeMarking: m.negativeMarking,
      durationMinutes: m.durationMinutes || 30,
      showExplanations: m.showExplanations,
      status: m.status,
      notifyStudents: m.status !== 'published',
      customMessage: data.mcqPublishMessageTemplate || DEFAULT_MCQ_PUBLISH_TEMPLATE,
      saveTemplateAsDefault: false,
    });
    setSetPageMode('edit');
  };

  const saveSet = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedChapterId || !setForm.title.trim()) return;
    setSavingSet(true);
    try {
      const payload = {
        title: setForm.title.trim(),
        description: setForm.description.trim(),
        marksPerCorrect: Number(setForm.marksPerCorrect),
        negativeMarking: Number(setForm.negativeMarking),
        durationMinutes: Math.max(1, Math.min(360, Math.round(Number(setForm.durationMinutes) || 30))),
        practiceAttemptLimit: 0,
        showExplanations: setForm.showExplanations,
        status: setForm.status,
        notifyStudents: setForm.status === 'published' ? setForm.notifyStudents : false,
        customMessage:
          setForm.status === 'published' && setForm.notifyStudents
            ? setForm.customMessage.trim() || undefined
            : undefined,
        saveTemplateAsDefault:
          setForm.status === 'published' && setForm.notifyStudents
            ? setForm.saveTemplateAsDefault
            : false,
      };
      let delivery: { attempted: number; sent: number; failed: number; errors: string[] } | undefined;
      if (setPageMode === 'create') {
        const res = await adminApi.post<{ notificationDelivery?: typeof delivery }>('/api/admin/mcq-sets', {
          chapterId: selectedChapterId,
          ...payload,
        });
        delivery = res.notificationDelivery;
        flash(`Created MCQ set "${payload.title}".`);
      } else if (setPageMode === 'edit') {
        const res = await adminApi.patch<{ notificationDelivery?: typeof delivery }>(`/api/admin/mcq-sets/${setForm.id}`, payload);
        delivery = res.notificationDelivery;
        flash(`Updated MCQ set "${payload.title}".`);
      }
      if (delivery) {
        if (delivery.attempted === 0) {
          toast.info('MCQ set published. No active enrolled students to notify yet.');
        } else {
          toast.success(`Bot alert sent to ${delivery.sent} of ${delivery.attempted} enrolled student(s).`);
          if (delivery.failed > 0 && delivery.errors.length > 0) {
            toast.error(`Alert failed for ${delivery.failed}: ${delivery.errors.join(' · ')}`);
          }
        }
      }
      setSetPageMode(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save MCQ set.');
    } finally {
      setSavingSet(false);
    }
  };

  const sendMcqAlert = async (e: FormEvent) => {
    e.preventDefault();
    if (!mcqAlertSet) return;
    setMcqAlertSending(true);
    try {
      const res = await adminApi.post<{
        delivery: { attempted: number; sent: number; failed: number; errors: string[] };
      }>(`/api/admin/mcq-sets/${mcqAlertSet.id}/notify`, {
        customMessage: mcqAlertMessage.trim() || undefined,
        saveTemplateAsDefault: mcqAlertSaveDefault,
        publishIfDraft: mcqAlertSet.status !== 'published',
      });
      if (res.delivery.attempted === 0) {
        toast.info('MCQ set published. No active enrolled students found for this course yet.');
      } else {
        toast.success(`Notified ${res.delivery.sent} of ${res.delivery.attempted} enrolled student(s) via Telegram bot.`);
        if (res.delivery.failed > 0 && res.delivery.errors.length > 0) {
          toast.error(`Partial failure: ${res.delivery.errors.join(' · ')}`);
        }
      }
      setMcqAlertSet(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send exam alert.');
    } finally {
      setMcqAlertSending(false);
    }
  };

  const deleteSet = async (m: McqSet) => {
    await adminApi.del(`/api/admin/mcq-sets/${m.id}`);
    flash(`Deleted MCQ set "${m.title}".`);
    await load();
  };

  actionsRef.current = {
    createCourse: openCreateCourse,
    addSubject: () => {
      setSubjectForm({ id: '', name: '', icon: DEFAULT_SUBJECT_ICON_PATH, iconBgColor: UNIFORM_SUBJECT_ICON_BG });
      setSubjectModalMode('create');
    },
    addChapter: () => {
      setChapterForm({
        id: '',
        name: '',
        sortOrder: subjectChapters.length + 1,
        isPublished: true,
      });
      setChapterModalMode('create');
    },
    addSet: openCreateSetPage,
    backToSetsFromQuestions: () => {
      setEditingQuestionsSetId('');
      load().catch(() => {});
    },
  };

  return (
    <div className="space-y-5">
      {/* PAGE 1: COURSES GRID */}
      {viewLevel === 'courses' && (
        data.courses.length === 0 ? (
          <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
            <FolderOpen className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
              No courses created yet
            </p>
            <p className="text-xs text-slate-500 dark:text-outline max-w-sm mx-auto">
              Create your first course with a thumbnail, then add subjects, numbered chapters, and MCQ sets.
            </p>
            <button
              type="button"
              onClick={openCreateCourse}
              className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create First Course</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.courses.map((course) => {
              const enrolled = data.enrollments.filter((e) => e.courseId === course.id && e.status === 'active').length;
              const subCount = data.subjects.filter((s) => s.courseId === course.id).length;
              const disc = computeCourseDiscount(course.isFree, course.priceInr, course.originalPriceInr);
              const openCourseSubjects = () => {
                setSelectedCourseId(course.id);
                setSelectedSubjectId('');
                setSelectedChapterId('');
                setActiveLeaderboardSetId('');
                setEditingQuestionsSetId('');
              };

              return (
                <article
                  key={course.id}
                  className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden flex flex-col hover:border-[var(--brand-border)] transition-colors duration-[120ms]"
                >
                  <button
                    type="button"
                    onClick={openCourseSubjects}
                    className="text-left flex-1 flex flex-col cursor-pointer group"
                  >
                    <div className="aspect-[2/1] bg-slate-100 dark:bg-surface-high overflow-hidden w-full border-b border-slate-100 dark:border-outline-variant">
                      {course.thumbnailUrl ? (
                        <img
                          src={course.thumbnailUrl}
                          alt={course.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-outline">
                          <ImagePlus className="w-8 h-8" />
                        </div>
                      )}
                    </div>

                    <div className="p-4 flex-1 flex flex-col gap-2.5 w-full">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-semibold capitalize ${
                            course.status === 'published'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : course.status === 'archived'
                                ? 'text-slate-500 dark:text-outline'
                                : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {course.status}
                        </span>
                        <span className="text-slate-500 dark:text-outline tabular-nums">
                          {course.validityDays}d validity
                        </span>
                      </div>

                      <div className="space-y-1.5 flex-1">
                        <h3 className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                          {course.name}
                        </h3>
                        {(() => {
                          const cat = (data.categories || []).find((c) => c.id === course.categoryId);
                          const sub = (data.subcategories || []).find((sc) => sc.id === course.subcategoryId);
                          const assignedIds = normalizeCourseTeacherIds(course.teacherIds, course.assignedTeacherId);
                          const assignedTeachers = assignedIds
                            .map((id) => (data.teachers || []).find((t) => t.id === id))
                            .filter((t): t is TeacherPublicInfo => Boolean(t));
                          if (!cat && assignedTeachers.length === 0) return null;
                          const teacherLabel =
                            assignedTeachers.length === 1
                              ? assignedTeachers[0].fullName
                              : assignedTeachers.length === 2
                                ? `${assignedTeachers[0].fullName}, ${assignedTeachers[1].fullName}`
                                : `${assignedTeachers[0]?.fullName || ''}, ${assignedTeachers[1]?.fullName || ''} +${assignedTeachers.length - 2}`;
                          return (
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-outline">
                              {cat && (
                                <span className="inline-flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="w-5 h-5 rounded-[5px] border border-black/10 inline-flex items-center justify-center p-0.5 shrink-0"
                                    style={{ backgroundColor: cat.bgColor || '#E0F2FE' }}
                                  >
                                    {cat.iconUrl && (
                                      <img src={cat.iconUrl} alt="" className="w-full h-full object-contain" />
                                    )}
                                  </span>
                                  <span className="truncate font-medium text-slate-700 dark:text-on-surface-variant">
                                    {cat.name}
                                    {sub ? ` · ${sub.name}` : ''}
                                  </span>
                                </span>
                              )}
                              {assignedTeachers.length > 0 && (
                                <span className="truncate">
                                  {assignedTeachers.length === 1 ? 'Teacher' : 'Teachers'}:{' '}
                                  <strong className="font-semibold text-slate-700 dark:text-on-surface-variant">
                                    {teacherLabel}
                                  </strong>
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        <p className="text-xs text-slate-500 dark:text-outline line-clamp-2">
                          {stripCourseHtmlToText(course.description, 150) || 'Open course to manage subjects, chapters & MCQ sets.'}
                        </p>
                      </div>

                      {(course.offerBannerHeading || course.offerBannerSubheading) && (
                        <p className="px-2.5 py-1 rounded-[8px] bg-[#FFF1E6] dark:bg-[#FCEADB] text-[11px] font-semibold text-[#231912] truncate">
                          {course.offerBannerHeading && (
                            <span className="mr-1.5 px-1.5 py-0.5 rounded bg-[#EA5E13] text-white font-bold">
                              {course.offerBannerHeading}
                            </span>
                          )}
                          {course.offerBannerSubheading}
                        </p>
                      )}

                      <div className="pt-2.5 border-t border-slate-100 dark:border-outline-variant/80 flex items-center justify-between gap-2">
                        <div className="flex items-baseline gap-1.5 flex-wrap min-w-0">
                          <span className="font-display text-sm font-bold text-slate-900 dark:text-on-surface tabular-nums">
                            {formatCoursePrice(course.isFree, course.priceInr)}
                          </span>
                          {disc.hasDiscount && disc.originalPrice !== null && (
                            <span className="text-[11px] text-slate-400 line-through tabular-nums">
                              {formatCoursePrice(false, disc.originalPrice)}
                            </span>
                          )}
                          {disc.hasDiscount && (
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {disc.discountPercent}% OFF
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 text-[11px] font-medium text-slate-500 dark:text-outline tabular-nums shrink-0">
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            {enrolled}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <BookOpen className="w-3 h-3" />
                            {subCount}
                          </span>
                        </div>
                      </div>
                    </div>
                  </button>

                  {/* Visible Action Buttons Footer */}
                  <div className="px-3.5 py-3 border-t border-slate-100 dark:border-outline-variant flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={openCourseSubjects}
                      className="flex-1 min-w-0 h-9 px-2.5 rounded-[10px] bg-[var(--brand-soft)] hover:bg-[var(--brand-primary)] text-[var(--brand-text)] hover:text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-[120ms] cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5 shrink-0" />
                      <span>Open Subjects</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditCourse(course)}
                      className="h-9 px-2.5 rounded-[10px] border border-slate-200 dark:border-outline-variant text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => duplicateCourse(course.id)}
                      aria-label={`Duplicate ${course.name}`}
                      title={`Duplicate ${course.name}`}
                      className="h-9 w-8 sm:w-9 rounded-[10px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => deleteCourse(course)}
                      aria-label={`Delete ${course.name}`}
                      title={`Delete ${course.name}`}
                      className="h-9 w-8 sm:w-9 rounded-[10px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      )}

      {/* DEDICATED PAGE: CREATE / EDIT COURSE */}
      {viewLevel === 'course_form' && coursePageMode && (
        <form onSubmit={saveCourse} className="space-y-5 animate-surface-enter">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Primary Column */}
            <div className="lg:col-span-7 space-y-5">
              <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  Course Information
                </h2>
                <div>
                  <label htmlFor="course-name-input" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Course Name
                  </label>
                  <input
                    id="course-name-input"
                    required
                    value={courseForm.name}
                    onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })}
                    placeholder="e.g., CDS 2026 Mathematics Mastery"
                    className={`${THEME_INPUT_CLS} h-10`}
                  />
                </div>
                <div>
                  <label htmlFor="course-is-for-input" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Course is For <span className="font-normal text-slate-500 dark:text-outline">(displayed in CAPITAL on course card)</span>
                  </label>
                  <input
                    id="course-is-for-input"
                    maxLength={80}
                    value={courseForm.courseIsFor}
                    onChange={(e) =>
                      setCourseForm({ ...courseForm, courseIsFor: e.target.value.toUpperCase() })
                    }
                    placeholder="e.g., OSSC CGL / RI / AMIN / SSC"
                    className={`${THEME_INPUT_CLS} h-10 uppercase tracking-wide font-semibold`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Course Description (Rich HTML supported)
                  </label>
                  <RichCourseHtmlEditor
                    value={courseForm.description}
                    onChange={(next) => setCourseForm((f) => ({ ...f, description: next }))}
                  />
                </div>
              </section>

              {/* Course FAQs Section */}
              <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                      Frequently Asked Questions (FAQs)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                      Add helpful Q&amp;As shown in an accordion on the student course details page.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCourseForm((f) => ({
                        ...f,
                        faqs: [
                          ...f.faqs,
                          { id: `faq_${Date.now()}_${f.faqs.length + 1}`, question: '', answer: '' },
                        ],
                      }))
                    }
                    className="h-8 px-3 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] hover:bg-[var(--brand-primary)] hover:text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add FAQ</span>
                  </button>
                </div>

                {courseForm.faqs.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-outline py-3 text-center rounded-[12px] border border-dashed border-slate-200 dark:border-outline-variant">
                    No FAQs added yet. Click &ldquo;Add FAQ&rdquo; to include common questions.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {courseForm.faqs.map((faq, idx) => (
                      <div
                        key={faq.id}
                        className="p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-outline tabular-nums">
                            FAQ #{idx + 1}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove FAQ ${idx + 1}`}
                            onClick={() =>
                              setCourseForm((f) => ({
                                ...f,
                                faqs: f.faqs.filter((item) => item.id !== faq.id),
                              }))
                            }
                            className="h-7 w-7 rounded-[8px] border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <input
                          value={faq.question}
                          onChange={(e) =>
                            setCourseForm((f) => ({
                              ...f,
                              faqs: f.faqs.map((item) =>
                                item.id === faq.id ? { ...item, question: e.target.value } : item,
                              ),
                            }))
                          }
                          placeholder="Question (e.g., How long will I have access?)"
                          className={`${THEME_INPUT_CLS} h-9 text-xs`}
                        />
                        <textarea
                          rows={2}
                          value={faq.answer}
                          onChange={(e) =>
                            setCourseForm((f) => ({
                              ...f,
                              faqs: f.faqs.map((item) =>
                                item.id === faq.id ? { ...item, answer: e.target.value } : item,
                              ),
                            }))
                          }
                          placeholder="Answer..."
                          className={`${THEME_INPUT_CLS} py-2 text-xs`}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Promotional Offer Banner */}
              <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3.5">
                <div>
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                    Discounted Price Banner <span className="font-normal text-slate-500 dark:text-outline">(optional)</span>
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                    Displayed under the price on the storefront course card and details page.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant mb-1">
                      Banner Heading
                    </label>
                    <input
                      maxLength={40}
                      value={courseForm.offerBannerHeading}
                      onChange={(e) => setCourseForm({ ...courseForm, offerBannerHeading: e.target.value })}
                      placeholder="e.g., 50% OFF"
                      className={`${THEME_INPUT_CLS} h-9 text-xs`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant mb-1">
                      Banner Subheading
                    </label>
                    <input
                      maxLength={140}
                      value={courseForm.offerBannerSubheading}
                      onChange={(e) => setCourseForm({ ...courseForm, offerBannerSubheading: e.target.value })}
                      placeholder="e.g., Limited time offer valid till 31st Dec"
                      className={`${THEME_INPUT_CLS} h-9 text-xs`}
                    />
                  </div>
                </div>
                {(courseForm.offerBannerHeading.trim() || courseForm.offerBannerSubheading.trim()) && (
                  <div className="relative pt-1.5">
                    <span aria-hidden="true" className="w-2.5 h-2.5 rotate-45 bg-[#FFF1E6] dark:bg-[#FCEADB] absolute top-0 left-6" />
                    <div className="relative z-10 rounded-[9px] bg-[#FFF1E6] dark:bg-[#FCEADB] px-3 py-2 flex items-center gap-2 min-w-0">
                      {courseForm.offerBannerHeading.trim() && (
                        <span className="shrink-0 px-2 py-0.5 rounded-[5px] bg-[#EA5E13] text-white text-[10.5px] font-bold">
                          {courseForm.offerBannerHeading.trim()}
                        </span>
                      )}
                      {courseForm.offerBannerSubheading.trim() && (
                        <span className="text-[11.5px] font-semibold text-[#231912] truncate">
                          {courseForm.offerBannerSubheading.trim()}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {coursePageMode === 'create' && (
                <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3.5">
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                        Prepare Telegram Group for this course
                      </p>
                      <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                        Set group title, photo, bio &amp; enrollment guard upfront — auto-applied when you add the bot.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={courseForm.enableGroupSetup}
                      onChange={(e) =>
                        setCourseForm((f) => ({
                          ...f,
                          enableGroupSetup: e.target.checked,
                          groupName: f.groupName || (f.name ? `${f.name} Official Group` : ''),
                          groupDescription: f.groupDescription || stripCourseHtmlToText(f.description, 255),
                        }))
                      }
                      className="accent-[var(--brand-primary)] w-4 h-4 shrink-0 cursor-pointer"
                    />
                  </label>
                  {courseForm.enableGroupSetup && (
                    <div className="p-4 rounded-[12px] border border-[var(--brand-border)] bg-[var(--brand-soft)] space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          value={courseForm.groupName}
                          onChange={(e) => setCourseForm((f) => ({ ...f, groupName: e.target.value }))}
                          placeholder={`${courseForm.name || 'Course'} Official Group`}
                          maxLength={128}
                          className={`${THEME_INPUT_CLS} h-9 text-xs`}
                        />
                        <label className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-lowest text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer">
                          <ImagePlus className="w-3.5 h-3.5" />
                          {courseForm.groupPhotoUrl ? 'Change Group Photo' : 'Upload Group Photo'}
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              try {
                                const uploaded = await uploadImageFileToDatabase(file, {
                                  category: 'group_photo',
                                  maxWidth: 512,
                                  maxHeight: 512,
                                  quality: 0.82,
                                });
                                setCourseForm((f) => ({ ...f, groupPhotoUrl: uploaded.url }));
                                toast.success('Group photo saved to database.');
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'Unable to upload group image.');
                              }
                            }}
                          />
                        </label>
                      </div>
                      <textarea
                        rows={2}
                        maxLength={255}
                        value={courseForm.groupDescription}
                        onChange={(e) => setCourseForm((f) => ({ ...f, groupDescription: e.target.value }))}
                        placeholder="Group description (auto-synced to Telegram)"
                        className="w-full p-2.5 text-xs rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                      />
                      <div className="flex flex-wrap gap-3 text-xs text-slate-700 dark:text-on-surface-variant">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={courseForm.strictEnrollmentGuard}
                            onChange={(e) => setCourseForm((f) => ({ ...f, strictEnrollmentGuard: e.target.checked }))}
                            className="accent-[var(--brand-primary)]"
                          />
                          Enrollment Guard
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={courseForm.autoRemoveOnExpiry}
                            onChange={(e) => setCourseForm((f) => ({ ...f, autoRemoveOnExpiry: e.target.checked }))}
                            className="accent-[var(--brand-primary)]"
                          />
                          Auto-remove on expiry
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={courseForm.chatLocked}
                            onChange={(e) => setCourseForm((f) => ({ ...f, chatLocked: e.target.checked }))}
                            className="accent-[var(--brand-primary)]"
                          />
                          Announcement-only
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={courseForm.protectContent}
                            onChange={(e) => setCourseForm((f) => ({ ...f, protectContent: e.target.checked }))}
                            className="accent-[var(--brand-primary)]"
                          />
                          Protect content
                        </label>
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>

            {/* Right Settings Column */}
            <div className="lg:col-span-5 space-y-5">
              {/* Thumbnail Card */}
              <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3.5">
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                  Course Thumbnail
                </h2>
                <div className="aspect-[2/1] w-full rounded-[12px] bg-slate-100 dark:bg-surface-high border border-slate-200 dark:border-outline-variant overflow-hidden">
                  {courseForm.thumbnailUrl ? (
                    <img
                      src={courseForm.thumbnailUrl}
                      alt="Course thumbnail preview"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-outline">
                      <ImagePlus className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <input
                  value={courseForm.thumbnailUrl}
                  onChange={(e) => setCourseForm({ ...courseForm, thumbnailUrl: e.target.value })}
                  placeholder="Paste https:// image URL or choose below"
                  className={`${THEME_INPUT_CLS} h-9 text-xs`}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high">
                    <ImagePlus className="w-3.5 h-3.5" /> Upload Image
                    <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleThumbUpload} className="hidden" />
                  </label>
                  {THUMBNAIL_PRESETS.map((p) => (
                    <button
                      key={p.url}
                      type="button"
                      onClick={() => setCourseForm({ ...courseForm, thumbnailUrl: p.url })}
                      className={`px-2.5 h-8 text-[11px] rounded-[9px] border transition-colors cursor-pointer ${
                        courseForm.thumbnailUrl === p.url
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                          : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </section>

              {/* Schedule & Publishing Card */}
              <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                  Schedule &amp; Publishing
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                      Start Date
                    </label>
                    <CalendarPicker
                      value={courseForm.startDate}
                      onChange={(val) => setCourseForm({ ...courseForm, startDate: val })}
                      placeholder="Select start date"
                      ariaLabel="Course start date"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                      Classes End Date <span className="font-normal text-outline">(optional)</span>
                    </label>
                    <CalendarPicker
                      value={courseForm.endDate}
                      onChange={(val) => setCourseForm({ ...courseForm, endDate: val })}
                      placeholder="Select classes end date"
                      ariaLabel="Classes end date"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Validity (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1825}
                    value={courseForm.validityDays}
                    onChange={(e) => setCourseForm({ ...courseForm, validityDays: Number(e.target.value) })}
                    className={`${THEME_INPUT_CLS} h-10 tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Status
                  </label>
                  <CustomSelect
                    value={courseForm.status}
                    onChange={(val) => setCourseForm({ ...courseForm, status: val as Course['status'] })}
                    options={[
                      { value: 'published', label: 'Published' },
                      { value: 'draft', label: 'Draft' },
                      { value: 'archived', label: 'Archived' },
                    ]}
                    ariaLabel="Course status"
                  />
                </div>
              </section>

              {/* Category, Subcategory & Assigned Teacher Card */}
              <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                  Category &amp; Faculty Assignment
                </h2>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Main Category
                  </label>
                  <div className="flex items-center gap-2.5">
                    {(() => {
                      const selCat = (data.categories || []).find((c) => c.id === courseForm.categoryId);
                      return selCat ? (
                        <div
                          className="w-11 h-11 rounded-[10px] border border-black/10 p-1 flex items-center justify-center shrink-0"
                          style={{ backgroundColor: selCat.bgColor || '#E0F2FE' }}
                        >
                          {selCat.iconUrl ? (
                            <img src={selCat.iconUrl} alt={selCat.name} className="w-full h-full object-contain" />
                          ) : (
                            <FolderOpen className="w-5 h-5 text-slate-600" />
                          )}
                        </div>
                      ) : null;
                    })()}
                    <div className="flex-1 min-w-0">
                      <CustomSelect
                        value={courseForm.categoryId}
                        onChange={(val) =>
                          setCourseForm((f) => ({
                            ...f,
                            categoryId: val,
                            subcategoryId: '',
                          }))
                        }
                        options={[
                          { value: '', label: 'None / Uncategorized' },
                          ...(data.categories || [])
                            .filter((c) => c.isActive || c.id === courseForm.categoryId)
                            .map((c) => ({ value: c.id, label: c.name })),
                        ]}
                        ariaLabel="Main category"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Subcategory
                  </label>
                  <CustomSelect
                    value={courseForm.subcategoryId}
                    onChange={(val) => setCourseForm((f) => ({ ...f, subcategoryId: val }))}
                    options={
                      !courseForm.categoryId
                        ? [{ value: '', label: 'Select a main category first' }]
                        : [
                            { value: '', label: 'None' },
                            ...(data.subcategories || [])
                              .filter(
                                (sc) =>
                                  sc.categoryId === courseForm.categoryId &&
                                  (sc.isActive || sc.id === courseForm.subcategoryId),
                              )
                              .map((sc) => ({ value: sc.id, label: sc.name })),
                          ]
                    }
                    ariaLabel="Subcategory"
                  />
                </div>

                {(() => {
                  const allTeachers = data.teachers || [];
                  const validSelectedIds = courseForm.teacherIds.filter((tid) =>
                    allTeachers.some((t) => t.id === tid),
                  );
                  const activeTeachers = allTeachers.filter((t) => t.isActive);
                  const query = teacherSearch.trim().toLowerCase();
                  const selectableTeachers = allTeachers
                    .filter((t) => t.isActive || validSelectedIds.includes(t.id))
                    .filter((t) =>
                      !query
                        ? true
                        : t.fullName.toLowerCase().includes(query) ||
                          t.email.toLowerCase().includes(query),
                    );
                  const toggleTeacher = (tid: string) => {
                    setCourseForm((f) => {
                      const current = f.teacherIds.filter((id) =>
                        allTeachers.some((t) => t.id === id),
                      );
                      const next = current.includes(tid)
                        ? current.filter((id) => id !== tid)
                        : [...current, tid];
                      return { ...f, teacherIds: next, assignedTeacherId: next[0] || '' };
                    });
                  };
                  const selectAllActive = () => {
                    const next = Array.from(
                      new Set([...validSelectedIds, ...activeTeachers.map((t) => t.id)]),
                    );
                    setCourseForm((f) => ({
                      ...f,
                      teacherIds: next,
                      assignedTeacherId: next[0] || '',
                    }));
                  };

                  return (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
                          Assigned Teachers ({validSelectedIds.length})
                        </label>
                        <div className="flex items-center gap-3">
                          {activeTeachers.length > 1 &&
                            activeTeachers.some((t) => !validSelectedIds.includes(t.id)) && (
                              <button
                                type="button"
                                onClick={selectAllActive}
                                className="text-[11px] font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                              >
                                Select all
                              </button>
                            )}
                          {validSelectedIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setCourseForm((f) => ({
                                  ...f,
                                  teacherIds: [],
                                  assignedTeacherId: '',
                                }))
                              }
                              className="text-[11px] font-semibold text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                            >
                              Clear all
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-outline">
                        Select one or more teachers. Every assigned teacher receives full Teacher Portal access to manage this course.
                      </p>

                      {validSelectedIds.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {validSelectedIds.map((tid) => {
                            const tch = allTeachers.find((t) => t.id === tid);
                            if (!tch) return null;
                            const colors = resolveTeacherColors(tch);
                            return (
                              <div
                                key={tid}
                                className="inline-flex items-center gap-2 pl-1 pr-2 py-1 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-lowest"
                              >
                                <div
                                  style={{
                                    ['--tint-light' as string]: colors.bgLight,
                                    ['--tint-dark' as string]: colors.bgDark,
                                    ['--tint-border-light' as string]: colors.borderLight,
                                    ['--tint-border-dark' as string]: colors.borderDark,
                                  }}
                                  className="theme-tint-surface w-7 h-7 rounded-[7px] overflow-hidden border shrink-0 flex items-center justify-center"
                                >
                                  {tch.avatarUrl ? (
                                    <img
                                      src={tch.avatarUrl}
                                      alt={tch.fullName}
                                      className="w-full h-full object-cover object-top"
                                    />
                                  ) : (
                                    <span className="text-[10px] font-bold text-slate-700 dark:text-white/90">
                                      {tch.fullName.slice(0, 2).toUpperCase()}
                                    </span>
                                  )}
                                </div>
                                <span className="text-xs font-semibold text-slate-800 dark:text-on-surface max-w-[150px] truncate">
                                  {tch.fullName}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Remove ${tch.fullName}`}
                                  onClick={() => toggleTeacher(tid)}
                                  className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {allTeachers.length === 0 ? (
                        <div className="p-3.5 rounded-[12px] border border-dashed border-slate-300 dark:border-outline-variant text-center text-xs text-slate-500 dark:text-outline">
                          No teachers added yet. Create teacher accounts in the Teachers section first.
                        </div>
                      ) : (
                        <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest/60 overflow-hidden">
                          {allTeachers.length > 4 && (
                            <div className="p-2 border-b border-slate-200 dark:border-outline-variant relative">
                              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-outline absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="text"
                                value={teacherSearch}
                                onChange={(e) => setTeacherSearch(e.target.value)}
                                placeholder="Search teachers by name or email..."
                                className={`${THEME_INPUT_CLS} h-8 pl-8 text-xs`}
                              />
                            </div>
                          )}
                          <div className="max-h-56 overflow-y-auto divide-y divide-slate-200/70 dark:divide-outline-variant/50">
                            {selectableTeachers.length === 0 ? (
                              <div className="px-3 py-4 text-center text-xs text-slate-500 dark:text-outline">
                                No teachers match &ldquo;{teacherSearch.trim()}&rdquo;.
                              </div>
                            ) : (
                              selectableTeachers.map((tch) => {
                                const isSelected = validSelectedIds.includes(tch.id);
                                const colors = resolveTeacherColors(tch);
                                return (
                                  <button
                                    key={tch.id}
                                    type="button"
                                    onClick={() => toggleTeacher(tch.id)}
                                    aria-pressed={isSelected}
                                    className={`w-full px-3 py-2.5 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                                      isSelected
                                        ? 'bg-[var(--brand-soft)]'
                                        : 'hover:bg-slate-100/80 dark:hover:bg-surface-high/60'
                                    }`}
                                  >
                                    <span
                                      className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
                                        isSelected
                                          ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                                          : 'border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container'
                                      }`}
                                    >
                                      {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                    </span>
                                    <div
                                      style={{
                                        ['--tint-light' as string]: colors.bgLight,
                                        ['--tint-dark' as string]: colors.bgDark,
                                        ['--tint-border-light' as string]: colors.borderLight,
                                        ['--tint-border-dark' as string]: colors.borderDark,
                                      }}
                                      className="theme-tint-surface w-8 h-8 rounded-[8px] overflow-hidden border shrink-0 flex items-center justify-center"
                                    >
                                      {tch.avatarUrl ? (
                                        <img
                                          src={tch.avatarUrl}
                                          alt={tch.fullName}
                                          className="w-full h-full object-cover object-top"
                                        />
                                      ) : (
                                        <span className="text-[10px] font-bold text-slate-700 dark:text-white/90">
                                          {tch.fullName.slice(0, 2).toUpperCase()}
                                        </span>
                                      )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-semibold text-slate-900 dark:text-on-surface truncate">
                                        {tch.fullName}
                                        {!tch.isActive ? ' (Inactive)' : ''}
                                      </p>
                                      <p className="text-[11px] text-slate-500 dark:text-outline truncate">
                                        {tch.email}
                                      </p>
                                    </div>
                                    {isSelected && (
                                      <span className="text-[10.5px] font-semibold text-[var(--brand-text)] shrink-0">
                                        Assigned
                                      </span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </section>

              {/* Pricing Card */}
              <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                    Course Pricing
                  </h2>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer">
                    <input
                      type="checkbox"
                      checked={courseForm.isFree}
                      onChange={(e) => setCourseForm({ ...courseForm, isFree: e.target.checked })}
                      className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                    />
                    Free Course
                  </label>
                </div>

                {!courseForm.isFree && (() => {
                  const mrpNum = String(courseForm.originalPriceInr).trim() !== '' ? Number(courseForm.originalPriceInr) : undefined;
                  const liveDisc = computeCourseDiscount(false, Number(courseForm.priceInr), mrpNum);
                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant mb-1">
                            Original Price / MRP (₹) <span className="font-normal text-outline">(optional)</span>
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="1"
                            value={courseForm.originalPriceInr}
                            onChange={(e) => setCourseForm({ ...courseForm, originalPriceInr: e.target.value })}
                            placeholder="e.g., 4599"
                            className={`${THEME_INPUT_CLS} h-9 tabular-nums`}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant mb-1">
                            Selling Price (₹)
                          </label>
                          <input
                            type="number"
                            min={1}
                            step="1"
                            required
                            value={courseForm.priceInr}
                            onChange={(e) => setCourseForm({ ...courseForm, priceInr: Number(e.target.value) })}
                            placeholder="e.g., 2999"
                            className={`${THEME_INPUT_CLS} h-9 tabular-nums`}
                          />
                        </div>
                      </div>
                      {liveDisc.hasDiscount && liveDisc.originalPrice !== null ? (
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          Preview: {formatCoursePrice(false, liveDisc.sellingPrice)}{' '}
                          <span className="line-through text-slate-400 font-normal">
                            {formatCoursePrice(false, liveDisc.originalPrice)}
                          </span>{' '}
                          · {liveDisc.discountPercent}% OFF (Saves ₹{liveDisc.savingsAmount.toLocaleString('en-IN')})
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-outline">
                          Set Original Price higher than Selling Price to show a strikethrough discount &amp; % OFF badge.
                        </p>
                      )}
                    </div>
                  );
                })()}
              </section>
            </div>
          </div>

          {/* Dedicated Page Bottom Action Bar */}
          <div className="p-4 sm:px-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setCoursePageMode(null)}
              className="h-10 px-4 rounded-[11px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCourse}
              className="inline-flex items-center justify-center gap-2 min-w-[138px] h-10 px-5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-80 disabled:cursor-wait text-[var(--brand-on-primary)] text-xs font-semibold transition-all cursor-pointer"
            >
              {savingCourse && <ActionSpinner size="sm" />}
              <span>
                {savingCourse
                  ? coursePageMode === 'create'
                    ? 'Creating...'
                    : 'Saving...'
                  : coursePageMode === 'create'
                    ? 'Create Course'
                    : 'Save Changes'}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* PAGE 2: SUBJECTS ONLY (NO DUPLICATE BANNER OR POST-HEADER NAV) */}
      {viewLevel === 'subjects' && activeCourse && (
        courseSubjects.length === 0 ? (
          <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
            <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
              No subjects added yet
            </p>
            <p className="text-xs text-slate-500 dark:text-outline max-w-sm mx-auto">
              Add subjects to organize numbered chapters and MCQ sets inside {activeCourse.name}.
            </p>
            <button
              type="button"
              onClick={() => {
                setSubjectForm({ id: '', name: '', icon: DEFAULT_SUBJECT_ICON_PATH, iconBgColor: UNIFORM_SUBJECT_ICON_BG });
                setSubjectModalMode('create');
              }}
              className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add First Subject</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {courseSubjects.map((s) => {
              const chCount = data.chapters.filter((ch) => ch.subjectId === s.id).length;
              return (
                <div
                  key={s.id}
                  className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 flex items-center justify-between gap-3 hover:border-[var(--brand-border)] transition-colors duration-[120ms]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSubjectId(s.id);
                      setSelectedChapterId('');
                    }}
                    className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <SubjectIconTile icon={s.icon} bgColor={s.iconBgColor} size="md" alt={s.name} />
                    <div className="min-w-0">
                      <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface line-clamp-2">
                        {s.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-outline tabular-nums mt-0.5">
                        {chCount} {chCount === 1 ? 'chapter' : 'chapters'}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit subject ${s.name}`}
                      title={`Edit ${s.name}`}
                      onClick={() => {
                        setSubjectForm({
                          id: s.id,
                          name: s.name,
                          icon: s.icon || DEFAULT_SUBJECT_ICON_PATH,
                          iconBgColor: UNIFORM_SUBJECT_ICON_BG,
                        });
                        setSubjectModalMode('edit');
                      }}
                      className="h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:text-[var(--brand-text)] hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete subject ${s.name}`}
                      title={`Delete ${s.name}`}
                      onClick={() => deleteSubject(s)}
                      className="h-8 w-8 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* PAGE 3: NUMBERED CHAPTERS */}
      {viewLevel === 'chapters' && activeSubject && (
        <div className="space-y-3">
          {subjectChapters.length === 0 ? (
            <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
              No chapters yet. Click <strong>Add Chapter</strong> to create numbered chapters (1, 2, 3...).
            </div>
          ) : (
            <div className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container divide-y divide-slate-100 dark:divide-outline-variant overflow-hidden">
              {subjectChapters.map((ch) => {
                const setCount = data.mcqSets.filter((m) => m.chapterId === ch.id).length;
                return (
                  <div key={ch.id} className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-surface-high/40">
                    <button
                      type="button"
                      onClick={() => setSelectedChapterId(ch.id)}
                      className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <span className="w-9 h-9 rounded-[10px] bg-slate-100 dark:bg-surface-high font-display text-sm font-bold flex items-center justify-center shrink-0 tabular-nums text-slate-900 dark:text-on-surface">
                        {ch.sortOrder}
                      </span>
                      <div className="min-w-0">
                        <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate">
                          {ch.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-outline tabular-nums">
                          {setCount} MCQ {setCount === 1 ? 'set' : 'sets'} · {ch.isPublished ? 'Published' : 'Draft'}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit chapter ${ch.name}`}
                        title={`Edit ${ch.name}`}
                        onClick={() => {
                          setChapterForm({ id: ch.id, name: ch.name, sortOrder: ch.sortOrder, isPublished: ch.isPublished });
                          setChapterModalMode('edit');
                        }}
                        className="h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:text-[var(--brand-text)] hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete chapter ${ch.name}`}
                        title={`Delete ${ch.name}`}
                        onClick={() => deleteChapter(ch)}
                        className="h-8 w-8 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* PAGE 4: MCQ SETS */}
      {viewLevel === 'sets' && activeChapter && (
        <div className="space-y-3">
          {chapterSets.length === 0 ? (
            <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
              No MCQ sets yet. Click <strong>Add MCQ Set</strong> to create a test for this chapter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {chapterSets.map((m) => {
                const qCount = data.questions.filter((q) => q.mcqSetId === m.id).length;
                return (
                  <article key={m.id} className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] text-slate-500 dark:text-outline capitalize tabular-nums">
                          {m.status} · +{m.marksPerCorrect} / -{m.negativeMarking} · {m.durationMinutes || 30} min
                        </p>
                        <h3 className="font-display text-base font-bold mt-0.5 text-slate-900 dark:text-on-surface">{m.title}</h3>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Edit MCQ set ${m.title}`}
                          title={`Edit ${m.title}`}
                          onClick={() => openEditSetPage(m)}
                          className="h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:text-[var(--brand-text)] hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete MCQ set ${m.title}`}
                          title={`Delete ${m.title}`}
                          onClick={() => deleteSet(m)}
                          className="h-8 w-8 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {m.description && <p className="text-xs text-slate-500 dark:text-outline">{m.description}</p>}
                    <p className="text-xs text-slate-600 dark:text-on-surface-variant tabular-nums">
                      {qCount} {qCount === 1 ? 'question' : 'questions'} · {m.durationMinutes || 30} min · 1st attempt official
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenSetQuestions) {
                            onOpenSetQuestions(m.id);
                          } else {
                            setEditingQuestionsSetId(m.id);
                          }
                        }}
                        className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                      >
                        Manage Questions →
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveLeaderboardSetId(m.id)}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-slate-200 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer"
                      >
                        <Trophy className="w-3.5 h-3.5 text-amber-500" />
                        Leaderboard
                      </button>
                      {m.status !== 'archived' && (
                        <button
                          type="button"
                          onClick={() => {
                            setMcqAlertSet(m);
                            setMcqAlertMessage(data.mcqPublishMessageTemplate || DEFAULT_MCQ_PUBLISH_TEMPLATE);
                            setMcqAlertSaveDefault(false);
                          }}
                          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-slate-200 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer"
                        >
                          <Bell className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                          {m.status === 'draft' ? 'Publish & Notify' : 'Notify Students'}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* DEDICATED PAGE: CREATE / EDIT MCQ SET */}
      {viewLevel === 'set_form' && activeChapter && setPageMode && (
        <form onSubmit={saveSet} className="max-w-4xl space-y-5 animate-surface-enter">
          <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center shrink-0">
                <ListChecks className="w-4 h-4" />
              </span>
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  {setPageMode === 'create' ? 'New MCQ Set Configuration' : 'Edit MCQ Set Configuration'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-outline">
                  Chapter {activeChapter.sortOrder}: {activeChapter.name}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Set Title
                </label>
                <input
                  required
                  value={setForm.title}
                  onChange={(e) => setSetForm({ ...setForm, title: e.target.value })}
                  placeholder="e.g., Practice Test 1"
                  className={`${THEME_INPUT_CLS} h-10`}
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Description / Exam Instructions
                </label>
                <input
                  value={setForm.description}
                  onChange={(e) => setSetForm({ ...setForm, description: e.target.value })}
                  placeholder="Optional instructions shown before exam start"
                  className={`${THEME_INPUT_CLS} h-10`}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  +Marks Per Correct
                </label>
                <input
                  type="number"
                  step="0.25"
                  value={setForm.marksPerCorrect}
                  onChange={(e) => setSetForm({ ...setForm, marksPerCorrect: Number(e.target.value) })}
                  className={`${THEME_INPUT_CLS} h-10 tabular-nums`}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  -Negative Marking
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={setForm.negativeMarking}
                  onChange={(e) => setSetForm({ ...setForm, negativeMarking: Number(e.target.value) })}
                  className={`${THEME_INPUT_CLS} h-10 tabular-nums`}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Duration (Minutes)
                </label>
                <input
                  type="number"
                  min={1}
                  max={360}
                  value={setForm.durationMinutes}
                  onChange={(e) => setSetForm({ ...setForm, durationMinutes: Number(e.target.value) })}
                  className={`${THEME_INPUT_CLS} h-10 tabular-nums`}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Status
                </label>
                <CustomSelect
                  value={setForm.status}
                  onChange={(val) => setSetForm({ ...setForm, status: val as McqSet['status'] })}
                  options={[
                    { value: 'published', label: 'Published' },
                    { value: 'draft', label: 'Draft' },
                    { value: 'archived', label: 'Archived' },
                  ]}
                  ariaLabel="MCQ set status"
                />
              </div>
            </div>

            <div className="pt-2 space-y-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-on-surface-variant cursor-pointer">
                <input
                  type="checkbox"
                  checked={setForm.showExplanations}
                  onChange={(e) => setSetForm({ ...setForm, showExplanations: e.target.checked })}
                  className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                />
                Show answers &amp; explanations after submit
              </label>
              <p className="text-xs text-slate-500 dark:text-outline">
                First submitted attempt is recorded as the student&apos;s Official Attempt for the leaderboard. Unlimited reattempts allowed for practice.
              </p>
            </div>
          </section>

          {setForm.status === 'published' && (
            <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-on-surface cursor-pointer">
                <input
                  type="checkbox"
                  checked={setForm.notifyStudents}
                  onChange={(e) => setSetForm({ ...setForm, notifyStudents: e.target.checked })}
                  className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                />
                Notify enrolled students via Telegram bot on save
              </label>
              {setForm.notifyStudents && (
                <div className="space-y-2.5 pt-1">
                  <textarea
                    rows={4}
                    maxLength={1500}
                    value={setForm.customMessage}
                    onChange={(e) => setSetForm({ ...setForm, customMessage: e.target.value })}
                    placeholder="Write a custom message for enrolled students..."
                    className="w-full p-3 text-xs rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-on-surface-variant cursor-pointer">
                      <input
                        type="checkbox"
                        checked={setForm.saveTemplateAsDefault}
                        onChange={(e) => setSetForm({ ...setForm, saveTemplateAsDefault: e.target.checked })}
                        className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                      />
                      Save as default alert template
                    </label>
                    <button
                      type="button"
                      onClick={() => setSetForm({ ...setForm, customMessage: DEFAULT_MCQ_PUBLISH_TEMPLATE })}
                      className="text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                    >
                      Reset Message
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-outline">
                    Placeholders: <code>{'{studentName}'}</code>, <code>{'{courseName}'}</code>, <code>{'{chapterName}'}</code>, <code>{'{setTitle}'}</code>, <code>{'{questionCount}'}</code>, <code>{'{durationMinutes}'}</code>.
                  </p>
                </div>
              )}
            </section>
          )}

          <div className="p-4 sm:px-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setSetPageMode(null)}
              className="h-10 px-4 rounded-[11px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingSet}
              className="h-10 px-5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold transition-colors cursor-pointer"
            >
              {savingSet
                ? 'Saving...'
                : setPageMode === 'create'
                  ? setForm.status === 'published' && setForm.notifyStudents
                    ? 'Add & Notify Students'
                    : 'Add MCQ Set'
                  : setForm.status === 'published' && setForm.notifyStudents
                    ? 'Save & Notify Students'
                    : 'Save Set'}
            </button>
          </div>
        </form>
      )}

      {/* PAGE 4.5: INLINE MCQ QUESTION MANAGEMENT LOCKED TO CLICKED SET */}
      {viewLevel === 'questions' && activeQuestionsSet && (
        <McqManagerView initialSetId={activeQuestionsSet.id} lockToInitialSet />
      )}

      {/* PAGE 5: INDIVIDUAL MCQ SET READ-ONLY LEADERBOARD (SINGLE HEADER OWNED BY ADMINLAYOUT) */}
      {viewLevel === 'leaderboard' && activeLeaderboardSet && (
        <McqLeaderboardView
          mcqSetId={activeLeaderboardSet.id}
          mode="admin"
          refreshSignal={refreshSignal}
          hideHeader
          onBack={() => setActiveLeaderboardSetId('')}
        />
      )}

      {/* THEME-ORIENTED SUBJECT CREATE / EDIT MODAL OVERLAY */}
      {subjectModalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={subjectModalMode === 'create' ? 'Add Subject' : 'Edit Subject'}
          className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSubjectModalMode(null)}
        >
          <form
            onSubmit={saveSubject}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center">
                  <BookOpen className="w-4 h-4" />
                </span>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  {subjectModalMode === 'create' ? 'Add Subject' : 'Edit Subject'}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close subject dialog"
                onClick={() => setSubjectModalMode(null)}
                className="w-8 h-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-500 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Subject Name
                </label>
                <input
                  required
                  value={subjectForm.name}
                  onChange={(e) => setSubjectForm({ ...subjectForm, name: e.target.value })}
                  placeholder="e.g., Physics"
                  className={`${THEME_INPUT_CLS} h-10`}
                />
              </div>
              <SubjectIconPicker
                value={subjectForm.icon}
                onChange={(iconPath, bgLight) =>
                  setSubjectForm((f) => ({ ...f, icon: iconPath, iconBgColor: bgLight }))
                }
              />
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-low flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubjectModalMode(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
              >
                {subjectModalMode === 'create' ? 'Add Subject' : 'Save Subject'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* THEME-ORIENTED CHAPTER CREATE / EDIT MODAL OVERLAY */}
      {chapterModalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={chapterModalMode === 'create' ? 'Add Chapter' : 'Edit Chapter'}
          className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setChapterModalMode(null)}
        >
          <form
            onSubmit={saveChapter}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center">
                  <Layers className="w-4 h-4" />
                </span>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  {chapterModalMode === 'create' ? 'Add Chapter' : 'Edit Chapter'}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close chapter dialog"
                onClick={() => setChapterModalMode(null)}
                className="w-8 h-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-500 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    No.
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={chapterForm.sortOrder}
                    onChange={(e) => setChapterForm({ ...chapterForm, sortOrder: Number(e.target.value) })}
                    className={`${THEME_INPUT_CLS} h-10 tabular-nums`}
                  />
                </div>
                <div className="col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                    Chapter Name
                  </label>
                  <input
                    required
                    value={chapterForm.name}
                    onChange={(e) => setChapterForm({ ...chapterForm, name: e.target.value })}
                    placeholder="e.g., Laws of Motion"
                    className={`${THEME_INPUT_CLS} h-10`}
                  />
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-on-surface-variant cursor-pointer">
                <input
                  type="checkbox"
                  checked={chapterForm.isPublished}
                  onChange={(e) => setChapterForm({ ...chapterForm, isPublished: e.target.checked })}
                  className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                />
                Published (visible to enrolled students)
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-low flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setChapterModalMode(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
              >
                {chapterModalMode === 'create' ? 'Add Chapter' : 'Save Chapter'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* THEME-ORIENTED PUBLISH & NOTIFY ENROLLED STUDENTS MODAL */}
      {mcqAlertSet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Notify Enrolled Students"
          className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setMcqAlertSet(null)}
        >
          <form
            onSubmit={sendMcqAlert}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg my-auto rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center">
                  <Bell className="w-4 h-4" />
                </span>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  {mcqAlertSet.status === 'draft' ? 'Publish & Notify Enrolled Students' : 'Send Exam Alert to Enrolled Students'}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close notification dialog"
                onClick={() => setMcqAlertSet(null)}
                className="w-8 h-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-500 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-600 dark:text-on-surface-variant leading-relaxed">
                Deliver a direct 1-to-1 Telegram bot alert with a <strong>Start Exam Now</strong> button to every student actively enrolled in <strong>{activeCourse?.name}</strong> for <strong>{mcqAlertSet.title}</strong>.
              </p>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
                    Customizable Bot Message
                  </label>
                  <button
                    type="button"
                    onClick={() => setMcqAlertMessage(DEFAULT_MCQ_PUBLISH_TEMPLATE)}
                    className="text-[11px] font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                  >
                    Reset to Default
                  </button>
                </div>
                <textarea
                  required
                  rows={5}
                  maxLength={1500}
                  value={mcqAlertMessage}
                  onChange={(e) => setMcqAlertMessage(e.target.value)}
                  className="w-full p-3 text-xs rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
                <p className="text-[11px] text-slate-500 dark:text-outline mt-1.5">
                  Placeholders: <code>{'{studentName}'}</code>, <code>{'{courseName}'}</code>, <code>{'{chapterName}'}</code>, <code>{'{setTitle}'}</code>, <code>{'{questionCount}'}</code>, <code>{'{durationMinutes}'}</code>, <code>{'{marksPerCorrect}'}</code>, <code>{'{negativeMarking}'}</code>.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-on-surface-variant cursor-pointer">
                <input
                  type="checkbox"
                  checked={mcqAlertSaveDefault}
                  onChange={(e) => setMcqAlertSaveDefault(e.target.checked)}
                  className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                />
                Save this message as the platform default template
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-low flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMcqAlertSet(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={mcqAlertSending}
                className="inline-flex items-center gap-1.5 h-9 px-5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {mcqAlertSending
                  ? 'Sending Alerts...'
                  : mcqAlertSet.status === 'draft'
                    ? 'Publish & Send Bot Alert'
                    : 'Send Bot Alert Now'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
