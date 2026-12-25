import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  Copy,
  FolderOpen,
  ImagePlus,
  Pencil,
  Plus,
  Send,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { SUBJECT_ICONS, SubjectIcon } from '../SubjectIcon';
import { McqLeaderboardView } from '../McqLeaderboardView';
import { McqManagerView } from './McqManagerView';
import { CustomSelect } from '../CustomSelect';
import { DEFAULT_MCQ_PUBLISH_TEMPLATE } from '../../utils/mcqNotification';
import type { Chapter, Course, CourseEnrollment, McqSet, Question, Subject } from '../../shared/types';

interface CurriculumData {
  courses: Course[];
  subjects: Subject[];
  chapters: Chapter[];
  mcqSets: McqSet[];
  questions: Question[];
  enrollments: CourseEnrollment[];
  mcqPublishMessageTemplate?: string;
}

interface CoursesViewProps {
  onOpenSetQuestions?: (mcqSetId: string) => void;
  refreshSignal?: number;
}

const THUMBNAIL_PRESETS = [
  { label: 'Mathematics', url: '/src/assets/images/course_cds_math_1797940112630.jpg' },
  { label: 'Polity & Law', url: '/src/assets/images/course_indian_polity_1797940112138.jpg' },
  { label: 'Defence', url: '/src/assets/images/course_nda_prep_1797940112381.jpg' },
  { label: 'Foundation', url: '/src/assets/images/course_afcat_prep_1797940114283.jpg' },
];

function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxW = 800;
        const maxH = 600;
        const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * ratio);
        canvas.height = Math.round(img.height * ratio);
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable.'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function CoursesView({ onOpenSetQuestions, refreshSignal = 0 }: CoursesViewProps) {
  const [data, setData] = useState<CurriculumData | null>(null);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const [activeLeaderboardSetId, setActiveLeaderboardSetId] = useState('');
  const [editingQuestionsSetId, setEditingQuestionsSetId] = useState('');
  const [loading, setLoading] = useState(true);

  // Course Create / Edit Modal
  const [courseModalMode, setCourseModalMode] = useState<'create' | 'edit' | null>(null);
  const [courseForm, setCourseForm] = useState({
    id: '',
    name: '',
    description: '',
    thumbnailUrl: '',
    isFree: false,
    priceInr: 999,
    validityDays: 180,
    startDate: '',
    status: 'published' as Course['status'],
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

  // Subject Create / Edit Form
  const [subjectModalMode, setSubjectModalMode] = useState<'create' | 'edit' | null>(null);
  const [subjectForm, setSubjectForm] = useState({ id: '', name: '', icon: 'BookOpen' });

  // Chapter Create / Edit Form
  const [chapterModalMode, setChapterModalMode] = useState<'create' | 'edit' | null>(null);
  const [chapterForm, setChapterForm] = useState({ id: '', name: '', sortOrder: 1, isPublished: true });

  // MCQ Set Create / Edit Form
  const [setModalMode, setSetModalMode] = useState<'create' | 'edit' | null>(null);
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

  if (!data) {
    return <AppPreloader variant="storefront" fullScreen={false} message="Loading courses..." />;
  }

  const activeCourse = data.courses.find((c) => c.id === selectedCourseId);
  const activeSubject = data.subjects.find((s) => s.id === selectedSubjectId);
  const activeChapter = data.chapters.find((c) => c.id === selectedChapterId);
  const activeLeaderboardSet = data.mcqSets.find((m) => m.id === activeLeaderboardSetId && m.chapterId === selectedChapterId);
  const activeQuestionsSet = data.mcqSets.find((m) => m.id === editingQuestionsSetId && m.chapterId === selectedChapterId);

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
      isFree: false,
      priceInr: 999,
      validityDays: 180,
      startDate: new Date().toISOString().slice(0, 10),
      status: 'published',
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
    setCourseModalMode('create');
  };

  const openEditCourse = (c: Course) => {
    setCourseForm({
      id: c.id,
      name: c.name,
      description: c.description,
      thumbnailUrl: c.thumbnailUrl || '',
      isFree: c.isFree,
      priceInr: c.priceInr,
      validityDays: c.validityDays,
      startDate: c.startDate ? c.startDate.slice(0, 10) : '',
      status: c.status,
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
    setCourseModalMode('edit');
  };

  const handleThumbUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setCourseForm((f) => ({ ...f, thumbnailUrl: dataUrl }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load image.');
    }
  };

  const saveCourse = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: courseForm.name.trim(),
        description: courseForm.description.trim(),
        thumbnailUrl: courseForm.thumbnailUrl.trim(),
        isFree: courseForm.isFree,
        priceInr: courseForm.isFree ? 0 : Number(courseForm.priceInr),
        validityDays: Number(courseForm.validityDays),
        startDate: courseForm.startDate.trim() || undefined,
        status: courseForm.status,
      };
      if (courseModalMode === 'create') {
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
      } else if (courseModalMode === 'edit') {
        await adminApi.patch(`/api/admin/courses/${courseForm.id}`, payload);
        flash(`Updated "${payload.name}".`);
      }
      setCourseModalMode(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save course.');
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
        });
        flash(`Added subject "${subjectForm.name.trim()}".`);
      } else if (subjectModalMode === 'edit') {
        await adminApi.patch(`/api/admin/subjects/${subjectForm.id}`, {
          name: subjectForm.name.trim(),
          icon: subjectForm.icon,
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
        practiceAttemptLimit: 0, // Unlimited practice reattempts; 1st attempt is official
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
      if (setModalMode === 'create') {
        const res = await adminApi.post<{ notificationDelivery?: typeof delivery }>('/api/admin/mcq-sets', {
          chapterId: selectedChapterId,
          ...payload,
        });
        delivery = res.notificationDelivery;
        flash(`Created MCQ set "${payload.title}".`);
      } else if (setModalMode === 'edit') {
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
      setSetModalMode(null);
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

  // Breadcrumb level
  const viewLevel: 'courses' | 'subjects' | 'chapters' | 'sets' | 'questions' | 'leaderboard' = !activeCourse
    ? 'courses'
    : !activeSubject
      ? 'subjects'
      : !activeChapter
        ? 'chapters'
        : activeQuestionsSet
          ? 'questions'
          : activeLeaderboardSet
            ? 'leaderboard'
            : 'sets';

  return (
    <div className="space-y-6">
      {/* Breadcrumb + Primary Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <nav className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-500">
            <button
              type="button"
              onClick={() => {
                setSelectedCourseId('');
                setSelectedSubjectId('');
                setSelectedChapterId('');
                setActiveLeaderboardSetId('');
              }}
              className="hover:text-[var(--brand-text)]"
            >
              Courses
            </button>
            {activeCourse && (
              <>
                <ChevronRight className="w-3.5 h-3.5" />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubjectId('');
                    setSelectedChapterId('');
                    setActiveLeaderboardSetId('');
                  }}
                  className="hover:text-[var(--brand-text)]"
                >
                  {activeCourse.name}
                </button>
              </>
            )}
            {activeSubject && (
              <>
                <ChevronRight className="w-3.5 h-3.5" />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedChapterId('');
                    setActiveLeaderboardSetId('');
                  }}
                  className="hover:text-[var(--brand-text)]"
                >
                  {activeSubject.name}
                </button>
              </>
            )}
            {activeChapter && (
              <>
                <ChevronRight className="w-3.5 h-3.5" />
                <button
                  type="button"
                  onClick={() => {
                    setActiveLeaderboardSetId('');
                    setEditingQuestionsSetId('');
                  }}
                  className={!activeLeaderboardSet && !activeQuestionsSet ? 'text-slate-900 dark:text-slate-100 font-semibold' : 'hover:text-[var(--brand-text)]'}
                >
                  {activeChapter.sortOrder}. {activeChapter.name}
                </button>
              </>
            )}
            {activeQuestionsSet && (
              <>
                <ChevronRight className="w-3.5 h-3.5" />
                <span className="text-slate-600 dark:text-slate-300">{activeQuestionsSet.title}</span>
                <ChevronRight className="w-3.5 h-3.5" />
                <span className="text-slate-900 dark:text-slate-100 font-semibold">Questions</span>
              </>
            )}
            {activeLeaderboardSet && (
              <>
                <ChevronRight className="w-3.5 h-3.5" />
                <span className="text-slate-600 dark:text-slate-300">{activeLeaderboardSet.title}</span>
                <ChevronRight className="w-3.5 h-3.5" />
                <span className="text-slate-900 dark:text-slate-100 font-semibold">Leaderboard</span>
              </>
            )}
          </nav>
          <h2 className="font-display text-2xl font-bold tracking-tight">
            {viewLevel === 'courses' && 'Course Management'}
            {viewLevel === 'subjects' && activeCourse?.name}
            {viewLevel === 'chapters' && activeSubject?.name}
            {viewLevel === 'sets' && `${activeChapter?.sortOrder}. ${activeChapter?.name}`}
            {viewLevel === 'questions' && `${activeQuestionsSet?.title} — Questions`}
            {viewLevel === 'leaderboard' && `${activeLeaderboardSet?.title} — Leaderboard`}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewLevel === 'courses' && (
            <button type="button" onClick={openCreateCourse} className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-medium">
              <Plus className="w-4 h-4" /> Create Course
            </button>
          )}
          {viewLevel === 'subjects' && activeCourse && (
            <>
              <button type="button" onClick={() => setSelectedCourseId('')} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">
                <ArrowLeft className="w-3.5 h-3.5" /> All Courses
              </button>
              <button type="button" onClick={() => openEditCourse(activeCourse)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[12px] border border-[var(--brand-border)] text-[var(--brand-text)] hover:bg-[var(--brand-soft)] text-xs font-semibold">
                <Pencil className="w-3.5 h-3.5" /> Edit Course
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubjectForm({ id: '', name: '', icon: 'BookOpen' });
                  setSubjectModalMode('create');
                }}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" /> Add Subject
              </button>
            </>
          )}
          {viewLevel === 'chapters' && (
            <>
              <button type="button" onClick={() => setSelectedSubjectId('')} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">
                <ArrowLeft className="w-3.5 h-3.5" /> Back to Subjects
              </button>
              <button
                type="button"
                onClick={() => {
                  setChapterForm({ id: '', name: '', sortOrder: subjectChapters.length + 1, isPublished: true });
                  setChapterModalMode('create');
                }}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" /> Add Chapter
              </button>
            </>
          )}
          {viewLevel === 'sets' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setSelectedChapterId('');
                  setActiveLeaderboardSetId('');
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back to Chapters
              </button>
              <button
                type="button"
                onClick={() => {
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
                  setSetModalMode('create');
                }}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" /> Add MCQ Set
              </button>
            </>
          )}
          {viewLevel === 'questions' && (
            <button
              type="button"
              onClick={() => {
                setEditingQuestionsSetId('');
                load().catch(() => {});
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to MCQ Sets
            </button>
          )}
          {viewLevel === 'leaderboard' && (
            <button
              type="button"
              onClick={() => setActiveLeaderboardSetId('')}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to MCQ Sets
            </button>
          )}
        </div>
      </div>

      {/* PAGE 1: COURSES GRID */}
      {viewLevel === 'courses' && (
        data.courses.length === 0 ? (
          <div className="p-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center space-y-3">
            <FolderOpen className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-medium">No courses created yet</p>
            <p className="text-xs text-slate-500">Create your first course with a thumbnail, then add subjects, numbered chapters, and MCQ sets.</p>
            <button type="button" onClick={openCreateCourse} className="h-9 px-4 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-medium">
              Create First Course
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {data.courses.map((course) => {
              const enrolled = data.enrollments.filter((e) => e.courseId === course.id && e.status === 'active').length;
              const subCount = data.subjects.filter((s) => s.courseId === course.id).length;
              return (
                <article key={course.id} className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden flex flex-col hover:border-[var(--brand-border)] transition-colors duration-[120ms]">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCourseId(course.id);
                      setSelectedSubjectId('');
                      setSelectedChapterId('');
                    }}
                    className="text-left flex-1 flex flex-col"
                  >
                    <div className="aspect-[4/3] bg-slate-200 dark:bg-slate-800 overflow-hidden w-full">
                      {course.thumbnailUrl ? (
                        <img src={course.thumbnailUrl} alt={course.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-400">
                          <ImagePlus className="w-8 h-8" />
                        </div>
                      )}
                    </div>
                    <div className="p-4 flex-1 flex flex-col">
                      <p className="text-[11px] font-medium text-slate-500 capitalize">
                        {course.status} · {course.isFree ? 'Free' : `₹${course.priceInr}`} · {course.validityDays}d validity
                      </p>
                      <h3 className="mt-1 font-display text-base font-semibold">{course.name}</h3>
                      <p className="mt-1 text-xs text-slate-500 line-clamp-2 flex-1">{course.description || 'Click to open subjects & manage content.'}</p>
                      <p className="mt-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        {enrolled} enrolled · {subCount} {subCount === 1 ? 'subject' : 'subjects'}
                      </p>
                    </div>
                  </button>
                  <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                    <button type="button" onClick={() => openEditCourse(course)} className="inline-flex items-center gap-1 font-semibold text-[var(--brand-text)] hover:underline">
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => duplicateCourse(course.id)} aria-label={`Duplicate ${course.name}`} className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100">
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => deleteCourse(course)} aria-label={`Delete ${course.name}`} className="p-1 text-slate-500 hover:text-red-700 dark:hover:text-red-400">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      )}

      {/* PAGE 2: COURSE DETAILS BANNER + SUBJECTS WITH ICONS */}
      {viewLevel === 'subjects' && activeCourse && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col md:flex-row gap-5 items-start">
            <div className="w-full md:w-52 aspect-[4/3] rounded-lg bg-slate-200 dark:bg-slate-800 overflow-hidden shrink-0">
              {activeCourse.thumbnailUrl ? (
                <img src={activeCourse.thumbnailUrl} alt={activeCourse.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-slate-400"><ImagePlus className="w-8 h-8" /></div>
              )}
            </div>
            <div className="flex-1 space-y-2">
              <p className="text-xs text-slate-500 capitalize">
                {activeCourse.status} · {activeCourse.isFree ? 'Free Course' : `₹${activeCourse.priceInr}`} · Validity: {activeCourse.validityDays} days
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">{activeCourse.description || 'No description added yet.'}</p>
              <div className="flex flex-wrap gap-2 pt-2">
                <button type="button" onClick={() => openEditCourse(activeCourse)} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium">
                  <Pencil className="w-3.5 h-3.5" /> Edit Course & Thumbnail
                </button>
                <button type="button" onClick={() => deleteCourse(activeCourse)} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium">
                  <Trash2 className="w-3.5 h-3.5" /> Delete Course
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold">Subjects ({courseSubjects.length})</h3>
            {courseSubjects.length === 0 ? (
              <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-xs text-slate-500">
                No subjects yet. Click <strong>Add Subject</strong> and choose an icon.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {courseSubjects.map((s) => {
                  const chCount = data.chapters.filter((ch) => ch.subjectId === s.id).length;
                  return (
                    <div key={s.id} className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 flex items-center justify-between gap-3 hover:border-[var(--brand-border)] transition-colors duration-[120ms]">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSubjectId(s.id);
                          setSelectedChapterId('');
                        }}
                        className="flex items-center gap-3 text-left flex-1 min-w-0"
                      >
                        <div className="w-11 h-11 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                          <SubjectIcon name={s.icon} className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-display text-sm font-semibold truncate">{s.name}</p>
                          <p className="text-xs text-slate-500 tabular-nums">{chCount} {chCount === 1 ? 'chapter' : 'chapters'}</p>
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={`Edit subject ${s.name}`}
                          onClick={() => {
                            setSubjectForm({ id: s.id, name: s.name, icon: s.icon || 'BookOpen' });
                            setSubjectModalMode('edit');
                          }}
                          className="p-1.5 text-slate-500 hover:text-[var(--brand-text)]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" aria-label={`Delete subject ${s.name}`} onClick={() => deleteSubject(s)} className="p-1.5 text-slate-400 hover:text-red-600">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* PAGE 3: NUMBERED CHAPTERS */}
      {viewLevel === 'chapters' && activeSubject && (
        <div className="space-y-3">
          {subjectChapters.length === 0 ? (
            <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-xs text-slate-500">
              No chapters yet. Click <strong>Add Chapter</strong> to create numbered chapters (1, 2, 3...).
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
              {subjectChapters.map((ch) => {
                const setCount = data.mcqSets.filter((m) => m.chapterId === ch.id).length;
                return (
                  <div key={ch.id} className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <button
                      type="button"
                      onClick={() => setSelectedChapterId(ch.id)}
                      className="flex items-center gap-3 text-left flex-1 min-w-0"
                    >
                      <span className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-sm font-bold flex items-center justify-center shrink-0 tabular-nums">
                        {ch.sortOrder}
                      </span>
                      <div className="min-w-0">
                        <p className="font-display text-sm font-semibold truncate">{ch.name}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {setCount} MCQ {setCount === 1 ? 'set' : 'sets'} · {ch.isPublished ? 'Published' : 'Draft'}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit chapter ${ch.name}`}
                        onClick={() => {
                          setChapterForm({ id: ch.id, name: ch.name, sortOrder: ch.sortOrder, isPublished: ch.isPublished });
                          setChapterModalMode('edit');
                        }}
                        className="p-1.5 text-slate-500 hover:text-[var(--brand-text)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" aria-label={`Delete chapter ${ch.name}`} onClick={() => deleteChapter(ch)} className="p-1.5 text-slate-400 hover:text-red-600">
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
            <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-xs text-slate-500">
              No MCQ sets yet. Click <strong>Add MCQ Set</strong> to create a test for this chapter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {chapterSets.map((m) => {
                const qCount = data.questions.filter((q) => q.mcqSetId === m.id).length;
                return (
                  <article key={m.id} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] text-slate-500 capitalize">
                          {m.status} · +{m.marksPerCorrect} / -{m.negativeMarking} · {m.durationMinutes || 30} min
                        </p>
                        <h3 className="font-display text-base font-semibold mt-0.5">{m.title}</h3>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit MCQ set ${m.title}`}
                          onClick={() => {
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
                            setSetModalMode('edit');
                          }}
                          className="p-1.5 text-slate-500 hover:text-[var(--brand-text)]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" aria-label={`Delete MCQ set ${m.title}`} onClick={() => deleteSet(m)} className="p-1.5 text-slate-400 hover:text-red-600">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {m.description && <p className="text-xs text-slate-500">{m.description}</p>}
                    <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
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
                        className="h-9 px-4 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-medium"
                      >
                        Manage Questions →
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveLeaderboardSetId(m.id)}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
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
                          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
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

      {/* PAGE 4.5: INLINE MCQ QUESTION MANAGEMENT INSIDE CHAPTER */}
      {viewLevel === 'questions' && activeQuestionsSet && (
        <McqManagerView initialSetId={activeQuestionsSet.id} />
      )}

      {/* PAGE 5: INDIVIDUAL MCQ SET READ-ONLY LEADERBOARD */}
      {viewLevel === 'leaderboard' && activeLeaderboardSet && (
        <McqLeaderboardView
          mcqSetId={activeLeaderboardSet.id}
          mode="admin"
          refreshSignal={refreshSignal}
          onBack={() => setActiveLeaderboardSetId('')}
        />
      )}

      {/* COURSE CREATE / EDIT MODAL */}
      {courseModalMode && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={saveCourse} className="w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">
                {courseModalMode === 'create' ? 'Create Course' : 'Edit Course & Thumbnail'}
              </h3>
              <button type="button" onClick={() => setCourseModalMode(null)} className="p-1 text-slate-500 hover:text-slate-900"><X className="w-5 h-5" /></button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Course Name</label>
                <input required value={courseForm.name} onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })} placeholder="e.g., General Knowledge Mastery" className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Description</label>
                <textarea rows={2} value={courseForm.description} onChange={(e) => setCourseForm({ ...courseForm, description: e.target.value })} placeholder="Chapter-wise MCQ practice and ranked tests." className="w-full p-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>

              {/* Thumbnail Section */}
              <div className="sm:col-span-2 space-y-2.5">
                <label className="block text-xs font-medium">Course Thumbnail</label>
                <div className="flex flex-col sm:flex-row gap-3 items-start">
                  <div className="w-36 aspect-[4/3] rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0">
                    {courseForm.thumbnailUrl ? (
                      <img src={courseForm.thumbnailUrl} alt="Preview" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400"><ImagePlus className="w-6 h-6" /></div>
                    )}
                  </div>
                  <div className="flex-1 w-full space-y-2">
                    <input
                      value={courseForm.thumbnailUrl}
                      onChange={(e) => setCourseForm({ ...courseForm, thumbnailUrl: e.target.value })}
                      placeholder="Paste https:// image URL or upload below"
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
                      <ImagePlus className="w-3.5 h-3.5" /> Upload Image File
                      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleThumbUpload} className="hidden" />
                    </label>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {THUMBNAIL_PRESETS.map((p) => (
                        <button
                          key={p.url}
                          type="button"
                          onClick={() => setCourseForm({ ...courseForm, thumbnailUrl: p.url })}
                          className={`px-2 py-1 text-[11px] rounded-[8px] border ${courseForm.thumbnailUrl === p.url ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold' : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant'}`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Start Date</label>
                <input type="date" value={courseForm.startDate} onChange={(e) => setCourseForm({ ...courseForm, startDate: e.target.value })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Validity (Days)</label>
                <input type="number" min={1} max={1825} value={courseForm.validityDays} onChange={(e) => setCourseForm({ ...courseForm, validityDays: Number(e.target.value) })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Status</label>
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
              <div className="sm:col-span-2 flex items-center gap-4">
                <label className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={courseForm.isFree} onChange={(e) => setCourseForm({ ...courseForm, isFree: e.target.checked })} />
                  Free Course
                </label>
                {!courseForm.isFree && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">Price (₹)</span>
                    <input type="number" min={1} value={courseForm.priceInr} onChange={(e) => setCourseForm({ ...courseForm, priceInr: Number(e.target.value) })} className="w-32 h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums" />
                  </div>
                )}
              </div>

              {courseModalMode === 'create' && (
                <div className="sm:col-span-2 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <p className="text-xs font-semibold">Prepare Telegram Group for this course</p>
                      <p className="text-[11px] text-slate-500">Set group title, photo, bio &amp; enrollment guard upfront — auto-applied when you add the bot.</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={courseForm.enableGroupSetup}
                      onChange={(e) =>
                        setCourseForm((f) => ({
                          ...f,
                          enableGroupSetup: e.target.checked,
                          groupName: f.groupName || (f.name ? `${f.name} Official Group` : ''),
                          groupDescription: f.groupDescription || f.description.slice(0, 255),
                        }))
                      }
                      className="accent-[var(--brand-primary)] w-4 h-4 shrink-0"
                    />
                  </label>
                  {courseForm.enableGroupSetup && (
                    <div className="p-3.5 rounded-xl border border-[var(--brand-border)] bg-[var(--brand-soft)] space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          value={courseForm.groupName}
                          onChange={(e) => setCourseForm((f) => ({ ...f, groupName: e.target.value }))}
                          placeholder={`${courseForm.name || 'Course'} Official Group`}
                          maxLength={128}
                          className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        <label className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium cursor-pointer">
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
                                const url = await resizeImageToDataUrl(file);
                                setCourseForm((f) => ({ ...f, groupPhotoUrl: url }));
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'Unable to load group image.');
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
                        className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <div className="flex flex-wrap gap-3 text-[11px]">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={courseForm.strictEnrollmentGuard} onChange={(e) => setCourseForm((f) => ({ ...f, strictEnrollmentGuard: e.target.checked }))} className="accent-[var(--brand-primary)]" />
                          Enrollment Guard
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={courseForm.autoRemoveOnExpiry} onChange={(e) => setCourseForm((f) => ({ ...f, autoRemoveOnExpiry: e.target.checked }))} className="accent-[var(--brand-primary)]" />
                          Auto-remove on expiry
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={courseForm.chatLocked} onChange={(e) => setCourseForm((f) => ({ ...f, chatLocked: e.target.checked }))} className="accent-[var(--brand-primary)]" />
                          Announcement-only
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={courseForm.protectContent} onChange={(e) => setCourseForm((f) => ({ ...f, protectContent: e.target.checked }))} className="accent-[var(--brand-primary)]" />
                          Protect content
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCourseModalMode(null)} className="h-9 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
              <button type="submit" className="h-9 px-5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-medium">
                {courseModalMode === 'create' ? 'Create Course' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBJECT CREATE / EDIT MODAL WITH ICON PICKER */}
      {subjectModalMode && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={saveSubject} className="w-full max-w-md p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">{subjectModalMode === 'create' ? 'Add Subject' : 'Edit Subject'}</h3>
              <button type="button" onClick={() => setSubjectModalMode(null)} className="p-1 text-slate-500"><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Subject Name</label>
              <input required value={subjectForm.name} onChange={(e) => setSubjectForm({ ...subjectForm, name: e.target.value })} placeholder="e.g., Physics" className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-2">Choose Subject Icon</label>
              <div className="grid grid-cols-4 gap-2">
                {SUBJECT_ICONS.map((ic) => (
                  <button
                    key={ic.name}
                    type="button"
                    onClick={() => setSubjectForm({ ...subjectForm, icon: ic.name })}
                    className={`p-2.5 rounded-lg border flex flex-col items-center gap-1 text-[10px] transition-colors ${
                      subjectForm.icon === ic.name
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <SubjectIcon name={ic.name} className="w-4 h-4" />
                    <span className="truncate max-w-full">{ic.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSubjectModalMode(null)} className="h-9 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
              <button type="submit" className="h-9 px-5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-medium">
                {subjectModalMode === 'create' ? 'Add Subject' : 'Save Subject'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CHAPTER CREATE / EDIT MODAL */}
      {chapterModalMode && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={saveChapter} className="w-full max-w-md p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">{chapterModalMode === 'create' ? 'Add Chapter' : 'Edit Chapter'}</h3>
              <button type="button" onClick={() => setChapterModalMode(null)} className="p-1 text-slate-500"><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">No.</label>
                <input type="number" min={1} required value={chapterForm.sortOrder} onChange={(e) => setChapterForm({ ...chapterForm, sortOrder: Number(e.target.value) })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums" />
              </div>
              <div className="col-span-3">
                <label className="block text-xs font-medium mb-1">Chapter Name</label>
                <input required value={chapterForm.name} onChange={(e) => setChapterForm({ ...chapterForm, name: e.target.value })} placeholder="e.g., Laws of Motion" className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-sm">
              <input type="checkbox" checked={chapterForm.isPublished} onChange={(e) => setChapterForm({ ...chapterForm, isPublished: e.target.checked })} />
              Published (visible to enrolled students)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setChapterModalMode(null)} className="h-9 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
              <button type="submit" className="h-9 px-5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-medium">
                {chapterModalMode === 'create' ? 'Add Chapter' : 'Save Chapter'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MCQ SET CREATE / EDIT MODAL */}
      {setModalMode && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={saveSet} className="w-full max-w-lg my-auto p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">{setModalMode === 'create' ? 'Add MCQ Set' : 'Edit MCQ Set'}</h3>
              <button type="button" onClick={() => setSetModalMode(null)} className="p-1 text-slate-500"><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Set Title</label>
              <input required value={setForm.title} onChange={(e) => setSetForm({ ...setForm, title: e.target.value })} placeholder="e.g., Practice Test 1" className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Description</label>
              <input value={setForm.description} onChange={(e) => setSetForm({ ...setForm, description: e.target.value })} placeholder="Optional instructions" className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">+Marks</label>
                <input type="number" step="0.25" value={setForm.marksPerCorrect} onChange={(e) => setSetForm({ ...setForm, marksPerCorrect: Number(e.target.value) })} className="w-full h-9 px-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">-Negative</label>
                <input type="number" step="0.01" value={setForm.negativeMarking} onChange={(e) => setSetForm({ ...setForm, negativeMarking: Number(e.target.value) })} className="w-full h-9 px-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Time (min)</label>
                <input type="number" min={1} max={360} value={setForm.durationMinutes} onChange={(e) => setSetForm({ ...setForm, durationMinutes: Number(e.target.value) })} className="w-full h-9 px-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Status</label>
                <CustomSelect
                  size="sm"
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
            <label className="inline-flex items-center gap-2 text-xs">
              <input type="checkbox" checked={setForm.showExplanations} onChange={(e) => setSetForm({ ...setForm, showExplanations: e.target.checked })} />
              Show answers &amp; explanations after submit
            </label>

            {setForm.status === 'published' && (
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
                <label className="inline-flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={setForm.notifyStudents}
                    onChange={(e) => setSetForm({ ...setForm, notifyStudents: e.target.checked })}
                  />
                  Notify enrolled students via Telegram bot on save
                </label>
                {setForm.notifyStudents && (
                  <>
                    <textarea
                      rows={4}
                      maxLength={1500}
                      value={setForm.customMessage}
                      onChange={(e) => setSetForm({ ...setForm, customMessage: e.target.value })}
                      placeholder="Write a custom message for enrolled students..."
                      className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                        <input
                          type="checkbox"
                          checked={setForm.saveTemplateAsDefault}
                          onChange={(e) => setSetForm({ ...setForm, saveTemplateAsDefault: e.target.checked })}
                        />
                        Save as default alert template
                      </label>
                      <button
                        type="button"
                        onClick={() => setSetForm({ ...setForm, customMessage: DEFAULT_MCQ_PUBLISH_TEMPLATE })}
                        className="text-[11px] font-medium text-[var(--brand-text)] hover:underline"
                      >
                        Reset Message
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Placeholders: <code className="font-mono">{'{studentName}'}</code>, <code className="font-mono">{'{courseName}'}</code>, <code className="font-mono">{'{chapterName}'}</code>, <code className="font-mono">{'{setTitle}'}</code>, <code className="font-mono">{'{questionCount}'}</code>, <code className="font-mono">{'{durationMinutes}'}</code>.
                    </p>
                  </>
                )}
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              First submitted attempt is recorded as the student&apos;s Official Attempt for the leaderboard. Unlimited reattempts allowed for practice.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSetModalMode(null)} className="h-9 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
              <button type="submit" disabled={savingSet} className="h-9 px-5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-medium">
                {savingSet
                  ? 'Saving...'
                  : setModalMode === 'create'
                    ? setForm.status === 'published' && setForm.notifyStudents
                      ? 'Add & Notify Students'
                      : 'Add MCQ Set'
                    : setForm.status === 'published' && setForm.notifyStudents
                      ? 'Save & Notify Students'
                      : 'Save Set'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PUBLISH & NOTIFY ENROLLED STUDENTS MODAL */}
      {mcqAlertSet && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={sendMcqAlert} className="w-full max-w-lg my-auto p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">
                {mcqAlertSet.status === 'draft' ? 'Publish & Notify Enrolled Students' : 'Send Exam Alert to Enrolled Students'}
              </h3>
              <button type="button" onClick={() => setMcqAlertSet(null)} className="p-1 text-slate-500"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Deliver a direct 1-to-1 Telegram bot alert with a <strong>Start Exam Now</strong> button to every student actively enrolled in <strong>{activeCourse?.name}</strong> for <strong>{mcqAlertSet.title}</strong>.
            </p>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium">Customizable Bot Message</label>
                <button
                  type="button"
                  onClick={() => setMcqAlertMessage(DEFAULT_MCQ_PUBLISH_TEMPLATE)}
                  className="text-[11px] font-medium text-[var(--brand-text)] hover:underline"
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
                className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Placeholders: <code className="font-mono">{'{studentName}'}</code>, <code className="font-mono">{'{courseName}'}</code>, <code className="font-mono">{'{chapterName}'}</code>, <code className="font-mono">{'{setTitle}'}</code>, <code className="font-mono">{'{questionCount}'}</code>, <code className="font-mono">{'{durationMinutes}'}</code>, <code className="font-mono">{'{marksPerCorrect}'}</code>, <code className="font-mono">{'{negativeMarking}'}</code>.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={mcqAlertSaveDefault}
                onChange={(e) => setMcqAlertSaveDefault(e.target.checked)}
              />
              Save this message as the platform default template
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setMcqAlertSet(null)} className="h-9 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
              <button
                type="submit"
                disabled={mcqAlertSending}
                className="inline-flex items-center gap-1.5 h-9 px-5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold"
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
