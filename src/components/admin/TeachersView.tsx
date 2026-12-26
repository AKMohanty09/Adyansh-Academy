import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { ActionSpinner } from '../ActionLoaderViewport';
import { CalendarPicker } from '../DateTimePickers';
import type { AdminHeaderOverride } from './AdminLayout';
import {
  TEACHER_PALETTES,
  pickUniqueTeacherPalette,
  resolveTeacherColors,
} from '../../utils/teacherColors';
import type { TeacherPublicInfo } from '../../shared/types';

interface IssuedCredentials {
  teacherName: string;
  email: string;
  temporaryPassword: string;
  loginUrl: string;
  isReset?: boolean;
}

interface TeachersViewProps {
  refreshSignal?: number;
  onHeaderChange?: (override: AdminHeaderOverride | null) => void;
}

const INPUT_CLS =
  'w-full px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]';

/**
 * Center-crops and compresses any uploaded portrait image to the recommended 375x485 aspect ratio.
 */
function cropAndCompressPortrait(file: File, targetW = 375, targetH = 485): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please select a PNG, JPG, or WebP image file.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const targetRatio = targetW / targetH;
        const srcW = img.width || targetW;
        const srcH = img.height || targetH;
        const srcRatio = srcW / srcH;

        let cropW = srcW;
        let cropH = srcH;
        let cropX = 0;
        let cropY = 0;

        if (srcRatio > targetRatio) {
          cropW = srcH * targetRatio;
          cropX = (srcW - cropW) / 2;
        } else {
          cropH = srcW / targetRatio;
          cropY = (srcH - cropH) / 2;
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas is unavailable in this browser.'));
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, targetW, targetH);
        const keepAlpha = file.type === 'image/png' || file.type === 'image/webp';
        if (keepAlpha) {
          const webpUrl = canvas.toDataURL('image/webp', 0.9);
          if (webpUrl.startsWith('data:image/webp')) {
            resolve(webpUrl);
            return;
          }
          resolve(canvas.toDataURL('image/png'));
          return;
        }
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function getInitials(name: string): string {
  return (
    (name || 'T')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'T'
  );
}

export function TeachersView({ refreshSignal = 0, onHeaderChange }: TeachersViewProps) {
  const [teachers, setTeachers] = useState<TeacherPublicInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [viewMode, setViewMode] = useState<'list' | 'create' | 'edit' | 'credentials'>('list');
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [issuedCreds, setIssuedCreds] = useState<IssuedCredentials | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TeacherPublicInfo | null>(null);
  const [resetTarget, setResetTarget] = useState<TeacherPublicInfo | null>(null);
  const [busyId, setBusyId] = useState('');

  const [form, setForm] = useState({
    id: '',
    fullName: '',
    mobile: '',
    experience: '',
    shortDescription: '',
    dateOfBirth: '',
    avatarUrl: '',
    bgColor: '#EAF5FF',
    bgColorDark: '#132638',
    isActive: true,
  });

  const onHeaderChangeRef = useRef(onHeaderChange);
  onHeaderChangeRef.current = onHeaderChange;

  const load = async () => {
    try {
      const res = await adminApi.get<{ teachers: TeacherPublicInfo[] }>('/api/admin/teachers');
      setTeachers(res.teachers || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load teachers.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshSignal]);

  const openCreate = () => {
    setForm({
      id: '',
      fullName: '',
      mobile: '',
      experience: '',
      shortDescription: '',
      dateOfBirth: '',
      avatarUrl: '',
      bgColor: pickUniqueTeacherPalette(teachers, teachers.length).bgColor,
      bgColorDark: pickUniqueTeacherPalette(teachers, teachers.length).bgColorDark,
      isActive: true,
    });
    setViewMode('create');
  };

  const openEdit = (t: TeacherPublicInfo) => {
    const resolved = resolveTeacherColors(t);
    setForm({
      id: t.id,
      fullName: t.fullName,
      mobile: t.mobile,
      experience: t.experience,
      shortDescription: t.shortDescription,
      dateOfBirth: t.dateOfBirth || '',
      avatarUrl: t.avatarUrl || '',
      bgColor: resolved.bgLight,
      bgColorDark: resolved.bgDark,
      isActive: t.isActive,
    });
    setViewMode('edit');
  };

  const actionsRef = useRef({ openCreate });
  actionsRef.current = { openCreate };

  useEffect(() => {
    const updateHeader = onHeaderChangeRef.current;
    if (!updateHeader) return;
    if (viewMode === 'list') {
      updateHeader({
        title: 'Teacher Management',
        actions: (
          <button
            type="button"
            onClick={() => actionsRef.current.openCreate()}
            className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Add Teacher</span>
          </button>
        ),
      });
    } else if (viewMode === 'create') {
      updateHeader({
        parent: 'Teacher Management',
        title: 'Register New Teacher',
        onBack: () => setViewMode('list'),
      });
    } else if (viewMode === 'edit') {
      updateHeader({
        parent: 'Teacher Management',
        title: `Edit: ${form.fullName.trim() || 'Teacher'}`,
        onBack: () => setViewMode('list'),
      });
    } else if (viewMode === 'credentials') {
      updateHeader({
        parent: 'Teacher Management',
        title: issuedCreds?.isReset ? 'Password Regenerated' : 'Teacher Credentials Ready',
        onBack: () => {
          setIssuedCreds(null);
          setViewMode('list');
        },
      });
    }
  }, [viewMode, form.fullName, issuedCreds?.isReset]);

  useEffect(() => {
    return () => {
      onHeaderChangeRef.current?.(null);
    };
  }, []);

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await cropAndCompressPortrait(file, 375, 485);
      setForm((f) => ({ ...f, avatarUrl: dataUrl }));
      toast.success('Portrait cropped to 375×485 and ready to save.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.fullName.trim().length < 2) {
      toast.error('Enter the teacher full name.');
      return;
    }
    if (form.mobile.trim().length < 7) {
      toast.error('Enter a valid mobile number.');
      return;
    }
    setSaving(true);
    try {
      if (viewMode === 'create') {
        const res = await adminApi.post<{
          teacher: TeacherPublicInfo;
          credentials: IssuedCredentials;
        }>('/api/admin/teachers', {
          fullName: form.fullName.trim(),
          mobile: form.mobile.trim(),
          experience: form.experience.trim() || 'Faculty',
          shortDescription: form.shortDescription.trim(),
          dateOfBirth: form.dateOfBirth.trim(),
          avatarUrl: form.avatarUrl,
          bgColor: form.bgColor,
          bgColorDark: form.bgColorDark,
        });
        setIssuedCreds({ ...res.credentials, isReset: false });
        setViewMode('credentials');
        await load();
        toast.success(`Teacher account created for ${res.teacher.fullName}.`);
      } else if (viewMode === 'edit') {
        await adminApi.patch(`/api/admin/teachers/${form.id}`, {
          fullName: form.fullName.trim(),
          mobile: form.mobile.trim(),
          experience: form.experience.trim(),
          shortDescription: form.shortDescription.trim(),
          dateOfBirth: form.dateOfBirth.trim(),
          avatarUrl: form.avatarUrl,
          bgColor: form.bgColor,
          bgColorDark: form.bgColorDark,
          isActive: form.isActive,
        });
        toast.success(`Updated ${form.fullName.trim()}.`);
        setViewMode('list');
        await load();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save teacher.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (t: TeacherPublicInfo) => {
    setBusyId(t.id);
    try {
      await adminApi.patch(`/api/admin/teachers/${t.id}`, { isActive: !t.isActive });
      toast.success(`${t.fullName} is now ${!t.isActive ? 'active' : 'deactivated'}.`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusyId('');
    }
  };

  const handleResetPassword = async () => {
    if (!resetTarget) return;
    setBusyId(resetTarget.id);
    try {
      const res = await adminApi.post<{
        teacher: TeacherPublicInfo;
        credentials: IssuedCredentials;
      }>(`/api/admin/teachers/${resetTarget.id}/reset-password`, {});
      setResetTarget(null);
      setIssuedCreds({ ...res.credentials, isReset: true });
      setViewMode('credentials');
      await load();
      toast.success('New temporary password generated.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not regenerate password.');
    } finally {
      setBusyId('');
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setBusyId(confirmDelete.id);
    try {
      await adminApi.del(`/api/admin/teachers/${confirmDelete.id}`);
      toast.success(`Removed teacher "${confirmDelete.fullName}". Assigned courses were safely unassigned.`);
      setConfirmDelete(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete teacher.');
    } finally {
      setBusyId('');
    }
  };

  const copyText = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copied.`);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 2000);
    } catch {
      toast.error('Clipboard unavailable — please select and copy manually.');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return teachers.filter((t) => {
      if (statusFilter === 'active' && !t.isActive) return false;
      if (statusFilter === 'inactive' && t.isActive) return false;
      if (!q) return true;
      return (
        t.fullName.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.mobile.toLowerCase().includes(q)
      );
    });
  }, [teachers, search, statusFilter]);

  if (loading) {
    return <AppPreloader variant="admin_teachers" fullScreen={false} message="Loading teachers..." />;
  }

  // ---- CREDENTIAL SUCCESS SCREEN ----
  if (viewMode === 'credentials' && issuedCreds) {
    const allText = [
      `Adyansh Academy — Teacher Portal Credentials`,
      `Name: ${issuedCreds.teacherName}`,
      `Login Email: ${issuedCreds.email}`,
      `Temporary Password: ${issuedCreds.temporaryPassword}`,
      `Login URL: ${issuedCreds.loginUrl}`,
      ``,
      `Please sign in and set a new personal password on your first login.`,
    ].join('\n');

    const waHref = `https://wa.me/?text=${encodeURIComponent(allText)}`;

    return (
      <div className="max-w-xl mx-auto animate-surface-enter">
        <div className="rounded-[20px] border border-emerald-200 dark:border-emerald-800/60 bg-white dark:bg-surface-container overflow-hidden shadow-lg">
          <div className="p-6 bg-emerald-50/70 dark:bg-emerald-950/30 border-b border-emerald-200/80 dark:border-emerald-900/50 flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-[12px] bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface">
                {issuedCreds.isReset ? 'Temporary Password Regenerated' : 'Teacher Account Created'}
              </h2>
              <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-1">
                Share these credentials securely now. For security, this temporary password is shown only once and cannot be retrieved later.
              </p>
            </div>
          </div>

          <div className="p-6 space-y-4">
            {[
              { key: 'name', label: 'Teacher Name', value: issuedCreds.teacherName, copyable: false },
              { key: 'email', label: 'Generated Login Email', value: issuedCreds.email, copyable: true, mono: true },
              { key: 'password', label: 'Temporary Password', value: issuedCreds.temporaryPassword, copyable: true, mono: true },
              { key: 'url', label: 'Teacher Login URL', value: issuedCreds.loginUrl, copyable: true, mono: true },
            ].map((row) => (
              <div
                key={row.key}
                className="p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-outline">
                    {row.label}
                  </p>
                  <p className={`text-sm font-bold text-slate-900 dark:text-on-surface mt-0.5 break-all ${row.mono ? 'tabular-nums tracking-tight' : ''}`}>
                    {row.value}
                  </p>
                </div>
                {row.copyable && (
                  <button
                    type="button"
                    onClick={() => copyText(row.key, row.value, row.label)}
                    className="h-8 px-2.5 rounded-[9px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {copiedKey === row.key ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey === row.key ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </div>
            ))}

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => copyText('all', allText, 'All credentials')}
                className="flex-1 min-w-[140px] h-10 px-4 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'all' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>Copy All Details</span>
              </button>
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-w-[160px] h-10 px-4 rounded-[11px] bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Share via WhatsApp</span>
              </a>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-outline-variant flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setIssuedCreds(null);
                  setViewMode('list');
                }}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
              >
                Done — Back to Teachers
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---- DEDICATED CREATE / EDIT TEACHER FORM ----
  if (viewMode === 'create' || viewMode === 'edit') {
    return (
      <form onSubmit={handleSubmit} className="max-w-3xl space-y-5 animate-surface-enter">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
          {/* Portrait Upload Column (375x485 recommended) */}
          <section className="md:col-span-4 p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
              Profile Picture
            </h2>
            {(() => {
              const previewColors = resolveTeacherColors({
                id: form.id,
                fullName: form.fullName,
                bgColor: form.bgColor,
                bgColorDark: form.bgColorDark,
              });
              return (
                <div
                  style={{
                    ['--tint-light' as string]: previewColors.bgLight,
                    ['--tint-dark' as string]: previewColors.bgDark,
                    ['--tint-border-light' as string]: previewColors.borderLight,
                    ['--tint-border-dark' as string]: previewColors.borderDark,
                  }}
                  className="theme-tint-surface mx-auto w-full max-w-[200px] aspect-[375/485] rounded-[14px] overflow-hidden border flex items-center justify-center"
                >
                  {form.avatarUrl ? (
                    <img src={form.avatarUrl} alt="Teacher portrait" className="w-full h-full object-cover object-top" />
                  ) : (
                    <span className="font-display text-3xl font-bold text-slate-700 dark:text-white/90">
                      {getInitials(form.fullName)}
                    </span>
                  )}
                </div>
              );
            })()}
            <p className="text-[11px] text-center text-slate-500 dark:text-outline">
              Recommended: 375 × 485 px. Auto-cropped &amp; compressed.
            </p>
            <div className="flex flex-col gap-2">
              <label className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{form.avatarUrl ? 'Replace Photo' : 'Upload Photo'}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleAvatarUpload} className="hidden" />
              </label>
              {form.avatarUrl && (
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, avatarUrl: '' }))}
                  className="h-8 text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                >
                  Remove Photo
                </button>
              )}
              <div className="pt-3 border-t border-slate-100 dark:border-outline-variant space-y-2 text-left">
                <p className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">
                  Photo Background Color
                </p>
                <div className="grid grid-cols-6 gap-1.5">
                  {TEACHER_PALETTES.map((palette) => {
                    const selected = form.bgColor.toUpperCase() === palette.bgLight.toUpperCase();
                    return (
                      <button
                        key={palette.id}
                        type="button"
                        title={palette.label}
                        aria-label={`Use ${palette.label} background`}
                        aria-pressed={selected}
                        onClick={() =>
                          setForm((f) => ({
                            ...f,
                            bgColor: palette.bgLight.toUpperCase(),
                            bgColorDark: palette.bgDark.toUpperCase(),
                          }))
                        }
                        style={{
                          background: `linear-gradient(135deg, ${palette.bgLight} 50%, ${palette.bgDark} 50%)`,
                        }}
                        className={`h-7 w-full rounded-[8px] border transition-all cursor-pointer ${
                          selected
                            ? 'ring-2 ring-[var(--brand-primary)] ring-offset-1 border-[var(--brand-primary)]'
                            : 'border-slate-300 dark:border-outline-variant hover:scale-105'
                        }`}
                      />
                    );
                  })}
                </div>
                <p className="text-[10.5px] text-slate-500 dark:text-outline">
                  Remembered everywhere this teacher&apos;s photo appears (light &amp; dark themes).
                </p>
              </div>
            </div>
          </section>

          {/* Details Form Column */}
          <section className="md:col-span-8 p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
              Faculty Information
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label htmlFor="tch-name" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Full Name
                </label>
                <input
                  id="tch-name"
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  placeholder="e.g., Dr. Rajesh Mohanty"
                  className={`${INPUT_CLS} h-10`}
                />
              </div>
              <div>
                <label htmlFor="tch-mobile" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Mobile Number
                </label>
                <input
                  id="tch-mobile"
                  required
                  value={form.mobile}
                  onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                  placeholder="+91 98765 43210"
                  className={`${INPUT_CLS} h-10 tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="tch-dob" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Date of Birth
                </label>
                <CalendarPicker
                  id="tch-dob"
                  value={form.dateOfBirth}
                  onChange={(val) => setForm({ ...form, dateOfBirth: val })}
                  placeholder="Pick date of birth"
                  ariaLabel="Teacher date of birth"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="tch-exp" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Teaching Experience
                </label>
                <input
                  id="tch-exp"
                  required
                  value={form.experience}
                  onChange={(e) => setForm({ ...form, experience: e.target.value })}
                  placeholder="e.g., 8 years teaching Polity & Current Affairs"
                  className={`${INPUT_CLS} h-10`}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="tch-desc" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Short Description
                </label>
                <textarea
                  id="tch-desc"
                  rows={3}
                  maxLength={600}
                  value={form.shortDescription}
                  onChange={(e) => setForm({ ...form, shortDescription: e.target.value })}
                  placeholder="Brief academic background, specializations, and achievements..."
                  className={`${INPUT_CLS} py-2.5`}
                />
              </div>
            </div>

            {viewMode === 'create' ? (
              <div className="p-3.5 rounded-[12px] border border-[var(--brand-border)] bg-[var(--brand-soft)] text-xs text-slate-700 dark:text-on-surface-variant">
                On creation, a unique login email and cryptographically secure temporary password will be automatically generated on the server. The teacher must change their password on first login.
              </div>
            ) : (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                />
                Account Active (can log in &amp; be assigned to courses)
              </label>
            )}
          </section>
        </div>

        <div className="p-4 sm:px-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex justify-end gap-2.5">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className="h-10 px-4 rounded-[11px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-10 px-5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {saving && <ActionSpinner size="sm" />}
            <span>{viewMode === 'create' ? 'Create Teacher Account' : 'Save Changes'}</span>
          </button>
        </div>
      </form>
    );
  }

  // ---- TEACHERS LIST ----
  const activeCount = teachers.filter((t) => t.isActive).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-on-surface-variant">
          <span>
            <strong className="font-display text-sm font-bold text-slate-900 dark:text-on-surface tabular-nums">
              {teachers.length}
            </strong>{' '}
            Total Faculty
          </span>
          <span className="text-slate-300 dark:text-outline-variant">•</span>
          <span>
            <strong className="font-display text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {activeCount}
            </strong>{' '}
            Active
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, or phone..."
              aria-label="Search teachers"
              className={`${INPUT_CLS} h-9 pl-9 text-xs`}
            />
          </div>
          <div className="flex items-center rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-0.5 text-xs">
            {(['all', 'active', 'inactive'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`px-2.5 py-1 rounded-[8px] font-semibold capitalize transition-colors cursor-pointer ${
                  statusFilter === s
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                    : 'text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
          <UserPlus className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
            {teachers.length === 0 ? 'No teachers registered yet' : 'No matching teachers'}
          </p>
          <p className="text-xs text-slate-500 dark:text-outline max-w-sm mx-auto">
            Register faculty members to generate secure login accounts and assign them to courses.
          </p>
          {teachers.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Register First Teacher</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((t) => {
            const colors = resolveTeacherColors(t);
            return (
            <article
              key={t.id}
              className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden flex flex-col"
            >
              <div className="p-4 flex items-start gap-3.5 flex-1">
                <div
                  style={{
                    ['--tint-light' as string]: colors.bgLight,
                    ['--tint-dark' as string]: colors.bgDark,
                    ['--tint-border-light' as string]: colors.borderLight,
                    ['--tint-border-dark' as string]: colors.borderDark,
                  }}
                  className="theme-tint-surface w-14 h-[72px] rounded-[12px] overflow-hidden border shrink-0 flex items-center justify-center shadow-xs"
                >
                  {t.avatarUrl ? (
                    <img src={t.avatarUrl} alt={t.fullName} className="w-full h-full object-cover object-top" />
                  ) : (
                    <span className="font-display text-base font-bold text-slate-700 dark:text-white/90">
                      {getInitials(t.fullName)}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface leading-snug truncate">
                      {t.fullName}
                    </h3>
                    <span
                      className={`text-[11px] font-semibold shrink-0 ${
                        t.isActive
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {t.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-outline truncate">{t.email}</p>
                  <p className="text-xs text-slate-600 dark:text-on-surface-variant inline-flex items-center gap-1">
                    <Phone className="w-3 h-3 shrink-0" />
                    <span className="tabular-nums">{t.mobile}</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-outline line-clamp-1">{t.experience}</p>
                  <div className="flex items-center gap-3 pt-1 text-[11px] text-slate-500 dark:text-outline">
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <BookOpen className="w-3 h-3" />
                      {t.assignedCourseCount ?? 0} courses
                    </span>
                    {t.mustChangePassword && (
                      <span className="text-amber-700 dark:text-amber-300 font-semibold">
                        Password reset pending
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-outline-variant flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={() => openEdit(t)}
                  className="h-8 px-2.5 rounded-[9px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center gap-1 cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                  <span>Edit</span>
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setResetTarget(t)}
                    title="Regenerate temporary password"
                    aria-label={`Reset password for ${t.fullName}`}
                    className="h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 inline-flex items-center justify-center cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busyId === t.id}
                    onClick={() => toggleActive(t)}
                    title={t.isActive ? 'Deactivate teacher' : 'Activate teacher'}
                    aria-label={t.isActive ? `Deactivate ${t.fullName}` : `Activate ${t.fullName}`}
                    className="h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                  >
                    {t.isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5 text-emerald-600" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(t)}
                    aria-label={`Delete ${t.fullName}`}
                    className="h-8 w-8 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </article>
            );
          })}
        </div>
      )}

      {/* RESET PASSWORD CONFIRMATION */}
      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setResetTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant flex items-center gap-2.5">
              <KeyRound className="w-5 h-5 text-amber-500" />
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                Regenerate Temporary Password
              </h3>
            </div>
            <div className="p-5 text-xs text-slate-600 dark:text-on-surface-variant space-y-2">
              <p>
                This will immediately invalidate the current password for <strong className="text-slate-900 dark:text-on-surface">{resetTarget.fullName}</strong> ({resetTarget.email}) and require a password change on their next login.
              </p>
              <p>The new temporary password will be shown once.</p>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-outline-variant flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === resetTarget.id}
                onClick={handleResetPassword}
                className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {busyId === resetTarget.id && <ActionSpinner size="sm" />}
                <span>Generate New Password</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE TEACHER CONFIRMATION */}
      {confirmDelete && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setConfirmDelete(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant flex items-center gap-2.5">
              <ShieldAlert className="w-5 h-5 text-red-600" />
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                Delete Teacher Account
              </h3>
            </div>
            <div className="p-5 text-xs text-slate-600 dark:text-on-surface-variant">
              Remove <strong className="text-slate-900 dark:text-on-surface">{confirmDelete.fullName}</strong>? Any courses assigned to this teacher will be safely unassigned without losing course data.
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-outline-variant flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === confirmDelete.id}
                onClick={handleDelete}
                className="h-9 px-4 rounded-[10px] bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
              >
                Delete Teacher
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
