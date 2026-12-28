import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Bell,
  BookOpen,
  ChevronRight,
  Download,
  FileText,
  FolderOpen,
  Link2,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { downloadProtectedFile, teacherApi } from '../../lib/api';
import { readFileAsDataUrl } from '../../utils/mediaUpload';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { ActionSpinner } from '../ActionLoaderViewport';
import { SubjectIconPicker, SubjectIconTile } from '../SubjectIcon';
import { CustomSelect } from '../CustomSelect';
import { DEFAULT_SUBJECT_ICON_PATH, UNIFORM_SUBJECT_ICON_BG } from '../../utils/subjectIcons';
import { TeacherAnnouncementsView } from './TeacherAnnouncementsView';
import type { TeacherHeaderOverride } from './TeacherLayout';
import type { ParsedCsvRow } from '../../utils/examEngine';
import type {
  Chapter,
  McqSet,
  Question,
  StudyMaterial,
  Subject,
} from '../../shared/types';

interface AssignedCourseMeta {
  id: string;
  name: string;
  description?: string;
  thumbnailUrl?: string;
  status: string;
  studentCount?: number;
  subjectCount?: number;
  chapterCount?: number;
  mcqSetCount?: number;
  hasTelegramGroup?: boolean;
  telegramGroupName?: string;
  categoryName?: string;
  categoryIconUrl?: string;
  categoryBgColor?: string;
  subcategoryName?: string;
}

interface CourseWorkspaceData {
  course: AssignedCourseMeta;
  subjects: Subject[];
  chapters: Chapter[];
  mcqSets: McqSet[];
  questions: Question[];
  studyMaterials: StudyMaterial[];
}

interface EnrolledStudentRow {
  enrollmentId: string;
  studentId: string;
  name: string;
  email: string;
  mobile: string;
  avatarUrl: string;
  telegramUsername: string;
  grantedAt: string;
  expiresAt: string;
  accessStatus: string;
}

interface TeacherCoursesViewProps {
  initialCourseId?: string;
  onConsumeInitialCourse?: () => void;
  onHeaderChange?: (override: TeacherHeaderOverride | null) => void;
  refreshSignal?: number;
}

const INPUT_CLS =
  'w-full px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]';

export function TeacherCoursesView({
  initialCourseId = '',
  onConsumeInitialCourse,
  onHeaderChange,
  refreshSignal = 0,
}: TeacherCoursesViewProps) {
  const [courses, setCourses] = useState<AssignedCourseMeta[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  // Drill-down page state (mirrors Admin: Courses -> Course -> Subject -> Chapter -> MCQ Set)
  const [selectedCourseId, setSelectedCourseId] = useState(initialCourseId);
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const [selectedSetId, setSelectedSetId] = useState('');
  const [courseTab, setCourseTab] = useState<'subjects' | 'students' | 'announcements'>('subjects');

  const [workspace, setWorkspace] = useState<CourseWorkspaceData | null>(null);
  const [courseSearch, setCourseSearch] = useState('');

  // Enrolled students
  const [students, setStudents] = useState<EnrolledStudentRow[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentStatus, setStudentStatus] = useState('all');

  // Subject modal
  const [subjectModal, setSubjectModal] = useState<'create' | 'edit' | null>(null);
  const [subjectForm, setSubjectForm] = useState({
    id: '',
    name: '',
    icon: DEFAULT_SUBJECT_ICON_PATH,
    iconBgColor: UNIFORM_SUBJECT_ICON_BG,
  });

  // Chapter modal
  const [chapterModal, setChapterModal] = useState<'create' | 'edit' | null>(null);
  const [chapterForm, setChapterForm] = useState({
    id: '',
    name: '',
    content: '',
    sortOrder: 1,
    isPublished: true,
  });

  // Material modal
  const [materialModal, setMaterialModal] = useState(false);
  const [matForm, setMatForm] = useState<{
    title: string;
    description: string;
    materialType: 'pdf' | 'note' | 'link' | 'image';
    externalUrl: string;
    file?: { dataUrl: string; originalFilename: string };
  }>({ title: '', description: '', materialType: 'pdf', externalUrl: '' });
  const [savingMat, setSavingMat] = useState(false);

  // MCQ Set modal
  const [setModal, setSetModal] = useState<'create' | 'edit' | null>(null);
  const [setForm, setSetForm] = useState({
    id: '',
    title: '',
    description: '',
    marksPerCorrect: 2,
    negativeMarking: 0.66,
    durationMinutes: 30,
    showExplanations: true,
    status: 'published' as McqSet['status'],
  });

  // Question modal
  const [qModal, setQModal] = useState<'create' | 'edit' | null>(null);
  const [qForm, setQForm] = useState({
    id: '',
    questionText: '',
    optA: '',
    optB: '',
    optC: '',
    optD: '',
    correctOptionIndex: 0,
    explanation: '',
    difficulty: 'medium' as Question['difficulty'],
    topicTag: 'General',
  });

  // Bulk CSV Question Import modal state
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkCsvText, setBulkCsvText] = useState('');
  const [bulkPreviewRows, setBulkPreviewRows] = useState<ParsedCsvRow[] | null>(null);
  const [bulkSummary, setBulkSummary] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkValidCount, setBulkValidCount] = useState(0);

  const onHeaderChangeRef = useRef(onHeaderChange);
  onHeaderChangeRef.current = onHeaderChange;

  useEffect(() => {
    if (initialCourseId) {
      setSelectedCourseId(initialCourseId);
      setSelectedSubjectId('');
      setSelectedChapterId('');
      setSelectedSetId('');
      setCourseTab('subjects');
      onConsumeInitialCourse?.();
    }
  }, [initialCourseId]);

  const loadCourses = async () => {
    try {
      const res = await teacherApi.get<{ courses: AssignedCourseMeta[] }>('/api/teacher/courses');
      setCourses(res.courses || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load assigned courses.');
    } finally {
      setLoadingList(false);
    }
  };

  const loadWorkspace = async (courseId: string, silent = false) => {
    if (!silent) setLoadingWorkspace(true);
    try {
      const res = await teacherApi.get<CourseWorkspaceData>(`/api/teacher/courses/${courseId}`);
      setWorkspace(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to open course workspace.');
      setSelectedCourseId('');
    } finally {
      if (!silent) setLoadingWorkspace(false);
    }
  };

  const loadStudents = async (courseId: string, search = '', status = 'all') => {
    setLoadingStudents(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (status && status !== 'all') params.set('status', status);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await teacherApi.get<{ students: EnrolledStudentRow[] }>(
        `/api/teacher/courses/${courseId}/students${qs}`,
      );
      setStudents(res.students || []);
    } catch {
      setStudents([]);
    } finally {
      setLoadingStudents(false);
    }
  };

  useEffect(() => {
    loadCourses();
  }, [refreshSignal]);

  useEffect(() => {
    if (!selectedCourseId) {
      setWorkspace(null);
      setSelectedSubjectId('');
      setSelectedChapterId('');
      setSelectedSetId('');
      return;
    }
    loadWorkspace(selectedCourseId, Boolean(workspace && workspace.course.id === selectedCourseId));
  }, [selectedCourseId, refreshSignal]);

  useEffect(() => {
    if (selectedCourseId && courseTab === 'students') {
      const timer = window.setTimeout(() => {
        loadStudents(selectedCourseId, studentSearch, studentStatus);
      }, 180);
      return () => window.clearTimeout(timer);
    }
  }, [selectedCourseId, courseTab, studentSearch, studentStatus]);

  const activeSubject = useMemo(
    () => workspace?.subjects.find((s) => s.id === selectedSubjectId) || null,
    [workspace, selectedSubjectId],
  );
  const activeChapter = useMemo(
    () => workspace?.chapters.find((c) => c.id === selectedChapterId) || null,
    [workspace, selectedChapterId],
  );
  const activeSet = useMemo(
    () => workspace?.mcqSets.find((m) => m.id === selectedSetId) || null,
    [workspace, selectedSetId],
  );

  // Sync top header breadcrumb with exact drill-down level (mirrors Admin CoursesView)
  useEffect(() => {
    const update = onHeaderChangeRef.current;
    if (!update) return;

    if (!selectedCourseId || !workspace) {
      update(null);
      return;
    }

    if (activeSet && activeChapter && activeSubject) {
      update({
        parent: activeChapter.name,
        title: activeSet.title,
        onBack: () => setSelectedSetId(''),
        actions: (
          <button
            type="button"
            onClick={() => {
              setQForm({
                id: '',
                questionText: '',
                optA: '',
                optB: '',
                optC: '',
                optD: '',
                correctOptionIndex: 0,
                explanation: '',
                difficulty: 'medium',
                topicTag: 'General',
              });
              setQModal('create');
            }}
            className="h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Question
          </button>
        ),
      });
      return;
    }

    if (activeChapter && activeSubject) {
      update({
        parent: activeSubject.name,
        title: activeChapter.name,
        onBack: () => {
          setSelectedSetId('');
          setSelectedChapterId('');
        },
      });
      return;
    }

    if (activeSubject) {
      update({
        parent: workspace.course.name,
        title: activeSubject.name,
        onBack: () => {
          setSelectedSetId('');
          setSelectedChapterId('');
          setSelectedSubjectId('');
        },
        actions: (
          <button
            type="button"
            onClick={() => {
              const count = workspace.chapters.filter((ch) => ch.subjectId === activeSubject.id).length;
              setChapterForm({ id: '', name: '', content: '', sortOrder: count + 1, isPublished: true });
              setChapterModal('create');
            }}
            className="h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Chapter
          </button>
        ),
      });
      return;
    }

    update({
      parent: 'Assigned Courses',
      title: workspace.course.name,
      onBack: () => {
        setSelectedCourseId('');
        setSelectedSubjectId('');
        setSelectedChapterId('');
        setSelectedSetId('');
      },
    });
  }, [selectedCourseId, workspace, activeSubject, activeChapter, activeSet]);

  useEffect(() => {
    return () => {
      onHeaderChangeRef.current?.(null);
    };
  }, []);

  // ---- Subject Actions ----
  const saveSubject = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !subjectForm.name.trim()) return;
    try {
      if (subjectModal === 'create') {
        await teacherApi.post('/api/teacher/subjects', {
          courseId: selectedCourseId,
          name: subjectForm.name.trim(),
          icon: subjectForm.icon,
          iconBgColor: UNIFORM_SUBJECT_ICON_BG,
        });
        toast.success('Subject created.');
      } else {
        await teacherApi.patch(`/api/teacher/subjects/${subjectForm.id}`, {
          name: subjectForm.name.trim(),
          icon: subjectForm.icon,
          iconBgColor: UNIFORM_SUBJECT_ICON_BG,
        });
        toast.success('Subject updated.');
      }
      setSubjectModal(null);
      await loadWorkspace(selectedCourseId, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save subject.');
    }
  };

  const deleteSubject = async (id: string) => {
    try {
      await teacherApi.del(`/api/teacher/subjects/${id}`);
      if (selectedSubjectId === id) {
        setSelectedSubjectId('');
        setSelectedChapterId('');
        setSelectedSetId('');
      }
      toast.success('Subject deleted.');
      await loadWorkspace(selectedCourseId, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete subject.');
    }
  };

  // ---- Chapter Actions ----
  const saveChapter = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSubjectId || !chapterForm.name.trim()) return;
    try {
      if (chapterModal === 'create') {
        await teacherApi.post('/api/teacher/chapters', {
          subjectId: selectedSubjectId,
          name: chapterForm.name.trim(),
          content: chapterForm.content,
          sortOrder: Number(chapterForm.sortOrder),
          isPublished: chapterForm.isPublished,
        });
        toast.success('Chapter created.');
      } else {
        await teacherApi.patch(`/api/teacher/chapters/${chapterForm.id}`, {
          name: chapterForm.name.trim(),
          content: chapterForm.content,
          sortOrder: Number(chapterForm.sortOrder),
          isPublished: chapterForm.isPublished,
        });
        toast.success('Chapter updated.');
      }
      setChapterModal(null);
      await loadWorkspace(selectedCourseId, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save chapter.');
    }
  };

  const deleteChapter = async (id: string) => {
    try {
      await teacherApi.del(`/api/teacher/chapters/${id}`);
      if (selectedChapterId === id) {
        setSelectedChapterId('');
        setSelectedSetId('');
      }
      toast.success('Chapter deleted.');
      await loadWorkspace(selectedCourseId, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete chapter.');
    }
  };

  // ---- Material Actions ----
  const handleMatFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      toast.error('File must be 8 MB or smaller.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setMatForm((f) => ({
        ...f,
        title: f.title || file.name.replace(/\.[^.]+$/, ''),
        file: { dataUrl, originalFilename: file.name },
      }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to read file.');
    }
  };

  const saveMaterial = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedChapterId || !matForm.title.trim()) return;
    setSavingMat(true);
    try {
      await teacherApi.post('/api/teacher/materials', {
        chapterId: selectedChapterId,
        title: matForm.title.trim(),
        description: matForm.description.trim(),
        materialType: matForm.materialType,
        externalUrl: matForm.materialType === 'link' ? matForm.externalUrl.trim() : '',
        ...(matForm.file ? { file: matForm.file } : {}),
      });
      toast.success('Study material added.');
      setMaterialModal(false);
      setMatForm({ title: '', description: '', materialType: 'pdf', externalUrl: '' });
      await loadWorkspace(selectedCourseId, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not upload material.');
    } finally {
      setSavingMat(false);
    }
  };

  // ---- MCQ Set Actions ----
  const saveSet = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedChapterId || !setForm.title.trim()) return;
    try {
      const payload = {
        title: setForm.title.trim(),
        description: setForm.description.trim(),
        marksPerCorrect: Number(setForm.marksPerCorrect),
        negativeMarking: Number(setForm.negativeMarking),
        durationMinutes: Number(setForm.durationMinutes),
        showExplanations: setForm.showExplanations,
        status: setForm.status,
      };
      if (setModal === 'create') {
        await teacherApi.post('/api/teacher/mcq-sets', { chapterId: selectedChapterId, ...payload });
        toast.success('MCQ set created.');
      } else {
        await teacherApi.patch(`/api/teacher/mcq-sets/${setForm.id}`, payload);
        toast.success('MCQ set updated.');
      }
      setSetModal(null);
      await loadWorkspace(selectedCourseId, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save MCQ set.');
    }
  };

  // ---- Question Actions ----
  const saveQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSetId || !qForm.questionText.trim()) return;
    try {
      const payload = {
        questionText: qForm.questionText.trim(),
        options: [qForm.optA.trim(), qForm.optB.trim(), qForm.optC.trim(), qForm.optD.trim()] as [
          string,
          string,
          string,
          string,
        ],
        correctOptionIndex: Number(qForm.correctOptionIndex),
        explanation: qForm.explanation.trim(),
        difficulty: qForm.difficulty,
        topicTag: qForm.topicTag.trim() || 'General',
      };
      if (qModal === 'create') {
        await teacherApi.post('/api/teacher/questions', { mcqSetId: selectedSetId, ...payload });
        toast.success('Question added.');
      } else {
        await teacherApi.patch(`/api/teacher/questions/${qForm.id}`, payload);
        toast.success('Question updated.');
      }
      setQModal(null);
      await loadWorkspace(selectedCourseId, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save question.');
    }
  };

  // Single clean shimmer during initial fetch
  if (loadingList) {
    return <AppPreloader variant="admin_courses" fullScreen={false} message="Loading assigned courses..." />;
  }

  // ---- LEVEL 1: Assigned Courses Grid (no create/edit/delete course buttons) ----
  if (!selectedCourseId) {
    const filteredCourses = courses.filter((c) => {
      const q = courseSearch.trim().toLowerCase();
      if (!q) return true;
      return `${c.name} ${c.categoryName || ''} ${c.subcategoryName || ''}`.toLowerCase().includes(q);
    });

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-outline">
              {courses.length} assigned {courses.length === 1 ? 'course' : 'courses'} · Open a course to manage subjects, chapters, materials, MCQs, students &amp; announcements.
            </p>
          </div>
          {courses.length > 0 && (
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={courseSearch}
                onChange={(e) => setCourseSearch(e.target.value)}
                placeholder="Search assigned courses..."
                className={`${INPUT_CLS} h-9 pl-9 text-xs`}
              />
            </div>
          )}
        </div>

        {filteredCourses.length === 0 ? (
          <div className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-12 text-center">
            <BookOpen className="w-8 h-8 mx-auto text-slate-400 mb-2" />
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-on-surface">
              {courses.length === 0 ? 'No courses assigned yet' : 'No matching courses'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-outline">
              {courses.length === 0
                ? 'Ask the Administrator to assign courses to your faculty account.'
                : 'Try adjusting your search query.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredCourses.map((c) => (
              <article
                key={c.id}
                className="group flex flex-col rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden hover:border-[var(--brand-border)] transition-colors"
              >
                <div className="relative aspect-[2/1] w-full bg-slate-100 dark:bg-surface-high overflow-hidden">
                  {c.thumbnailUrl ? (
                    <img
                      src={c.thumbnailUrl}
                      alt={c.name}
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <BookOpen className="w-9 h-9" />
                    </div>
                  )}
                  <span
                    className={`absolute top-2.5 right-2.5 px-2 py-0.5 rounded-[7px] text-[10px] font-bold uppercase tracking-wide ${
                      c.status === 'published'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-800/80 text-white'
                    }`}
                  >
                    {c.status}
                  </span>
                </div>
                <div className="flex-1 flex flex-col p-4 space-y-3">
                  <div className="space-y-1">
                    {(c.categoryName || c.subcategoryName) && (
                      <p className="text-[11px] font-semibold text-[var(--brand-text)] truncate">
                        {[c.categoryName, c.subcategoryName].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface line-clamp-2">
                      {c.name}
                    </h3>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] text-slate-500 dark:text-outline tabular-nums">
                    <div>
                      <span className="font-bold text-slate-900 dark:text-on-surface block text-xs">
                        {c.subjectCount ?? 0}
                      </span>
                      Subjects
                    </div>
                    <div>
                      <span className="font-bold text-slate-900 dark:text-on-surface block text-xs">
                        {c.mcqSetCount ?? 0}
                      </span>
                      MCQ Sets
                    </div>
                    <div>
                      <span className="font-bold text-slate-900 dark:text-on-surface block text-xs">
                        {c.studentCount ?? 0}
                      </span>
                      Students
                    </div>
                  </div>

                  <div className="mt-auto pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCourseId(c.id);
                        setSelectedSubjectId('');
                        setSelectedChapterId('');
                        setSelectedSetId('');
                        setCourseTab('subjects');
                      }}
                      className="w-full h-9 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <span>Open Course</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Single shimmer while opening a course workspace
  if (loadingWorkspace || !workspace) {
    return <AppPreloader variant="teacher_workspace" fullScreen={false} message="Opening course workspace..." />;
  }

  const courseSubjects = workspace.subjects;
  const subjectChapters = activeSubject
    ? workspace.chapters
        .filter((ch) => ch.subjectId === activeSubject.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
    : [];
  const chapterMaterials = activeChapter
    ? workspace.studyMaterials.filter((m) => m.chapterId === activeChapter.id)
    : [];
  const chapterSets = activeChapter
    ? workspace.mcqSets.filter((m) => m.chapterId === activeChapter.id)
    : [];
  const setQuestions = activeSet
    ? workspace.questions.filter((q) => q.mcqSetId === activeSet.id)
    : [];

  // ---- LEVEL 5: MCQ Set & Questions Page ----
  if (activeSet && activeChapter && activeSubject) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <div className="space-y-0.5">
            <p className="text-xs text-slate-500 dark:text-outline">
              {setQuestions.length} question(s) · +{activeSet.marksPerCorrect} / -{activeSet.negativeMarking} marks · {activeSet.durationMinutes} min
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setBulkCsvText('');
                setBulkPreviewRows(null);
                setBulkSummary('');
                setBulkValidCount(0);
                setBulkOpen(true);
              }}
              className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high"
            >
              <Upload className="w-3.5 h-3.5" /> Bulk CSV Import
            </button>
            <button
              type="button"
              onClick={() => {
                setSetForm({
                  id: activeSet.id,
                  title: activeSet.title,
                  description: activeSet.description || '',
                  marksPerCorrect: activeSet.marksPerCorrect,
                  negativeMarking: activeSet.negativeMarking,
                  durationMinutes: activeSet.durationMinutes ?? 30,
                  showExplanations: activeSet.showExplanations,
                  status: activeSet.status,
                });
                setSetModal('edit');
              }}
              className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high"
            >
              <Pencil className="w-3.5 h-3.5" /> Edit Set Settings
            </button>
          </div>
        </div>

        {setQuestions.length === 0 ? (
          <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-10 text-center space-y-3">
            <ListChecks className="w-8 h-8 mx-auto text-slate-400" />
            <p className="font-display text-sm font-semibold">No questions in this set yet</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setQForm({
                    id: '',
                    questionText: '',
                    optA: '',
                    optB: '',
                    optC: '',
                    optD: '',
                    correctOptionIndex: 0,
                    explanation: '',
                    difficulty: 'medium',
                    topicTag: 'General',
                  });
                  setQModal('create');
                }}
                className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add First Question
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkCsvText('');
                  setBulkPreviewRows(null);
                  setBulkSummary('');
                  setBulkValidCount(0);
                  setBulkOpen(true);
                }}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high"
              >
                <Upload className="w-3.5 h-3.5" /> Bulk CSV Import
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {setQuestions.map((q, idx) => (
              <article
                key={q.id}
                className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-outline mb-1">
                      <span className="font-display font-bold">Q{idx + 1}</span>
                      <span className="uppercase">{q.difficulty}</span>
                      {q.topicTag && <span>· {q.topicTag}</span>}
                    </div>
                    <p className="text-sm font-medium text-slate-900 dark:text-on-surface leading-snug">
                      {q.questionText}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setQForm({
                          id: q.id,
                          questionText: q.questionText,
                          optA: q.options[0],
                          optB: q.options[1],
                          optC: q.options[2],
                          optD: q.options[3],
                          correctOptionIndex: q.correctOptionIndex,
                          explanation: q.explanation || '',
                          difficulty: q.difficulty,
                          topicTag: q.topicTag || 'General',
                        });
                        setQModal('edit');
                      }}
                      className="h-8 w-8 rounded-[8px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await teacherApi.del(`/api/teacher/questions/${q.id}`);
                        toast.success('Question deleted.');
                        await loadWorkspace(selectedCourseId, true);
                      }}
                      className="h-8 w-8 rounded-[8px] border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {q.options.map((opt, oi) => (
                    <div
                      key={oi}
                      className={`px-3 py-2 rounded-[9px] border ${
                        oi === q.correctOptionIndex
                          ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200 font-semibold'
                          : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant'
                      }`}
                    >
                      <span className="font-display font-bold mr-1.5">{String.fromCharCode(65 + oi)}.</span>
                      {opt}
                    </div>
                  ))}
                </div>
                {q.explanation && (
                  <p className="text-xs text-slate-500 dark:text-outline border-t border-slate-100 dark:border-outline-variant pt-2">
                    <strong className="text-slate-700 dark:text-on-surface-variant">Explanation:</strong> {q.explanation}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}

        {renderModals()}
      </div>
    );
  }

  // ---- LEVEL 4: Chapter Detail Page (Materials + MCQ Sets) ----
  if (activeChapter && activeSubject) {
    return (
      <div className="space-y-6">
        {activeChapter.content && (
          <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs text-slate-600 dark:text-on-surface-variant leading-relaxed whitespace-pre-wrap">
            {activeChapter.content}
          </div>
        )}

        {/* Study Materials Section */}
        <section className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                Study Materials ({chapterMaterials.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-outline">
                PDFs, lecture notes, images, and reference links for this chapter
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setMatForm({ title: '', description: '', materialType: 'pdf', externalUrl: '' });
                setMaterialModal(true);
              }}
              className="h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Add Material
            </button>
          </div>

          {chapterMaterials.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-outline py-4 text-center">
              No study materials attached to this chapter yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-outline-variant/80">
              {chapterMaterials.map((m) => (
                <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-[9px] bg-slate-100 dark:bg-surface-high text-slate-600 dark:text-on-surface-variant inline-flex items-center justify-center shrink-0">
                      {m.materialType === 'link' ? <Link2 className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-on-surface truncate">
                        {m.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-outline uppercase">
                        {m.materialType}
                        {m.originalFilename ? ` · ${m.originalFilename}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {m.materialType === 'link' && m.externalUrl ? (
                      <a
                        href={m.externalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-8 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-surface-high"
                      >
                        Open
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          downloadProtectedFile(
                            `/api/teacher/materials/${m.id}/download`,
                            m.originalFilename || m.title,
                            'teacher',
                          ).catch((err) => toast.error(err.message))
                        }
                        className="h-8 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high"
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await teacherApi.del(`/api/teacher/materials/${m.id}`);
                        toast.success('Material removed.');
                        await loadWorkspace(selectedCourseId, true);
                      }}
                      className="h-8 w-8 rounded-[8px] border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* MCQ Sets Section */}
        <section className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                MCQ Sets ({chapterSets.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-outline">
                Open any set to manage its questions on a dedicated page
              </p>
            </div>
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
                });
                setSetModal('create');
              }}
              className="h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New MCQ Set
            </button>
          </div>

          {chapterSets.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-outline py-4 text-center">
              No MCQ sets created for this chapter yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {chapterSets.map((ms) => {
                const qCount = workspace.questions.filter((q) => q.mcqSetId === ms.id).length;
                return (
                  <div
                    key={ms.id}
                    className="p-4 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSetId(ms.id)}
                      className="text-left min-w-0 flex-1 cursor-pointer group"
                    >
                      <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate group-hover:text-[var(--brand-text)]">
                        {ms.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                        {qCount} question(s) · {ms.durationMinutes} min · {ms.status}
                      </p>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSetForm({
                            id: ms.id,
                            title: ms.title,
                            description: ms.description || '',
                            marksPerCorrect: ms.marksPerCorrect,
                            negativeMarking: ms.negativeMarking,
                            durationMinutes: ms.durationMinutes ?? 30,
                            showExplanations: ms.showExplanations,
                            status: ms.status,
                          });
                          setSetModal('edit');
                        }}
                        className="h-8 w-8 rounded-[8px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-white dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await teacherApi.del(`/api/teacher/mcq-sets/${ms.id}`);
                          toast.success('MCQ set deleted.');
                          await loadWorkspace(selectedCourseId, true);
                        }}
                        className="h-8 w-8 rounded-[8px] border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {renderModals()}
      </div>
    );
  }

  // ---- LEVEL 3: Subject Detail Page (Chapters list) ----
  if (activeSubject) {
    return (
      <div className="space-y-4">
        {subjectChapters.length === 0 ? (
          <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-10 text-center space-y-3">
            <FolderOpen className="w-8 h-8 mx-auto text-slate-400" />
            <p className="font-display text-sm font-semibold">No chapters in {activeSubject.name} yet</p>
            <button
              type="button"
              onClick={() => {
                setChapterForm({ id: '', name: '', content: '', sortOrder: 1, isPublished: true });
                setChapterModal('create');
              }}
              className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add First Chapter
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {subjectChapters.map((ch) => {
              const setCount = workspace.mcqSets.filter((m) => m.chapterId === ch.id).length;
              const matCount = workspace.studyMaterials.filter((m) => m.chapterId === ch.id).length;
              return (
                <div
                  key={ch.id}
                  className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-3 hover:border-[var(--brand-border)] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedChapterId(ch.id)}
                    className="flex items-center gap-3 text-left min-w-0 flex-1 cursor-pointer group"
                  >
                    <div className="w-10 h-10 rounded-[10px] bg-slate-100 dark:bg-surface-high text-slate-700 dark:text-on-surface font-display font-bold text-xs inline-flex items-center justify-center shrink-0 tabular-nums">
                      {String(ch.sortOrder).padStart(2, '0')}
                    </div>
                    <div className="min-w-0">
                      <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate group-hover:text-[var(--brand-text)]">
                        {ch.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                        {matCount} material(s) · {setCount} MCQ set(s) · {ch.isPublished ? 'Published' : 'Draft'}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setChapterForm({
                          id: ch.id,
                          name: ch.name,
                          content: ch.content || '',
                          sortOrder: ch.sortOrder,
                          isPublished: ch.isPublished,
                        });
                        setChapterModal('edit');
                      }}
                      className="h-8 w-8 rounded-[8px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteChapter(ch.id)}
                      className="h-8 w-8 rounded-[8px] border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {renderModals()}
      </div>
    );
  }

  // ---- LEVEL 2: Course Detail Page (Subjects | Students | Announcements tabs) ----
  return (
    <div className="space-y-5">
      {/* Clean single tab bar — no duplicate course thumbnail/edit/delete banners */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-[12px] bg-slate-100 dark:bg-surface-high">
          {([
            ['subjects', 'Subjects', BookOpen, courseSubjects.length],
            ['students', 'Students', Users, workspace.course.studentCount ?? 0],
            ['announcements', 'Announcements', Bell, undefined],
          ] as const).map(([key, label, Icon, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setCourseTab(key)}
              className={`h-8 px-3.5 rounded-[9px] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                courseTab === key
                  ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                  : 'text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
              {count !== undefined && (
                <span className="text-[11px] font-semibold opacity-75 tabular-nums">{count}</span>
              )}
            </button>
          ))}
        </div>

        {courseTab === 'subjects' && (
          <button
            type="button"
            onClick={() => {
              setSubjectForm({
                id: '',
                name: '',
                icon: DEFAULT_SUBJECT_ICON_PATH,
                iconBgColor: UNIFORM_SUBJECT_ICON_BG,
              });
              setSubjectModal('create');
            }}
            className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Subject
          </button>
        )}
      </div>

      {courseTab === 'subjects' && (
        courseSubjects.length === 0 ? (
          <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-10 text-center space-y-3">
            <BookOpen className="w-8 h-8 mx-auto text-slate-400" />
            <p className="font-display text-sm font-semibold">No subjects created yet</p>
            <p className="text-xs text-slate-500 dark:text-outline">
              Add subjects to start organizing chapters, study materials, and MCQ practice sets.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {courseSubjects.map((s) => {
              const chCount = workspace.chapters.filter((ch) => ch.subjectId === s.id).length;
              return (
                <div
                  key={s.id}
                  className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-3 hover:border-[var(--brand-border)] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSubjectId(s.id);
                      setSelectedChapterId('');
                      setSelectedSetId('');
                    }}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
                  >
                    <SubjectIconTile icon={s.icon} size="md" alt={s.name} />
                    <div className="min-w-0">
                      <h4 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate group-hover:text-[var(--brand-text)]">
                        {s.name}
                      </h4>
                      <p className="text-xs font-medium text-slate-500 dark:text-outline tabular-nums mt-0.5">
                        {chCount} {chCount === 1 ? 'chapter' : 'chapters'}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSubjectForm({
                          id: s.id,
                          name: s.name,
                          icon: s.icon || DEFAULT_SUBJECT_ICON_PATH,
                          iconBgColor: UNIFORM_SUBJECT_ICON_BG,
                        });
                        setSubjectModal('edit');
                      }}
                      className="h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:text-[var(--brand-text)] hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteSubject(s.id)}
                      className="h-8 w-8 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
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

      {courseTab === 'students' && (
        <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
          <div className="p-4 border-b border-slate-100 dark:border-outline-variant flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Search students by name, email, or username..."
                className={`${INPUT_CLS} h-9 pl-9 text-xs`}
              />
            </div>
            <div className="w-44">
              <CustomSelect
                size="sm"
                value={studentStatus}
                onChange={setStudentStatus}
                options={[
                  { value: 'all', label: 'All Status' },
                  { value: 'active', label: 'Active' },
                  { value: 'expired', label: 'Expired' },
                ]}
                ariaLabel="Filter enrolled students by status"
              />
            </div>
          </div>

          {loadingStudents ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading students...</div>
          ) : students.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-outline">
              No enrolled students found for this filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[600px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-lowest text-[11px] font-semibold text-slate-500">
                    <th className="py-3 pl-5 pr-3">Student</th>
                    <th className="py-3 px-3">Telegram</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 pl-3 pr-5 text-right">Valid Until</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-outline-variant/80">
                  {students.map((st) => (
                    <tr key={st.enrollmentId}>
                      <td className="py-3 pl-5 pr-3 font-semibold text-slate-900 dark:text-on-surface">
                        {st.name}
                        {st.email && (
                          <span className="block text-[11px] font-normal text-slate-500">{st.email}</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-600 dark:text-on-surface-variant">
                        {st.telegramUsername ? `@${st.telegramUsername.replace(/^@/, '')}` : '—'}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-[6px] text-[11px] font-semibold capitalize ${
                            st.accessStatus === 'active'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-surface-high dark:text-outline'
                          }`}
                        >
                          {st.accessStatus}
                        </span>
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right font-medium text-slate-500 tabular-nums">
                        {st.expiresAt ? new Date(st.expiresAt).toLocaleDateString('en-IN') : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {courseTab === 'announcements' && (
        <TeacherAnnouncementsView fixedCourseId={selectedCourseId} refreshSignal={refreshSignal} />
      )}

      {renderModals()}
    </div>
  );

  function renderModals() {
    return (
      <>
        {/* Subject Modal */}
        {subjectModal && (
          <div
            className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setSubjectModal(null)}
          >
            <form
              onSubmit={saveSubject}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold">
                  {subjectModal === 'create' ? 'Add Subject' : 'Edit Subject'}
                </h3>
                <button type="button" onClick={() => setSubjectModal(null)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Subject Name</label>
                <input
                  required
                  value={subjectForm.name}
                  onChange={(e) => setSubjectForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g., Indian Polity"
                  className={`${INPUT_CLS} h-9 text-xs`}
                />
              </div>
              <SubjectIconPicker
                value={subjectForm.icon}
                onChange={(icon, iconBgColor) => setSubjectForm((f) => ({ ...f, icon, iconBgColor }))}
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSubjectModal(null)}
                  className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                >
                  Save Subject
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Chapter Modal */}
        {chapterModal && (
          <div
            className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setChapterModal(null)}
          >
            <form
              onSubmit={saveChapter}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold">
                  {chapterModal === 'create' ? 'Add Chapter' : 'Edit Chapter'}
                </h3>
                <button type="button" onClick={() => setChapterModal(null)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                required
                value={chapterForm.name}
                onChange={(e) => setChapterForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Chapter name"
                className={`${INPUT_CLS} h-9 text-xs`}
              />
              <textarea
                rows={4}
                value={chapterForm.content}
                onChange={(e) => setChapterForm((f) => ({ ...f, content: e.target.value }))}
                placeholder="Chapter summary / study notes (optional)"
                className={`${INPUT_CLS} py-2 text-xs`}
              />
              <div className="grid grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Order</label>
                  <input
                    type="number"
                    min={1}
                    value={chapterForm.sortOrder}
                    onChange={(e) => setChapterForm((f) => ({ ...f, sortOrder: Number(e.target.value) }))}
                    className={`${INPUT_CLS} h-9 text-xs tabular-nums`}
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={chapterForm.isPublished}
                    onChange={(e) => setChapterForm((f) => ({ ...f, isPublished: e.target.checked }))}
                  />
                  Published
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setChapterModal(null)}
                  className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                >
                  Save Chapter
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Study Material Modal */}
        {materialModal && (
          <div
            className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setMaterialModal(false)}
          >
            <form
              onSubmit={saveMaterial}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold">Add Study Material</h3>
                <button type="button" onClick={() => setMaterialModal(false)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Material Type</label>
                <CustomSelect
                  size="sm"
                  value={matForm.materialType}
                  onChange={(val) =>
                    setMatForm((f) => ({ ...f, materialType: val as 'pdf' | 'note' | 'link' | 'image' }))
                  }
                  options={[
                    { value: 'pdf', label: 'PDF Document' },
                    { value: 'note', label: 'Written Note' },
                    { value: 'image', label: 'Image / Chart' },
                    { value: 'link', label: 'External Link' },
                  ]}
                  ariaLabel="Material type"
                />
              </div>
              <input
                required
                value={matForm.title}
                onChange={(e) => setMatForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Material title"
                className={`${INPUT_CLS} h-9 text-xs`}
              />
              {matForm.materialType === 'link' ? (
                <input
                  required
                  type="url"
                  value={matForm.externalUrl}
                  onChange={(e) => setMatForm((f) => ({ ...f, externalUrl: e.target.value }))}
                  placeholder="https://..."
                  className={`${INPUT_CLS} h-9 text-xs`}
                />
              ) : (
                <label className="flex items-center justify-center gap-2 h-11 rounded-[10px] border border-dashed border-slate-300 dark:border-outline-variant text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high">
                  <Upload className="w-3.5 h-3.5" />
                  <span className="truncate px-2">
                    {matForm.file?.originalFilename || 'Choose file (max 8 MB)'}
                  </span>
                  <input type="file" onChange={handleMatFile} className="hidden" />
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMaterialModal(false)}
                  className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMat}
                  className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {savingMat && <ActionSpinner size="xs" />}
                  <span>Save Material</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* MCQ Set Modal */}
        {setModal && (
          <div
            className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setSetModal(null)}
          >
            <form
              onSubmit={saveSet}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold">
                  {setModal === 'create' ? 'New MCQ Set' : 'Edit MCQ Set'}
                </h3>
                <button type="button" onClick={() => setSetModal(null)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                required
                value={setForm.title}
                onChange={(e) => setSetForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="MCQ set title"
                className={`${INPUT_CLS} h-9 text-xs`}
              />
              <textarea
                rows={2}
                value={setForm.description}
                onChange={(e) => setSetForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Description (optional)"
                className={`${INPUT_CLS} py-2 text-xs`}
              />
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold mb-1">+ Marks</label>
                  <input
                    type="number"
                    step="0.25"
                    value={setForm.marksPerCorrect}
                    onChange={(e) => setSetForm((f) => ({ ...f, marksPerCorrect: Number(e.target.value) }))}
                    className={`${INPUT_CLS} h-9 text-xs tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-1">- Negative</label>
                  <input
                    type="number"
                    step="0.01"
                    value={setForm.negativeMarking}
                    onChange={(e) => setSetForm((f) => ({ ...f, negativeMarking: Number(e.target.value) }))}
                    className={`${INPUT_CLS} h-9 text-xs tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-1">Minutes</label>
                  <input
                    type="number"
                    min={1}
                    value={setForm.durationMinutes}
                    onChange={(e) => setSetForm((f) => ({ ...f, durationMinutes: Number(e.target.value) }))}
                    className={`${INPUT_CLS} h-9 text-xs tabular-nums`}
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Status</label>
                <CustomSelect
                  size="sm"
                  value={setForm.status}
                  onChange={(val) => setSetForm((f) => ({ ...f, status: val as McqSet['status'] }))}
                  options={[
                    { value: 'published', label: 'Published' },
                    { value: 'draft', label: 'Draft' },
                  ]}
                  ariaLabel="MCQ set status"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSetModal(null)}
                  className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                >
                  Save Set
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Question Modal */}
        {qModal && (
          <div
            className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setQModal(null)}
          >
            <form
              onSubmit={saveQuestion}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold">
                  {qModal === 'create' ? 'Add Question' : 'Edit Question'}
                </h3>
                <button type="button" onClick={() => setQModal(null)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <textarea
                required
                rows={3}
                value={qForm.questionText}
                onChange={(e) => setQForm((f) => ({ ...f, questionText: e.target.value }))}
                placeholder="Question prompt"
                className={`${INPUT_CLS} py-2 text-xs`}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input required value={qForm.optA} onChange={(e) => setQForm((f) => ({ ...f, optA: e.target.value }))} placeholder="Option A" className={`${INPUT_CLS} h-9 text-xs`} />
                <input required value={qForm.optB} onChange={(e) => setQForm((f) => ({ ...f, optB: e.target.value }))} placeholder="Option B" className={`${INPUT_CLS} h-9 text-xs`} />
                <input required value={qForm.optC} onChange={(e) => setQForm((f) => ({ ...f, optC: e.target.value }))} placeholder="Option C" className={`${INPUT_CLS} h-9 text-xs`} />
                <input required value={qForm.optD} onChange={(e) => setQForm((f) => ({ ...f, optD: e.target.value }))} placeholder="Option D" className={`${INPUT_CLS} h-9 text-xs`} />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Correct Answer</label>
                  <CustomSelect
                    size="sm"
                    value={String(qForm.correctOptionIndex)}
                    onChange={(val) => setQForm((f) => ({ ...f, correctOptionIndex: Number(val) }))}
                    options={[
                      { value: '0', label: 'Option A' },
                      { value: '1', label: 'Option B' },
                      { value: '2', label: 'Option C' },
                      { value: '3', label: 'Option D' },
                    ]}
                    ariaLabel="Correct option"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Difficulty</label>
                  <CustomSelect
                    size="sm"
                    value={qForm.difficulty}
                    onChange={(val) => setQForm((f) => ({ ...f, difficulty: val as Question['difficulty'] }))}
                    options={[
                      { value: 'easy', label: 'Easy' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'hard', label: 'Hard' },
                    ]}
                    ariaLabel="Question difficulty"
                  />
                </div>
              </div>
              <textarea
                rows={2}
                value={qForm.explanation}
                onChange={(e) => setQForm((f) => ({ ...f, explanation: e.target.value }))}
                placeholder="Explanation (optional)"
                className={`${INPUT_CLS} py-2 text-xs`}
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setQModal(null)}
                  className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                >
                  Save Question
                </button>
              </div>
            </form>
          </div>
        )}

        {bulkOpen && activeSet && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-xl p-5 sm:p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                    Bulk CSV Question Import
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                    Import multiple MCQs into <span className="font-semibold text-slate-700 dark:text-slate-200">{activeSet.title}</span>. Duplicates and invalid rows are flagged before import.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  aria-label="Close bulk import"
                  className="h-8 w-8 rounded-[8px] hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const csv = [
                      'question,option_a,option_b,option_c,option_d,correct,explanation,difficulty,topic',
                      '"If $x^2 - 9 = 0$, the positive root is:",1,2,3,4,C,"Square root of 9 is 3.",easy,Algebra',
                    ].join('\n');
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'examsphere-mcq-template.csv';
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download CSV Template
                </button>
                <label className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> Upload .csv File
                  <input
                    type="file"
                    accept=".csv,text/csv,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      if (file.size > 1_000_000) {
                        toast.error('CSV file must be 1 MB or smaller.');
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => {
                        setBulkCsvText(String(reader.result || ''));
                        setBulkPreviewRows(null);
                        setBulkSummary('');
                        setBulkValidCount(0);
                      };
                      reader.onerror = () => toast.error('Could not read the selected CSV file.');
                      reader.readAsText(file, 'utf-8');
                    }}
                  />
                </label>
              </div>

              <textarea
                rows={7}
                value={bulkCsvText}
                onChange={(e) => {
                  setBulkCsvText(e.target.value);
                  setBulkPreviewRows(null);
                  setBulkSummary('');
                  setBulkValidCount(0);
                }}
                placeholder={'question,option_a,option_b,option_c,option_d,correct,explanation,difficulty,topic\n"What is 2 + 2?",2,3,4,5,C,"Basic addition.",easy,Arithmetic'}
                className="w-full p-3 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest font-mono text-xs text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600 dark:text-outline font-medium">
                  {bulkSummary}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={bulkBusy || bulkCsvText.trim().length < 5}
                    onClick={async () => {
                      setBulkBusy(true);
                      setBulkSummary('');
                      try {
                        const res = await teacherApi.post<{
                          rows: ParsedCsvRow[];
                          validCount: number;
                          errorCount: number;
                        }>('/api/teacher/questions/bulk-import', {
                          mcqSetId: activeSet.id,
                          csvText: bulkCsvText,
                          dryRun: true,
                        });
                        setBulkPreviewRows(res.rows);
                        setBulkValidCount(res.validCount);
                        setBulkSummary(`${res.validCount} valid ready to import · ${res.errorCount} with errors/duplicates.`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'Unable to validate CSV.');
                      } finally {
                        setBulkBusy(false);
                      }
                    }}
                    className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-semibold hover:bg-slate-50 dark:hover:bg-surface-high disabled:opacity-50 cursor-pointer"
                  >
                    {bulkBusy ? 'Validating...' : 'Validate & Preview'}
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusy || !bulkPreviewRows || bulkValidCount === 0}
                    onClick={async () => {
                      setBulkBusy(true);
                      try {
                        const res = await teacherApi.post<{
                          importedCount: number;
                          skippedCount: number;
                        }>('/api/teacher/questions/bulk-import', {
                          mcqSetId: activeSet.id,
                          csvText: bulkCsvText,
                          dryRun: false,
                        });
                        toast.success(`Imported ${res.importedCount} valid questions (${res.skippedCount} skipped).`);
                        setBulkOpen(false);
                        setBulkCsvText('');
                        setBulkPreviewRows(null);
                        setBulkSummary('');
                        setBulkValidCount(0);
                        await loadWorkspace(selectedCourseId, true);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'Unable to import questions.');
                      } finally {
                        setBulkBusy(false);
                      }
                    }}
                    className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {bulkBusy ? 'Importing...' : `Import ${bulkValidCount || ''} Valid Row${bulkValidCount === 1 ? '' : 's'}`}
                  </button>
                </div>
              </div>

              {bulkPreviewRows && bulkPreviewRows.length > 0 && (
                <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant overflow-hidden">
                  <div className="overflow-x-auto max-h-64">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-surface-low border-b border-slate-200 dark:border-outline-variant text-slate-600 dark:text-outline">
                        <tr>
                          <th className="py-2 px-3 font-semibold">#</th>
                          <th className="py-2 px-3 font-semibold">Question</th>
                          <th className="py-2 px-3 font-semibold">Ans</th>
                          <th className="py-2 px-3 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                        {bulkPreviewRows.map((row) => (
                          <tr key={row.rowNumber}>
                            <td className="py-2 px-3 tabular-nums text-slate-500">{row.rowNumber}</td>
                            <td className="py-2 px-3 max-w-[320px] truncate text-slate-900 dark:text-on-surface">
                              {row.questionText || '—'}
                            </td>
                            <td className="py-2 px-3 font-semibold">
                              {String.fromCharCode(65 + (row.correctOptionIndex ?? 0))}
                            </td>
                            <td className="py-2 px-3">
                              {row.errors.length === 0 ? (
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Valid</span>
                              ) : (
                                <span className="text-red-600 dark:text-red-400">{row.errors.join('; ')}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </>
    );
  }
}
