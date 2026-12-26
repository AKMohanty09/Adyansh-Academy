import { useState, type ChangeEvent, type FormEvent } from 'react';
import { KeyRound, Save, Upload } from 'lucide-react';
import { setTeacherToken, teacherApi } from '../../lib/api';
import { readFileAsDataUrl } from '../../utils/mediaUpload';
import { toast } from '../../utils/toastStore';
import { ActionSpinner } from '../ActionLoaderViewport';
import { CalendarPicker } from '../DateTimePickers';
import { resolveTeacherColors } from '../../utils/teacherColors';
import type { TeacherPublicInfo } from '../../shared/types';

interface TeacherProfileViewProps {
  teacher: TeacherPublicInfo;
  onUpdated: (teacher: TeacherPublicInfo) => void;
}

const INPUT_CLS =
  'w-full px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]';

export function TeacherProfileView({ teacher, onUpdated }: TeacherProfileViewProps) {
  const [form, setForm] = useState({
    fullName: teacher.fullName,
    mobile: teacher.mobile,
    experience: teacher.experience,
    shortDescription: teacher.shortDescription,
    dateOfBirth: teacher.dateOfBirth || '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const handleAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file.');
      return;
    }
    setUploadingAvatar(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await teacherApi.post<{ teacher: TeacherPublicInfo }>('/api/teacher/profile/avatar', {
        dataUrl,
        originalFilename: file.name,
      });
      onUpdated(res.teacher);
      toast.success('Profile photo updated.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to upload avatar.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await teacherApi.patch<{ teacher: TeacherPublicInfo }>('/api/teacher/profile', form);
      onUpdated(res.teacher);
      toast.success('Profile saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      const res = await teacherApi.post<{ token: string; teacher: TeacherPublicInfo }>(
        '/api/auth/teacher/change-password',
        { currentPassword, newPassword },
      );
      setTeacherToken(res.token);
      onUpdated(res.teacher);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password updated.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change password.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <form
        onSubmit={saveProfile}
        className="lg:col-span-7 p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
      >
        {(() => {
          const colors = resolveTeacherColors(teacher);
          return (
            <div className="p-4 rounded-[14px] bg-slate-50/70 dark:bg-surface-lowest border border-slate-200 dark:border-outline-variant flex items-center gap-4">
              <div
                style={{
                  ['--tint-light' as string]: colors.bgLight,
                  ['--tint-dark' as string]: colors.bgDark,
                  ['--tint-border-light' as string]: colors.borderLight,
                  ['--tint-border-dark' as string]: colors.borderDark,
                }}
                className="theme-tint-surface w-16 h-20 rounded-[12px] overflow-hidden border shrink-0 flex items-center justify-center font-bold text-slate-700 dark:text-white/90 shadow-xs"
              >
                {teacher.avatarUrl ? (
                  <img src={teacher.avatarUrl} alt={teacher.fullName} className="w-full h-full object-cover object-top" />
                ) : (
                  teacher.fullName.slice(0, 2).toUpperCase()
                )}
              </div>
              <div className="space-y-1.5 min-w-0">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface truncate">{teacher.fullName}</h2>
                <p className="text-xs font-medium text-slate-500 dark:text-outline truncate">{teacher.email} (read-only)</p>
                <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high transition-colors">
                  {uploadingAvatar ? <ActionSpinner size="sm" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>Change Photo</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleAvatar} className="hidden" />
                </label>
              </div>
            </div>
          );
        })()}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">Full Name</label>
            <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className={`${INPUT_CLS} h-9 text-xs`} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Mobile Number</label>
            <input value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} className={`${INPUT_CLS} h-9 text-xs tabular-nums`} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Experience</label>
            <input value={form.experience} onChange={(e) => setForm({ ...form, experience: e.target.value })} className={`${INPUT_CLS} h-9 text-xs`} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Date of Birth</label>
            <CalendarPicker
              value={form.dateOfBirth}
              onChange={(val) => setForm({ ...form, dateOfBirth: val })}
              placeholder="Pick date of birth"
              ariaLabel="Date of birth"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1">Short Bio</label>
            <textarea rows={3} value={form.shortDescription} onChange={(e) => setForm({ ...form, shortDescription: e.target.value })} className={`${INPUT_CLS} py-2 text-xs`} />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {savingProfile ? <ActionSpinner size="sm" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save Profile</span>
          </button>
        </div>
      </form>

      <form
        onSubmit={changePassword}
        className="lg:col-span-5 p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3.5"
      >
        <h3 className="font-display text-sm font-bold inline-flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[var(--brand-text)]" /> Change Password
        </h3>
        <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" className={`${INPUT_CLS} h-9 text-xs`} />
        <input type="password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password (A-Z, a-z, 0-9)" className={`${INPUT_CLS} h-9 text-xs`} />
        <input type="password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Confirm new password" className={`${INPUT_CLS} h-9 text-xs`} />
        <button
          type="submit"
          disabled={savingPassword}
          className="w-full h-9 rounded-[10px] border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          {savingPassword && <ActionSpinner size="sm" />}
          <span>Update Password</span>
        </button>
        <p className="text-[11px] text-slate-500 dark:text-outline">
          Role: <strong className="uppercase">{teacher.role}</strong> · Assigned courses: <strong>{teacher.assignedCourseCount ?? 0}</strong> (managed by Admin)
        </p>
      </form>
    </div>
  );
}
