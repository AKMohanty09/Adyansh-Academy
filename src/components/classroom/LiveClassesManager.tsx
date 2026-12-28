import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  CloudUpload,
  FileText,
  ImagePlus,
  Loader2,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Square,
  Trash2,
  Video,
} from 'lucide-react';
import { adminApi, createClassroomApi, teacherApi } from '../../lib/api';
import { readFileAsDataUrl, uploadImageFileToDatabase } from '../../utils/mediaUpload';
import { CustomSelect } from '../CustomSelect';
import { CalendarPicker, TimePicker } from '../DateTimePickers';
import { toast } from '../../utils/toastStore';
import { formatClassDateAndTime, formatRecordedVideoMeta } from '../../utils/liveClassroom';
import { InAppPdfViewer } from './InAppPdfViewer';
import { InAppVideoPlayer } from './InAppVideoPlayer';
import type { Chapter, Course, RecordedVideo, StudyMaterial, Subject } from '../../shared/types';

interface LiveClassesManagerProps {
  role: 'admin' | 'teacher';
  refreshSignal?: number;
  onEnterClassroom: (classId: string) => void;
}

interface LiveClassRow {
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
  publishStatus: 'draft' | 'published';
  liveStatus: 'scheduled' | 'live' | 'ended' | 'cancelled';
  streamProvider?: 'aws_ivs';
  awsIvsChannelArn?: string;
  courseName: string;
  subjectName: string;
  chapterName: string;
  hostName: string;
  startedAt?: string;
  endedAt?: string;
  canStart?: boolean;
  allowOtherTeachersStart?: boolean;
  attendance: { liveCount: number; offlineCount: number; totalEnrolled: number };
  hasPrimaryRecording?: boolean;
  recordingsCount?: number;
}

interface ConfigStatusPayload {
  awsS3?: { configured: boolean; bucket: string | null; region?: string | null; detail: string };
  awsIvs?: { configured: boolean; region?: string | null; playbackAuthConfigured?: boolean; detail: string };
}

interface IvsAutoRecording {
  s3Key: string;
  sizeBytes: number;
  lastModified: string;
  label: string;
}

const INPUT_CLS =
  'w-full h-10 px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]';

function putFileWithProgress(uploadUrl: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`AWS S3 upload failed (${xhr.status}). Check S3 bucket CORS settings.`));
      }
    };
    xhr.onerror = () => {
      reject(new Error('Network/CORS error uploading directly to AWS S3. Verify your S3 bucket CORS policy.'));
    };
    xhr.send(file);
  });
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function LiveClassesManager({
  role,
  refreshSignal = 0,
  onEnterClassroom,
}: LiveClassesManagerProps) {
  const api = useMemo(() => createClassroomApi(role), [role]);
  const [tab, setTab] = useState<'classes' | 'recordings' | 'pdfs'>('classes');

  const [courses, setCourses] = useState<Course[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [classes, setClasses] = useState<LiveClassRow[]>([]);
  const [recordings, setRecordings] = useState<RecordedVideo[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [config, setConfig] = useState<ConfigStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);

  // Create Live Class form (NO duration field!)
  const [courseId, setCourseId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [scheduledDate, setScheduledDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [scheduledTime, setScheduledTime] = useState('18:00');
  const [publishStatus, setPublishStatus] = useState<'draft' | 'published'>('published');
  const [allowOtherTeachersStart, setAllowOtherTeachersStart] = useState(false);

  // Recorded Videos state (Standalone Direct Video OR Ended Live Class Recording)
  const [recMode, setRecMode] = useState<'direct' | 'live_class'>('direct');
  const [recClassId, setRecClassId] = useState('');
  const [recEditingId, setRecEditingId] = useState<string | null>(null);
  const [recSourceMode, setRecSourceMode] = useState<'s3_upload' | 'aws_ivs' | 'external_url'>('s3_upload');
  const [recTitle, setRecTitle] = useState('');
  const [recUrl, setRecUrl] = useState('');
  const [recIvsS3Key, setRecIvsS3Key] = useState('');
  const [recVideoFile, setRecVideoFile] = useState<File | null>(null);
  const [recUploadPct, setRecUploadPct] = useState<number | null>(null);
  const [recThumb, setRecThumb] = useState('');
  const [recIsPublished, setRecIsPublished] = useState(true);
  const [recAllowDup, setRecAllowDup] = useState(false);
  const [ivsClassVideos, setIvsClassVideos] = useState<IvsAutoRecording[]>([]);
  const [loadingIvsVideos, setLoadingIvsVideos] = useState(false);
  const [syncingClassId, setSyncingClassId] = useState<string | null>(null);

  // PDF state (AWS S3 private storage)
  const [pdfEditingId, setPdfEditingId] = useState<string | null>(null);
  const [pdfTitle, setPdfTitle] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfUploadPct, setPdfUploadPct] = useState<number | null>(null);
  const [pdfDesc, setPdfDesc] = useState('');

  // In-app preview modals
  const [previewPdf, setPreviewPdf] = useState<StudyMaterial | null>(null);
  const [previewVideo, setPreviewVideo] = useState<RecordedVideo | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [classesRes, recRes, matRes, cfgRes] = await Promise.all([
        api.get<{ classes: LiveClassRow[] }>('/api/classroom/classes'),
        api.get<{ recordings: RecordedVideo[] }>('/api/classroom/recordings'),
        api.get<{ materials: StudyMaterial[] }>('/api/classroom/materials'),
        api.get<ConfigStatusPayload>('/api/classroom/config-status'),
      ]);
      setClasses(classesRes.classes || []);
      setRecordings(recRes.recordings || []);
      setMaterials((matRes.materials || []).filter((m) => m.materialType === 'pdf'));
      setConfig(cfgRes);

      if (role === 'admin') {
        const cur = await adminApi.get<{
          courses: Course[];
          subjects: Subject[];
          chapters: Chapter[];
        }>('/api/admin/curriculum');
        setCourses((cur.courses || []).filter((c) => c.status !== 'archived'));
        setSubjects(cur.subjects || []);
        setChapters(cur.chapters || []);
      } else {
        const ov = await teacherApi.get<{ courses: Course[] }>('/api/teacher/courses');
        const list = (ov.courses || []).filter((c) => c.status !== 'archived');
        setCourses(list);
        const wsResults = await Promise.all(
          list.map((c) =>
            teacherApi
              .get<{ subjects: Subject[]; chapters: Chapter[] }>(`/api/teacher/courses/${encodeURIComponent(c.id)}/workspace`)
              .catch(() => ({ subjects: [] as Subject[], chapters: [] as Chapter[] })),
          ),
        );
        setSubjects(wsResults.flatMap((w) => w.subjects || []));
        setChapters(wsResults.flatMap((w) => w.chapters || []));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load live classes data.');
    } finally {
      setLoading(false);
    }
  }, [api, role]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  const filteredSubjects = useMemo(
    () => subjects.filter((s) => s.courseId === courseId),
    [subjects, courseId],
  );
  const filteredChapters = useMemo(
    () => chapters.filter((c) => c.subjectId === subjectId),
    [chapters, subjectId],
  );
  const endedClasses = useMemo(
    () => classes.filter((c) => c.liveStatus === 'ended'),
    [classes],
  );

  const handleThumbUpload = async (file: File | undefined, onDone: (url: string) => void) => {
    if (!file) return;
    try {
      if (role === 'teacher') {
        if (!file.type.startsWith('image/')) {
          throw new Error('Please select a PNG, JPG, or WebP image file.');
        }
        const dataUrl = await readFileAsDataUrl(file);
        const uploaded = await teacherApi.post<{ url: string }>('/api/teacher/media/upload', {
          dataUrl,
          category: 'announcement',
          filename: file.name,
        });
        onDone(uploaded.url);
      } else {
        const uploaded = await uploadImageFileToDatabase(file, { category: 'course_thumbnail' });
        onDone(uploaded.url);
      }
      toast.success('Thumbnail uploaded.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed.');
    }
  };

  const uploadFileToS3Presigned = async (
    file: File,
    kind: 'pdf' | 'video',
    targetCourseId: string,
    targetChapterId: string,
    onProgress: (pct: number) => void,
  ): Promise<string> => {
    const presign = await api.post<{ uploadUrl: string; objectKey: string }>(
      '/api/classroom/s3/presign-upload',
      {
        kind,
        courseId: targetCourseId,
        chapterId: targetChapterId,
        filename: file.name,
        contentType: file.type || (kind === 'pdf' ? 'application/pdf' : 'video/mp4'),
        sizeBytes: file.size,
      },
    );
    await putFileWithProgress(presign.uploadUrl, file, onProgress);
    return presign.objectKey;
  };

  const handleLoadIvsRecordingsForClass = async (targetClassId: string) => {
    if (!targetClassId) return;
    setLoadingIvsVideos(true);
    try {
      const res = await api.get<{ videos: IvsAutoRecording[] }>(
        `/api/classroom/classes/${encodeURIComponent(targetClassId)}/ivs-recordings`,
      );
      setIvsClassVideos(res.videos || []);
    } catch {
      setIvsClassVideos([]);
    } finally {
      setLoadingIvsVideos(false);
    }
  };

  const handleSyncIvsRecording = async (targetClassId: string) => {
    if (!targetClassId) return;
    setSyncingClassId(targetClassId);
    try {
      const res = await api.post<{ synced: boolean; recording?: RecordedVideo | null }>(
        `/api/classroom/classes/${encodeURIComponent(targetClassId)}/sync-recording`,
        {},
      );
      if (res.synced) {
        toast.success('Live stream recording synced from AWS S3.');
        await loadAll();
      } else {
        toast.info('AWS IVS recording is still finalizing in S3 — try again in a few seconds.');
        await handleLoadIvsRecordingsForClass(targetClassId);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not sync recording from S3.');
    } finally {
      setSyncingClassId(null);
    }
  };

  const handleCreateClass = async (e: FormEvent) => {
    e.preventDefault();
    if (!courseId || !subjectId || !chapterId) {
      toast.error('Select a course, subject, and chapter.');
      return;
    }
    try {
      await api.post('/api/classroom/classes', {
        courseId,
        subjectId,
        chapterId,
        title: title.trim(),
        description: description.trim(),
        thumbnailUrl: thumbnailUrl.trim(),
        scheduledDate,
        scheduledTime,
        publishStatus,
        allowOtherTeachersStart: role === 'admin' ? allowOtherTeachersStart : false,
      });
      setTitle('');
      setDescription('');
      setThumbnailUrl('');
      toast.success('Live class scheduled.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create live class.');
    }
  };

  const handleSaveRecording = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const editingRec = recEditingId ? recordings.find((r) => r.id === recEditingId) : null;
      const targetClass = endedClasses.find((c) => c.id === recClassId);

      let targetCourseId = editingRec?.courseId || '';
      let targetSubjectId = editingRec?.subjectId || '';
      let targetChapterId = editingRec?.chapterId || '';

      if (!editingRec) {
        if (recMode === 'live_class') {
          if (!recClassId || !targetClass) {
            toast.error('Choose an ended live class first.');
            return;
          }
          targetCourseId = targetClass.courseId;
          targetSubjectId = targetClass.subjectId;
          targetChapterId = targetClass.chapterId;
        } else {
          if (!courseId || !subjectId || !chapterId) {
            toast.error('Select Course → Subject → Chapter above first.');
            return;
          }
          targetCourseId = courseId;
          targetSubjectId = subjectId;
          targetChapterId = chapterId;
        }
      }

      const payload: Record<string, unknown> = {
        title: recTitle.trim(),
        thumbnailUrl: recThumb.trim(),
        isPublished: recIsPublished,
      };

      if (recSourceMode === 's3_upload') {
        if (!recVideoFile) {
          if (!recEditingId) {
            toast.error('Choose an MP4/WebM/MOV video file to upload to AWS S3.');
            return;
          }
        } else {
          setRecUploadPct(1);
          const objectKey = await uploadFileToS3Presigned(
            recVideoFile,
            'video',
            targetCourseId,
            targetChapterId,
            setRecUploadPct,
          );
          payload.s3Key = objectKey;
        }
      } else if (recSourceMode === 'aws_ivs') {
        if (!recIvsS3Key.trim()) {
          toast.error('Select an AWS IVS auto-recorded S3 playlist or enter its .m3u8 S3 key.');
          return;
        }
        payload.ivsS3Key = recIvsS3Key.trim();
      } else {
        if (!recUrl.trim()) {
          toast.error('Enter a valid HTTPS video link.');
          return;
        }
        payload.videoUrl = recUrl.trim();
      }

      if (recEditingId) {
        await api.patch(`/api/classroom/recordings/${encodeURIComponent(recEditingId)}`, payload);
        toast.success('Video updated.');
      } else if (recMode === 'live_class') {
        await api.post(`/api/classroom/classes/${encodeURIComponent(recClassId)}/recordings`, {
          ...payload,
          allowDuplicateOverride: role === 'admin' ? recAllowDup : false,
        });
        toast.success('Recording attached using the original live class date & time.');
      } else {
        await api.post('/api/classroom/recordings', {
          ...payload,
          courseId: targetCourseId,
          subjectId: targetSubjectId,
          chapterId: targetChapterId,
        });
        toast.success('Direct class video published to chapter.');
      }

      setRecEditingId(null);
      setRecTitle('');
      setRecUrl('');
      setRecIvsS3Key('');
      setRecVideoFile(null);
      setRecUploadPct(null);
      setRecThumb('');
      setRecIsPublished(true);
      setRecAllowDup(false);
      await loadAll();
    } catch (err) {
      setRecUploadPct(null);
      toast.error(err instanceof Error ? err.message : 'Could not save video.');
    }
  };

  const handleSavePdf = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const editingMat = pdfEditingId ? materials.find((m) => m.id === pdfEditingId) : null;
      const targetCourseId = editingMat?.courseId || courseId;
      const targetChapterId = editingMat?.chapterId || chapterId;

      if (!pdfEditingId && !targetChapterId) {
        toast.error('Select Course → Subject → Chapter first.');
        return;
      }

      const payload: Record<string, unknown> = {
        chapterId: targetChapterId,
        title: pdfTitle.trim(),
        description: pdfDesc.trim(),
      };

      if (!pdfFile) {
        if (!pdfEditingId) {
          toast.error('Choose a PDF file to upload to AWS S3.');
          return;
        }
      } else {
        setPdfUploadPct(1);
        try {
          const objectKey = await uploadFileToS3Presigned(
            pdfFile,
            'pdf',
            targetCourseId,
            targetChapterId,
            setPdfUploadPct,
          );
          payload.s3Key = objectKey;
          payload.originalFilename = pdfFile.name;
          payload.sizeBytes = pdfFile.size;
        } catch (s3Err) {
          // For PDFs <= 8 MB, fall back transparently to backend -> S3 upload if bucket CORS isn't set yet
          if (!pdfEditingId && pdfFile.size <= 8 * 1024 * 1024) {
            const dataUrl = await readFileAsDataUrl(pdfFile);
            payload.file = { dataUrl, originalFilename: pdfFile.name };
          } else {
            throw s3Err;
          }
        }
      }

      if (pdfEditingId) {
        await api.patch(`/api/classroom/materials/${encodeURIComponent(pdfEditingId)}`, payload);
        toast.success('PDF updated.');
      } else {
        await api.post('/api/classroom/materials', payload);
        toast.success('PDF stored privately in AWS S3.');
      }
      setPdfEditingId(null);
      setPdfTitle('');
      setPdfFile(null);
      setPdfUploadPct(null);
      setPdfDesc('');
      await loadAll();
    } catch (err) {
      setPdfUploadPct(null);
      toast.error(err instanceof Error ? err.message : 'Could not save PDF.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Safe Readiness Banner */}
      {config && (!config.awsS3?.configured || !config.awsIvs?.configured) && (
        <div className="rounded-[14px] border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs space-y-1.5">
          <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            AWS Media &amp; Live Setup Needed
          </div>
          {config.awsS3 && !config.awsS3.configured && (
            <p className="text-amber-900/80 dark:text-amber-100/80">• {config.awsS3.detail}</p>
          )}
          {config.awsIvs && !config.awsIvs.configured && (
            <p className="text-amber-900/80 dark:text-amber-100/80">• {config.awsIvs.detail}</p>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="flex border-b border-slate-200 dark:border-outline-variant overflow-x-auto">
        {[
          { id: 'classes' as const, label: 'Live Classes', icon: Radio },
          { id: 'recordings' as const, label: 'Recorded Videos (AWS S3 / IVS / URL)', icon: Video },
          { id: 'pdfs' as const, label: 'Chapter PDFs (AWS S3)', icon: FileText },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`relative px-4 py-3 text-xs font-bold whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                active ? 'text-[var(--brand-text)]' : 'text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
              {active && <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--brand-primary)]" />}
            </button>
          );
        })}
      </div>

      {/* Shared Hierarchy Selector across Classes, Recorded Videos, and PDFs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-outline mb-1">
            Course
          </label>
          <CustomSelect
            value={courseId}
            placeholder="Select course…"
            onChange={(val) => {
              setCourseId(val);
              setSubjectId('');
              setChapterId('');
            }}
            options={courses.map((c) => ({ value: c.id, label: c.name }))}
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-outline mb-1">
            Subject
          </label>
          <CustomSelect
            value={subjectId}
            placeholder="Select subject…"
            onChange={(val) => {
              setSubjectId(val);
              setChapterId('');
            }}
            options={filteredSubjects.map((s) => ({ value: s.id, label: s.name }))}
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-outline mb-1">
            Chapter
          </label>
          <CustomSelect
            value={chapterId}
            placeholder="Select chapter…"
            onChange={setChapterId}
            options={filteredChapters.map((c) => ({ value: c.id, label: c.name }))}
          />
        </div>
      </div>

      {/* TAB 1: LIVE CLASSES */}
      {tab === 'classes' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateClass}
            className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5"
          >
            <div className="md:col-span-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Schedule New Live Class</h3>
              <span className="text-[11px] text-slate-500 dark:text-outline">
                No auto-expiry — stays active until manually ended
              </span>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">Class Title</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Fundamental Rights — Part 1"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">Publish Status</label>
              <CustomSelect
                value={publishStatus}
                onChange={(v) => setPublishStatus(v as 'draft' | 'published')}
                options={[
                  { value: 'published', label: 'Published (visible to enrolled students)' },
                  { value: 'draft', label: 'Draft (hidden)' },
                ]}
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">Scheduled Date</label>
              <CalendarPicker value={scheduledDate} onChange={setScheduledDate} />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">Scheduled Time (IST)</label>
              <TimePicker value={scheduledTime} onChange={setScheduledTime} />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Topics covered in this session…"
                className="w-full px-3 py-2 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest"
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                value={thumbnailUrl}
                onChange={(e) => setThumbnailUrl(e.target.value)}
                placeholder="Thumbnail URL (optional)"
                className={INPUT_CLS}
              />
              <label className="h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                <ImagePlus className="w-4 h-4" />
                Upload
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleThumbUpload(e.target.files?.[0], setThumbnailUrl)}
                />
              </label>
            </div>
            {role === 'admin' && (
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-on-surface-variant cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowOtherTeachersStart}
                  onChange={(e) => setAllowOtherTeachersStart(e.target.checked)}
                />
                Allow other assigned course teachers to start this class
              </label>
            )}
            <div className="md:col-span-2">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Create Live Class
              </button>
            </div>
          </form>

          {/* Classes List */}
          <div className="space-y-3">
            {loading ? (
              <div className="h-28 rounded-[16px] bg-slate-200/70 dark:bg-surface-high animate-pulse" />
            ) : classes.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-outline py-8 text-center">
                No live classes scheduled yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {classes.map((cls) => {
                  const dt = formatClassDateAndTime(cls.startedAt || cls.scheduledAt, cls.endedAt);
                  return (
                    <div
                      key={cls.id}
                      className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 flex flex-col gap-3"
                    >
                      <div className="flex items-start gap-3">
                        <div className="w-24 aspect-video rounded-[10px] overflow-hidden bg-slate-100 dark:bg-surface-high shrink-0 flex items-center justify-center">
                          {cls.thumbnailUrl ? (
                            <img src={cls.thumbnailUrl} alt={cls.title} className="w-full h-full object-cover" />
                          ) : (
                            <Radio className="w-5 h-5 text-[var(--brand-primary)]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-sm font-bold truncate">{cls.title}</h4>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                cls.liveStatus === 'live'
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : cls.liveStatus === 'ended'
                                    ? 'bg-slate-200 dark:bg-surface-high text-slate-600 dark:text-outline'
                                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {cls.liveStatus}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 dark:bg-surface-high text-slate-600 dark:text-on-surface-variant">
                              AWS IVS
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-outline truncate mt-0.5">
                            {cls.courseName} → {cls.chapterName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-outline flex items-center gap-2 mt-1 flex-wrap">
                            <span className="inline-flex items-center gap-1"><Calendar className="w-3 h-3" /> {dt.dateLabel}</span>
                            <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" /> {dt.timeLabel}</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-outline-variant/60">
                        {cls.liveStatus === 'scheduled' && cls.canStart && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.post(`/api/classroom/classes/${encodeURIComponent(cls.id)}/start`, {});
                              toast.success('Live class started.');
                              onEnterClassroom(cls.id);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold cursor-pointer"
                          >
                            <Radio className="w-3.5 h-3.5" /> Start &amp; Enter
                          </button>
                        )}
                        {cls.liveStatus === 'live' && (
                          <>
                            <button
                              type="button"
                              onClick={() => onEnterClassroom(cls.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" /> Enter Live Room
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.post(`/api/classroom/classes/${encodeURIComponent(cls.id)}/end`, {});
                                toast.success('Live class ended. Stream recording is syncing to AWS S3 automatically.');
                                await loadAll();
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-red-600 text-white text-xs font-bold cursor-pointer"
                            >
                              <Square className="w-3 h-3 fill-current" /> End
                            </button>
                          </>
                        )}
                        {cls.liveStatus === 'ended' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setRecMode('live_class');
                                setRecClassId(cls.id);
                                setRecTitle(cls.title);
                                setRecThumb(cls.thumbnailUrl || '');
                                setRecSourceMode('aws_ivs');
                                setRecEditingId(null);
                                void handleLoadIvsRecordingsForClass(cls.id);
                                setTab('recordings');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[var(--brand-soft)] text-[var(--brand-text)] text-xs font-bold cursor-pointer"
                            >
                              <Video className="w-3.5 h-3.5" /> {cls.hasPrimaryRecording ? 'View Recording' : 'Sync S3 Recording'}
                            </button>
                            {!cls.hasPrimaryRecording && (
                              <button
                                type="button"
                                disabled={syncingClassId === cls.id}
                                onClick={() => void handleSyncIvsRecording(cls.id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <RefreshCw className={`w-3 h-3 ${syncingClassId === cls.id ? 'animate-spin' : ''}`} />
                                Sync Now
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onEnterClassroom(cls.id)}
                              className="px-3 py-1.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                            >
                              Polls &amp; Chat
                            </button>
                          </>
                        )}
                        {cls.liveStatus !== 'live' && (
                          <button
                            type="button"
                            aria-label="Delete live class"
                            onClick={async () => {
                              await api.del(`/api/classroom/classes/${encodeURIComponent(cls.id)}`);
                              toast.success('Live class deleted.');
                              await loadAll();
                            }}
                            className="ml-auto p-1.5 rounded-[8px] text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: RECORDED VIDEOS (DIRECT UPLOADS WITHOUT LIVE + AUTO AWS S3 LIVE RECORDINGS) */}
      {tab === 'recordings' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSaveRecording}
            className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5"
          >
            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">
                  {recEditingId
                    ? 'Edit Class Video'
                    : recMode === 'direct'
                      ? 'Upload Direct Class Video (No Live Class)'
                      : 'Attach / Sync Live Stream Recording'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                  {recMode === 'direct'
                    ? 'Add standalone pre-recorded lectures with a title, thumbnail, and direct video to any chapter above.'
                    : 'Live streams auto-save to AWS S3 when ended. Sync or override an ended live class recording below.'}
                </p>
              </div>
              {!recEditingId && (
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'direct' as const, label: 'Direct Video (No Live)' },
                    { id: 'live_class' as const, label: 'Ended Live Class' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setRecMode(m.id);
                        if (m.id === 'direct' && recSourceMode === 'aws_ivs') {
                          setRecSourceMode('s3_upload');
                        } else if (m.id === 'live_class') {
                          setRecSourceMode('aws_ivs');
                        }
                      }}
                      className={`px-3 py-1.5 rounded-[9px] text-xs font-semibold border cursor-pointer transition-colors ${
                        recMode === m.id
                          ? 'bg-[var(--brand-soft)] border-[var(--brand-border)] text-[var(--brand-text)]'
                          : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!recEditingId && recMode === 'live_class' && (
              <div className="md:col-span-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-outline">
                    Ended Live Class
                  </label>
                  {recClassId && (
                    <button
                      type="button"
                      disabled={syncingClassId === recClassId}
                      onClick={() => void handleSyncIvsRecording(recClassId)}
                      className="text-[11px] font-semibold text-[var(--brand-text)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${syncingClassId === recClassId ? 'animate-spin' : ''}`} />
                      Auto-Sync Live Stream from S3
                    </button>
                  )}
                </div>
                <CustomSelect
                  value={recClassId}
                  placeholder={endedClasses.length === 0 ? 'No ended live classes yet' : 'Select ended live class…'}
                  onChange={(val) => {
                    setRecClassId(val);
                    setIvsClassVideos([]);
                    const found = endedClasses.find((c) => c.id === val);
                    if (found) {
                      setRecTitle(found.title);
                      setRecThumb(found.thumbnailUrl || '');
                      if (found.streamProvider === 'aws_ivs' && found.awsIvsChannelArn) {
                        void handleLoadIvsRecordingsForClass(val);
                      }
                    }
                  }}
                  options={endedClasses.map((c) => {
                    const d = formatClassDateAndTime(c.startedAt || c.scheduledAt, c.endedAt);
                    return {
                      value: c.id,
                      label: `${c.title} · ${d.dateLabel} (${d.timeLabel})${c.hasPrimaryRecording ? ' [Has recording]' : ''}`,
                    };
                  })}
                />
              </div>
            )}

            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                Video Storage / Source
              </label>
              <div className="flex flex-wrap gap-2">
                {(recMode === 'direct' && !recEditingId
                  ? [
                      { id: 's3_upload' as const, label: 'Upload Direct Video to AWS S3' },
                      { id: 'external_url' as const, label: 'Direct / External HTTPS Link' },
                    ]
                  : [
                      { id: 's3_upload' as const, label: 'Upload Video to AWS S3' },
                      { id: 'aws_ivs' as const, label: 'AWS IVS Recording (Auto S3)' },
                      { id: 'external_url' as const, label: 'External HTTPS Link' },
                    ]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRecSourceMode(opt.id)}
                    className={`px-3 py-1.5 rounded-[9px] text-xs font-semibold border cursor-pointer transition-colors ${
                      recSourceMode === opt.id
                        ? 'bg-[var(--brand-soft)] border-[var(--brand-border)] text-[var(--brand-text)]'
                        : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">Video Title</label>
              <input
                required
                value={recTitle}
                onChange={(e) => setRecTitle(e.target.value)}
                placeholder="e.g. Chapter 2 — Complete Concept Lecture"
                className={INPUT_CLS}
              />
            </div>

            {recSourceMode === 's3_upload' && (
              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                  Video File (MP4 / WebM / MOV → Private AWS S3)
                </label>
                <label className="h-10 px-3 rounded-[10px] border border-dashed border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest flex items-center justify-between gap-2 text-xs cursor-pointer">
                  <span className="truncate text-slate-700 dark:text-on-surface">
                    {recVideoFile
                      ? `${recVideoFile.name} (${formatBytes(recVideoFile.size)})`
                      : recEditingId
                        ? 'Choose replacement video (optional)'
                        : 'Choose MP4 / WebM / MOV file…'}
                  </span>
                  <CloudUpload className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                    className="hidden"
                    onChange={(e) => setRecVideoFile(e.target.files?.[0] || null)}
                  />
                </label>
                {recUploadPct !== null && (
                  <div className="mt-1.5 space-y-1">
                    <div className="h-1.5 rounded-full bg-slate-200 dark:bg-surface-high overflow-hidden">
                      <div
                        className="h-full bg-[var(--brand-primary)] transition-all"
                        style={{ width: `${recUploadPct}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-outline">Uploading to AWS S3… {recUploadPct}%</p>
                  </div>
                )}
              </div>
            )}

            {recSourceMode === 'aws_ivs' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-outline">
                    AWS IVS Auto-Recorded HLS Key (.m3u8 in AWS S3)
                  </label>
                  {recClassId && (
                    <button
                      type="button"
                      onClick={() => void handleLoadIvsRecordingsForClass(recClassId)}
                      className="text-[11px] font-semibold text-[var(--brand-text)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingIvsVideos ? 'animate-spin' : ''}`} />
                      Fetch IVS Recordings
                    </button>
                  )}
                </div>
                <input
                  value={recIvsS3Key}
                  onChange={(e) => setRecIvsS3Key(e.target.value)}
                  placeholder="ivs/v1/<account>/<channelId>/.../media/hls/master.m3u8"
                  className={INPUT_CLS}
                />
                {ivsClassVideos.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {ivsClassVideos.map((cv) => (
                      <button
                        key={cv.s3Key}
                        type="button"
                        onClick={() => setRecIvsS3Key(cv.s3Key)}
                        className={`px-2.5 py-1 rounded-[8px] border text-[11px] font-semibold cursor-pointer ${
                          recIvsS3Key === cv.s3Key
                            ? 'bg-[var(--brand-soft)] border-[var(--brand-border)] text-[var(--brand-text)]'
                            : 'border-slate-200 dark:border-outline-variant'
                        }`}
                      >
                        {cv.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {recSourceMode === 'external_url' && (
              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                  HTTPS Video Link (Direct MP4/HLS, YouTube, Vimeo, Bunny)
                </label>
                <input
                  required={recSourceMode === 'external_url' && !recEditingId}
                  type="url"
                  value={recUrl}
                  onChange={(e) => setRecUrl(e.target.value)}
                  placeholder="https://..."
                  className={INPUT_CLS}
                />
              </div>
            )}

            <div className="flex items-center gap-2 md:col-span-2">
              <input
                value={recThumb}
                onChange={(e) => setRecThumb(e.target.value)}
                placeholder="Thumbnail URL (optional — or upload image)"
                className={INPUT_CLS}
              />
              <label className="h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                <ImagePlus className="w-4 h-4" />
                Upload Thumbnail
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleThumbUpload(e.target.files?.[0], setRecThumb)}
                />
              </label>
            </div>
            <div className="md:col-span-2 flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={recIsPublished}
                  onChange={(e) => setRecIsPublished(e.target.checked)}
                />
                Published (visible to enrolled students)
              </label>
              {role === 'admin' && !recEditingId && recMode === 'live_class' && (
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recAllowDup}
                    onChange={(e) => setRecAllowDup(e.target.checked)}
                  />
                  Allow extra recording part for this live class (Admin override)
                </label>
              )}
            </div>
            <div className="md:col-span-2 flex gap-2">
              <button
                type="submit"
                disabled={recUploadPct !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {recUploadPct !== null ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {recEditingId
                  ? 'Save Changes'
                  : recMode === 'direct'
                    ? 'Save Direct Video'
                    : 'Save Recording'}
              </button>
              {recEditingId && (
                <button
                  type="button"
                  onClick={() => {
                    setRecEditingId(null);
                    setRecTitle('');
                    setRecUrl('');
                    setRecIvsS3Key('');
                    setRecVideoFile(null);
                    setRecThumb('');
                    setRecIsPublished(true);
                  }}
                  className="px-4 py-2 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {recordings
              .filter((rv) => (!courseId || rv.courseId === courseId) && (!chapterId || rv.chapterId === chapterId))
              .map((rv) => {
                const meta = formatRecordedVideoMeta(rv);
                const providerLabel =
                  rv.videoProvider === 'aws_s3'
                    ? 'AWS S3 (Private)'
                    : rv.videoProvider === 'aws_ivs'
                      ? 'AWS IVS (Auto S3)'
                      : rv.videoProvider.replace('_', ' ');
                return (
                  <div
                    key={rv.id}
                    className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewVideo(rv)}
                      className="relative aspect-video bg-slate-900 flex items-center justify-center overflow-hidden cursor-pointer group"
                    >
                      {rv.thumbnailUrl ? (
                        <img src={rv.thumbnailUrl} alt={rv.title} className="w-full h-full object-cover" />
                      ) : (
                        <Video className="w-8 h-8 text-white/60" />
                      )}
                      <span className="absolute inset-0 bg-black/30 group-hover:bg-black/15 transition-colors flex items-center justify-center">
                        <span className="w-10 h-10 rounded-full bg-[var(--brand-primary)] text-[var(--brand-on-primary)] flex items-center justify-center shadow-lg">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                      </span>
                      <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/70 text-[10px] font-semibold text-white">
                        {providerLabel}
                      </span>
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/70 text-[10px] font-semibold text-white">
                        {rv.liveClassId ? 'Live Recording' : 'Direct Video'}
                      </span>
                    </button>
                    <div className="p-3.5 space-y-2 flex-1 flex flex-col">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-sm font-bold line-clamp-2">{rv.title}</h4>
                        {!rv.isPublished && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-surface-high text-[10px] font-bold text-slate-600 dark:text-outline shrink-0">
                            Draft
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-outline">
                        {meta.isLiveRecording
                          ? `${meta.dateLabel} · ${meta.timeLabel}`
                          : `Uploaded ${meta.dateLabel}`}
                      </p>
                      <div className="mt-auto pt-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setRecEditingId(rv.id);
                            setRecMode(rv.liveClassId ? 'live_class' : 'direct');
                            setRecTitle(rv.title);
                            setRecUrl(rv.videoUrl);
                            setRecIvsS3Key(rv.videoProvider === 'aws_ivs' ? rv.s3Key || '' : '');
                            setRecThumb(rv.thumbnailUrl);
                            setRecIsPublished(rv.isPublished !== false);
                            setRecSourceMode(
                              rv.videoProvider === 'aws_s3'
                                ? 's3_upload'
                                : rv.videoProvider === 'aws_ivs'
                                  ? 'aws_ivs'
                                  : 'external_url',
                            );
                          }}
                          className="px-2.5 py-1.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.del(`/api/classroom/recordings/${encodeURIComponent(rv.id)}`);
                            toast.success('Video removed.');
                            await loadAll();
                          }}
                          className="ml-auto p-1.5 rounded-[8px] text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* TAB 3: CHAPTER PDFs (AWS S3 PRIVATE STORAGE) */}
      {tab === 'pdfs' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSavePdf}
            className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5"
          >
            <div className="md:col-span-2">
              <h3 className="text-sm font-bold">
                {pdfEditingId ? 'Edit Chapter PDF' : 'Add Chapter PDF (AWS S3)'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                Uploaded PDFs stay inside your private AWS S3 bucket and open only inside the watermarked student viewer.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">PDF Title</label>
              <input required value={pdfTitle} onChange={(e) => setPdfTitle(e.target.value)} className={INPUT_CLS} />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                PDF File (max 50 MB → Private AWS S3)
              </label>
              <label className="h-10 px-3 rounded-[10px] border border-dashed border-slate-300 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest flex items-center justify-between gap-2 text-xs cursor-pointer">
                <span className="truncate text-slate-700 dark:text-on-surface">
                  {pdfFile
                    ? `${pdfFile.name} (${formatBytes(pdfFile.size)})`
                    : pdfEditingId
                      ? 'Choose replacement PDF (optional)'
                      : 'Choose PDF file…'}
                </span>
                <CloudUpload className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                />
              </label>
              {pdfUploadPct !== null && (
                <div className="mt-1.5 space-y-1">
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-surface-high overflow-hidden">
                    <div
                      className="h-full bg-[var(--brand-primary)] transition-all"
                      style={{ width: `${pdfUploadPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-outline">Uploading PDF to AWS S3… {pdfUploadPct}%</p>
                </div>
              )}
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">Notes (optional)</label>
              <input value={pdfDesc} onChange={(e) => setPdfDesc(e.target.value)} className={INPUT_CLS} />
            </div>
            <div className="md:col-span-2 flex gap-2">
              <button
                type="submit"
                disabled={pdfUploadPct !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {pdfUploadPct !== null ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                {pdfEditingId ? 'Update PDF' : 'Save PDF to Chapter'}
              </button>
              {pdfEditingId && (
                <button
                  type="button"
                  onClick={() => {
                    setPdfEditingId(null);
                    setPdfTitle('');
                    setPdfFile(null);
                    setPdfDesc('');
                  }}
                  className="px-4 py-2 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="space-y-2.5">
            {materials
              .filter((m) => !chapterId || m.chapterId === chapterId)
              .map((m) => (
                <div
                  key={m.id}
                  className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-3.5 flex flex-wrap items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-[10px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold truncate">{m.title}</p>
                      <p className="text-[11px] text-slate-500 dark:text-outline truncate">
                        {m.sourceType === 'aws_s3'
                          ? `AWS S3 (Private${m.sizeBytes ? ` · ${formatBytes(m.sizeBytes)}` : ''})`
                          : 'Private Upload'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewPdf(m)}
                      className="px-3 py-1.5 rounded-[8px] bg-[var(--brand-soft)] text-[var(--brand-text)] text-xs font-bold cursor-pointer"
                    >
                      Open PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPdfEditingId(m.id);
                        setPdfTitle(m.title);
                        setPdfDesc(m.description || '');
                      }}
                      className="px-2.5 py-1.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      aria-label="Delete PDF"
                      onClick={async () => {
                        await api.del(`/api/classroom/materials/${encodeURIComponent(m.id)}`);
                        toast.success('PDF removed.');
                        await loadAll();
                      }}
                      className="p-1.5 rounded-[8px] text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {previewPdf && (
        <InAppPdfViewer
          materialId={previewPdf.id}
          title={previewPdf.title}
          role={role}
          watermarkText={`Adyansh Academy • ${role.toUpperCase()}`}
          onClose={() => setPreviewPdf(null)}
        />
      )}

      {previewVideo && (
        <InAppVideoPlayer
          recordingId={previewVideo.id}
          liveClassId={previewVideo.liveClassId}
          title={previewVideo.title}
          classStartedAt={previewVideo.classStartedAt}
          classEndedAt={previewVideo.classEndedAt}
          role={role}
          onClose={() => setPreviewVideo(null)}
        />
      )}
    </div>
  );
}
