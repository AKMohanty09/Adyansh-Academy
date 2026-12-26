import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  ImagePlus,
  Link2,
  Lock,
  Pin,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { uploadImageFileToDatabase } from '../../utils/mediaUpload';
import { AppPreloader } from '../AppPreloader';
import { CustomSelect } from '../CustomSelect';
import { DateTimePicker } from '../DateTimePickers';
import { TelegramHtmlPreview, TelegramHtmlToolbar } from './TelegramHtmlToolbar';
import {
  TELEGRAM_DESCRIPTION_MAX,
  TELEGRAM_HTML_MAX_CAPTION,
  getTelegramPlainTextLength,
  htmlToTelegramPlainText,
} from '../../utils/telegramHtml';
import type { AdminHeaderOverride } from './AdminLayout';
import type {
  Course,
  DetectedTelegramGroup,
  ScheduledGroupMessage,
  TelegramBotPermissions,
  TelegramCommunity,
  TelegramInviteLink,
} from '../../shared/types';

interface RosterEntry {
  studentId: string;
  studentName: string;
  telegramId: string;
  telegramUsername: string;
  status: 'active' | 'invited' | 'not_joined' | 'removed';
  joinedAt?: string;
  latestInviteUrl?: string;
  latestInviteExpiresAt?: string;
}

interface EnrichedCommunity extends TelegramCommunity {
  courseName: string;
  enrolledCount: number;
  verifiedMemberCount: number;
  pendingJoinCount: number;
  memberships: Array<{
    id: string;
    studentId: string;
    studentName: string;
    telegramId: string;
    telegramUsername: string;
    isEnrolled: boolean;
    status: string;
  }>;
  roster: RosterEntry[];
  inviteLinks: TelegramInviteLink[];
  scheduledPosts: ScheduledGroupMessage[];
  addBotUrl: string;
}

interface EnrichedDetectedGroup extends DetectedTelegramGroup {
  isAttached: boolean;
}

interface CommunitiesResponse {
  communities: EnrichedCommunity[];
  detectedGroups: EnrichedDetectedGroup[];
  botConfigured: boolean;
  botUsername: string;
  globalAddBotUrl: string;
}

type GroupSubPage = 'hub' | 'controls' | 'messages' | 'members';

const EXPIRY_OPTIONS = [
  { value: 1, label: '1 hour' },
  { value: 6, label: '6 hours' },
  { value: 24, label: '24 hours' },
  { value: 72, label: '3 days' },
  { value: 168, label: '7 days' },
] as const;

function toDefaultLocalDatetime(): string {
  const dt = new Date(Date.now() + 15 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function groupMonogram(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'TG'
  );
}

const PERMISSION_LABELS: Array<{ key: keyof TelegramBotPermissions; label: string }> = [
  { key: 'canChangeInfo', label: 'Edit Title / Photo / Bio' },
  { key: 'canInviteUsers', label: 'Create Invite Links' },
  { key: 'canRestrictMembers', label: 'Guard & Remove Members' },
  { key: 'canDeleteMessages', label: 'Delete Messages' },
  { key: 'canPinMessages', label: 'Pin Announcements' },
  { key: 'canManageChat', label: 'Manage Group' },
];

export interface CommunitiesRouteTarget {
  courseId?: string;
  subPage?: GroupSubPage;
}

export function CommunitiesView({
  refreshSignal = 0,
  onHeaderChange,
  initialRoute,
  onConsumeInitialRoute,
}: {
  refreshSignal?: number;
  onHeaderChange?: (override: AdminHeaderOverride | null) => void;
  initialRoute?: CommunitiesRouteTarget | null;
  onConsumeInitialRoute?: () => void;
}) {
  const [communities, setCommunities] = useState<EnrichedCommunity[]>([]);
  const [detectedGroups, setDetectedGroups] = useState<EnrichedDetectedGroup[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [botConfigured, setBotConfigured] = useState(false);
  const [botUsername, setBotUsername] = useState('');
  const [loading, setLoading] = useState(true);
  const onHeaderChangeRef = useRef(onHeaderChange);
  onHeaderChangeRef.current = onHeaderChange;
  const onConsumeInitialRouteRef = useRef(onConsumeInitialRoute);
  onConsumeInitialRouteRef.current = onConsumeInitialRoute;

  // Setup modal state
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupSaving, setSetupSaving] = useState(false);
  const [setupForm, setSetupForm] = useState({
    courseId: '',
    groupName: '',
    description: '',
    photoUrl: '',
    welcomeMessage: 'Welcome to the official course group! Schedules, notes, and announcements will be posted right here.',
    telegramGroupId: '',
    strictEnrollmentGuard: true,
    chatLocked: false,
    protectContent: false,
    autoRemoveOnExpiry: true,
    sendWelcomeOnConnect: true,
  });

  // Active group control workspace
  const [activeId, setActiveId] = useState<string | null>(null);
  const [subPage, setSubPage] = useState<GroupSubPage>('hub');
  const [editSaving, setEditSaving] = useState(false);
  const [syncingId, setSyncingId] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [bulkInviting, setBulkInviting] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [attachTarget, setAttachTarget] = useState<Record<string, string>>({});
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const [editForm, setEditForm] = useState({
    groupName: '',
    description: '',
    photoUrl: '',
    removePhoto: false,
    welcomeMessage: '',
    telegramGroupId: '',
    inviteUrl: '',
    strictEnrollmentGuard: true,
    chatLocked: false,
    protectContent: false,
    autoRemoveOnExpiry: true,
    isEnabled: true,
  });

  // Composer state inside group workspace
  const [msgMode, setMsgMode] = useState<'now' | 'schedule'>('now');
  const [msgText, setMsgText] = useState('');
  const [msgImage, setMsgImage] = useState('');
  const [msgProtect, setMsgProtect] = useState(false);
  const [msgPin, setMsgPin] = useState(false);
  const [msgScheduleAt, setMsgScheduleAt] = useState(toDefaultLocalDatetime);
  const [msgSending, setMsgSending] = useState(false);
  const [msgPreviewOpen, setMsgPreviewOpen] = useState(false);
  const [welcomePreviewOpen, setWelcomePreviewOpen] = useState(false);
  const msgTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const welcomeTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Invite settings
  const [inviteHours, setInviteHours] = useState<number>(24);
  const [singleUseInvite, setSingleUseInvite] = useState<boolean>(false);
  const [refreshingInviteId, setRefreshingInviteId] = useState('');

  const load = async () => {
    const [comRes, curRes] = await Promise.all([
      adminApi.get<CommunitiesResponse>('/api/admin/communities'),
      adminApi.get<{ courses: Course[] }>('/api/admin/curriculum'),
    ]);
    setCommunities(comRes.communities);
    setDetectedGroups(comRes.detectedGroups || []);
    setBotConfigured(Boolean(comRes.botConfigured));
    setBotUsername(comRes.botUsername || '');
    const activeCourses = curRes.courses.filter((c) => c.status !== 'archived');
    setCourses(activeCourses);
    setSetupForm((prev) => {
      if (prev.courseId) return prev;
      const unlinked = activeCourses.find((c) => !comRes.communities.some((cm) => cm.courseId === c.id));
      return {
        ...prev,
        courseId: unlinked?.id || activeCourses[0]?.id || '',
        groupName: unlinked ? `${unlinked.name} Official Group` : '',
      };
    });
  };

  useEffect(() => {
    load().catch(() => {}).finally(() => setLoading(false));
  }, [refreshSignal]);

  const activeGroup = useMemo(
    () => communities.find((c) => c.id === activeId) || null,
    [communities, activeId],
  );

  useEffect(() => {
    if (!activeGroup) return;
    setEditForm({
      groupName: activeGroup.groupName || '',
      description: activeGroup.description || '',
      photoUrl: activeGroup.photoUrl || '',
      removePhoto: false,
      welcomeMessage: activeGroup.welcomeMessage || '',
      telegramGroupId: activeGroup.telegramGroupId || '',
      inviteUrl: activeGroup.inviteUrl || '',
      strictEnrollmentGuard: activeGroup.strictEnrollmentGuard ?? true,
      chatLocked: Boolean(activeGroup.chatLocked),
      protectContent: Boolean(activeGroup.protectContent),
      autoRemoveOnExpiry: activeGroup.autoRemoveOnExpiry ?? true,
      isEnabled: activeGroup.isEnabled ?? true,
    });
    setMsgProtect(Boolean(activeGroup.protectContent));
  }, [activeGroup?.id]);

  const openSubPage = useCallback((page: GroupSubPage) => {
    setSubPage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleBackToHub = useCallback(() => {
    openSubPage('hub');
  }, [openSubPage]);

  const openGroupHub = (id: string) => {
    setActiveId(id);
    setSubPage('hub');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!initialRoute || loading) return;
    if (communities.length === 0) {
      onConsumeInitialRouteRef.current?.();
      return;
    }
    const target =
      (initialRoute.courseId && communities.find((c) => c.courseId === initialRoute.courseId)) ||
      communities[0];
    if (target) {
      setActiveId(target.id);
      setSubPage(initialRoute.subPage || 'hub');
    }
    onConsumeInitialRouteRef.current?.();
  }, [initialRoute, loading, communities]);

  useEffect(() => {
    const updateHeader = onHeaderChangeRef.current;
    if (!updateHeader) return;
    if (activeGroup) {
      const groupTitle = activeGroup.groupName || 'Manage Group';
      if (subPage === 'hub') {
        updateHeader({
          parent: 'Telegram Groups',
          title: groupTitle,
          onBack: () => setActiveId(null),
        });
      } else {
        const subTitle =
          subPage === 'controls'
            ? 'Profile & Controls'
            : subPage === 'messages'
              ? 'Messages & Schedule'
              : 'Members & Invites';
        updateHeader({
          parent: groupTitle,
          title: subTitle,
          onBack: handleBackToHub,
        });
      }
    } else if (setupOpen) {
      updateHeader({
        parent: 'Telegram Groups',
        title: 'Setup Course Group',
        onBack: () => setSetupOpen(false),
      });
    } else {
      updateHeader({
        title: 'Telegram Groups',
        actions: (
          <>
            <button
              type="button"
              onClick={() => loadRef.current()}
              aria-label="Refresh Telegram groups"
              className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => openSetupModalRef.current()}
              className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Setup Course Group</span>
            </button>
          </>
        ),
      });
    }
  }, [activeGroup?.id, activeGroup?.groupName, subPage, setupOpen, handleBackToHub]);

  useEffect(() => {
    return () => {
      onHeaderChangeRef.current?.(null);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deleteConfirmId) setDeleteConfirmId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deleteConfirmId]);

  const unattachedDetected = detectedGroups.filter((g) => !g.isAttached);

  const openSetupModal = () => {
    const unlinked = courses.find((c) => !communities.some((cm) => cm.courseId === c.id));
    setSetupForm({
      courseId: unlinked?.id || courses[0]?.id || '',
      groupName: unlinked ? `${unlinked.name} Official Group` : '',
      description: unlinked?.description?.slice(0, 255) || '',
      photoUrl: '',
      welcomeMessage:
        'Welcome to the official course group! Live quizzes, schedules, and announcements will be posted right here.',
      telegramGroupId: '',
      strictEnrollmentGuard: true,
      chatLocked: false,
      protectContent: false,
      autoRemoveOnExpiry: true,
      sendWelcomeOnConnect: true,
    });
    setSetupOpen(true);
  };

  const loadRef = useRef(() => {
    load().catch(() => {});
  });
  loadRef.current = () => {
    load().catch(() => {});
  };
  const openSetupModalRef = useRef(openSetupModal);
  openSetupModalRef.current = openSetupModal;

  const handlePhotoUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    target: 'setup' | 'edit' | 'message',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please pick a PNG, JPG, or WebP image file.');
      return;
    }
    try {
      const isMessage = target === 'message';
      const uploaded = await uploadImageFileToDatabase(file, {
        category: isMessage ? 'group_message' : 'group_photo',
        maxWidth: isMessage ? 1024 : 512,
        maxHeight: isMessage ? 1024 : 512,
        quality: 0.85,
        outputMime: isMessage ? undefined : 'image/jpeg',
      });
      if (target === 'setup') setSetupForm((p) => ({ ...p, photoUrl: uploaded.url }));
      else if (target === 'edit') setEditForm((p) => ({ ...p, photoUrl: uploaded.url, removePhoto: false }));
      else setMsgImage(uploaded.url);
      toast.success(isMessage ? 'Image saved & attached.' : 'Group icon uploaded — click "Save & Push to Telegram" to apply on Telegram.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to upload image to database.');
    }
  };

  const submitSetup = async (e: FormEvent) => {
    e.preventDefault();
    if (!setupForm.courseId || !setupForm.groupName.trim()) {
      toast.error('Select a course and enter a group title.');
      return;
    }
    setSetupSaving(true);
    try {
      const res = await adminApi.post<{
        community: EnrichedCommunity;
        applied?: string[];
        warnings?: string[];
        addBotUrl?: string;
      }>('/api/admin/communities', setupForm);
      if (setupForm.telegramGroupId.trim()) {
        toast.success(
          res.applied && res.applied.length > 0
            ? `Group connected & synced (${res.applied.join(', ')}).`
            : 'Group saved and connected.',
        );
      } else {
        toast.success('Group profile prepared. Tap "Open Telegram & Add Bot" to connect automatically.', {
          title: 'Almost ready',
        });
      }
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(res.warnings.join(' · '));
      }
      setSetupOpen(false);
      await load();
      openGroupHub(res.community.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save Telegram group.');
    } finally {
      setSetupSaving(false);
    }
  };

  const saveControls = async (e: FormEvent, sendWelcomeNow = false) => {
    e.preventDefault();
    if (!activeGroup) return;
    setEditSaving(true);
    try {
      const res = await adminApi.patch<{
        community: TelegramCommunity;
        applied: string[];
        warnings: string[];
      }>(`/api/admin/communities/${activeGroup.id}`, {
        ...editForm,
        sendWelcomeNow,
      });
      toast.success(
        res.applied.length > 0
          ? `Applied to Telegram: ${res.applied.join(', ')}.`
          : 'Group settings saved.',
      );
      if (res.warnings.length > 0) {
        toast.warning(res.warnings.join(' · '));
      }
      setEditForm((p) => ({ ...p, removePhoto: false }));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update group controls.');
    } finally {
      setEditSaving(false);
    }
  };

  const syncGroup = async (id: string) => {
    setSyncingId(id);
    try {
      const res = await adminApi.post<{
        community: TelegramCommunity;
        applied?: string[];
        warnings?: string[];
      }>(`/api/admin/communities/${id}/sync`, { pushPhoto: true });
      const appliedNote = res.applied && res.applied.length > 0 ? ` · Synced: ${res.applied.join(', ')}` : '';
      toast.success(
        res.community.botIsAdmin
          ? `Verified! Bot is admin · ${res.community.memberCount ?? 0} total members${appliedNote}.`
          : 'Bot reached group, but needs Admin permissions.',
      );
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(res.warnings.join(' · '));
      }
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncingId('');
    }
  };

  const refreshPrimaryInvite = async (id: string) => {
    setRefreshingInviteId(id);
    try {
      const res = await adminApi.post<{ ok: boolean; inviteUrl: string; community: TelegramCommunity }>(
        `/api/admin/communities/${id}/refresh-invite`,
        {},
      );
      toast.success('Fresh Telegram group join link generated.');
      if (res.inviteUrl) {
        setEditForm((p) => ({ ...p, inviteUrl: res.inviteUrl }));
      }
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not refresh group join link.');
    } finally {
      setRefreshingInviteId('');
    }
  };

  const attachDetected = async (telegramGroupId: string, communityId?: string) => {
    const targetCommId = communityId || attachTarget[telegramGroupId];
    if (!targetCommId) {
      toast.warning('Select which course group to connect first.');
      return;
    }
    try {
      const res = await adminApi.post<{ applied: string[]; warnings: string[] }>(
        `/api/admin/communities/${targetCommId}/attach-detected`,
        { telegramGroupId, sendWelcome: true },
      );
      toast.success(
        res.applied.length > 0
          ? `Group connected & auto-configured (${res.applied.join(', ')})!`
          : 'Group connected.',
      );
      if (res.warnings.length > 0) toast.warning(res.warnings.join(' · '));
      await load();
      openGroupHub(targetCommId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not attach group.');
    }
  };

  const quickToggle = async (
    key: 'chatLocked' | 'strictEnrollmentGuard' | 'protectContent' | 'autoRemoveOnExpiry',
    value: boolean,
  ) => {
    if (!activeGroup) return;
    setEditForm((p) => ({ ...p, [key]: value }));
    try {
      const res = await adminApi.patch<{ applied: string[]; warnings: string[] }>(
        `/api/admin/communities/${activeGroup.id}`,
        { [key]: value },
      );
      toast.success(
        key === 'chatLocked'
          ? value ? 'Group chat locked (announcement-only).' : 'Group chat unlocked for members.'
          : 'Protection setting updated.',
      );
      if (res.warnings.length > 0) toast.warning(res.warnings.join(' · '));
      await load();
    } catch (err) {
      setEditForm((p) => ({ ...p, [key]: !value }));
      toast.error(err instanceof Error ? err.message : 'Could not update setting.');
    }
  };

  const sendOrScheduleMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeGroup) return;
    if (!msgText.trim() && !msgImage.trim()) {
      toast.error('Enter a message or attach an image.');
      return;
    }
    const plainLen = getTelegramPlainTextLength(msgText);
    if (msgImage.trim() && plainLen > TELEGRAM_HTML_MAX_CAPTION) {
      toast.error(`Photo captions support up to ${TELEGRAM_HTML_MAX_CAPTION} characters (currently ${plainLen}).`);
      return;
    }
    setMsgSending(true);
    try {
      if (msgMode === 'now') {
        const res = await adminApi.post<{ ok: boolean; pinned?: boolean }>(
          `/api/admin/communities/${activeGroup.id}/message`,
          {
            messageText: msgText.trim(),
            imageUrl: msgImage.trim() || undefined,
            protectContent: msgProtect,
            pinMessage: msgPin,
          },
        );
        toast.success(res.pinned ? 'Message sent & pinned in the Telegram group.' : 'Message sent to the Telegram group.');
      } else {
        await adminApi.post('/api/admin/scheduled-posts', {
          communityId: activeGroup.id,
          chatId: activeGroup.telegramGroupId,
          chatTitle: activeGroup.groupName,
          messageText: msgText.trim(),
          imageUrl: msgImage.trim() || undefined,
          protectContent: msgProtect,
          pinMessage: msgPin,
          scheduledAt: new Date(msgScheduleAt).toISOString(),
        });
        toast.success('Post scheduled! The bot will deliver it automatically.');
      }
      setMsgText('');
      setMsgImage('');
      setMsgPin(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to deliver/schedule message.');
    } finally {
      setMsgSending(false);
    }
  };

  const triggerScheduledNow = async (postId: string) => {
    try {
      await adminApi.post(`/api/admin/scheduled-posts/${postId}/send-now`, {});
      toast.success('Scheduled message sent to the group.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send now.');
    }
  };

  const deleteScheduledPost = async (postId: string) => {
    try {
      await adminApi.del(`/api/admin/scheduled-posts/${postId}`);
      toast.info('Post removed from log.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete post.');
    }
  };

  const verifyAllMembers = async () => {
    if (!activeGroup) return;
    setVerifying(true);
    try {
      const res = await adminApi.post<{ checked: number; activeCount: number; missingCount: number; errors: number }>(
        `/api/admin/communities/${activeGroup.id}/verify-members`,
        {},
      );
      toast.success(
        `Verified ${res.checked} enrolled student(s): ${res.activeCount} inside group, ${res.missingCount} not joined yet.`,
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Member verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const sendTempInvite = async (studentId: string) => {
    if (!activeGroup) return;
    try {
      const memberLimit = singleUseInvite ? 1 : 0;
      const res = await adminApi.post<{ link: TelegramInviteLink; sentToTelegram: boolean; warning?: string }>(
        `/api/admin/communities/${activeGroup.id}/invite`,
        { studentId, expiresHours: inviteHours, memberLimit },
      );
      toast.success(
        res.sentToTelegram
          ? `Join link (${inviteHours}h${singleUseInvite ? ', single-use' : ', reusable'}) sent via Telegram DM.`
          : `Join link ready: ${res.link.inviteUrl}`,
      );
      if (res.warning) toast.warning(res.warning);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send invite link.');
    }
  };

  const bulkInviteUnjoined = async () => {
    if (!activeGroup) return;
    setBulkInviting(true);
    try {
      const res = await adminApi.post<{ targeted: number; sentCount: number; failedCount: number }>(
        `/api/admin/communities/${activeGroup.id}/invite-all-enrolled`,
        { expiresHours: inviteHours },
      );
      toast.success(`Sent ${res.sentCount} of ${res.targeted} group join link(s).`);
      if (res.failedCount > 0) toast.warning(`${res.failedCount} invite(s) could not be delivered.`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Bulk invite failed.');
    } finally {
      setBulkInviting(false);
    }
  };

  const revokeLink = async (linkId: string) => {
    if (!activeGroup) return;
    try {
      await adminApi.post(`/api/admin/communities/${activeGroup.id}/revoke-link`, { linkId });
      toast.success('Temporary invite link revoked.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not revoke link.');
    }
  };

  const removeMember = async (studentId: string) => {
    if (!activeGroup) return;
    try {
      const res = await adminApi.post<{ ok: boolean; warning?: string }>(
        `/api/admin/communities/${activeGroup.id}/remove-member`,
        { studentId },
      );
      if (res.warning) {
        toast.warning(res.warning);
      } else {
        toast.success('Member removed from the Telegram group.');
      }
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove member.');
    }
  };

  const deleteGroup = async (id: string) => {
    try {
      await adminApi.del(`/api/admin/communities/${id}`);
      toast.success('Telegram group disconnected from this course.');
      setDeleteConfirmId(null);
      setActiveId(null);
      setSubPage('hub');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to disconnect group.');
    }
  };

  const copyText = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      toast.info('Copied to clipboard.');
      window.setTimeout(() => setCopiedKey(''), 1600);
    } catch {
      toast.error('Copy failed — please copy manually.');
    }
  };

  const pendingCoursesForAttach = communities.filter(
    (c) => !c.telegramGroupId?.trim() || c.setupStatus === 'pending_bot_add',
  );

  // Full inline page view: Setup Course Group
  if (setupOpen) {
    return (
      <div className="space-y-5 max-w-3xl mx-auto">
        <form
          onSubmit={submitSetup}
          className="rounded-[20px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-5 sm:p-6 space-y-5"
        >
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
              Setup Course Telegram Group
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-on-surface-variant mt-0.5">
              Configure profile image, title, description &amp; protection rules upfront.
            </p>
          </div>

          <div className="p-3.5 sm:p-4 rounded-[14px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-xs space-y-1">
            <p className="font-semibold text-[var(--brand-text)]">How auto-setup works with Telegram</p>
            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
              Telegram does not permit bots to create brand-new empty groups without a human tap. Save this setup, tap <strong>Add Bot in Telegram</strong> once (creating or picking your group with pre-checked admin permissions), and our bot automatically detects it and applies your title, profile photo, description, protection rules, and pinned welcome message.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Course</label>
              <CustomSelect
                value={setupForm.courseId}
                onChange={(val) => {
                  const c = courses.find((cr) => cr.id === val);
                  setSetupForm((p) => ({
                    ...p,
                    courseId: val,
                    groupName: p.groupName || (c ? `${c.name} Official Group` : ''),
                    description: p.description || (c?.description?.slice(0, 255) || ''),
                  }));
                }}
                options={courses.map((c) => ({ value: c.id, label: c.name }))}
                searchable={courses.length >= 6}
                placeholder="Select course"
                ariaLabel="Select course for Telegram group"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Group Title</label>
              <input
                required
                maxLength={128}
                value={setupForm.groupName}
                onChange={(e) => setSetupForm((p) => ({ ...p, groupName: e.target.value }))}
                placeholder="CDS Mathematics Batch 2027"
                className="w-full h-10 px-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
              />
            </div>
          </div>

          {/* Group Profile Image */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest">
            {setupForm.photoUrl ? (
              <img
                src={setupForm.photoUrl}
                alt="Group preview"
                className="w-16 h-16 rounded-2xl object-cover border border-slate-200 dark:border-outline-variant shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] font-display font-bold text-lg flex items-center justify-center shrink-0">
                {groupMonogram(setupForm.groupName || 'TG')}
              </div>
            )}
            <div className="flex-1 min-w-0 space-y-2">
              <p className="text-xs font-semibold">Group Profile Photo</p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" /> Upload Image
                  <input type="file" accept="image/*" onChange={(e) => handlePhotoUpload(e, 'setup')} className="hidden" />
                </label>
                {setupForm.photoUrl && (
                  <button
                    type="button"
                    onClick={() => setSetupForm((p) => ({ ...p, photoUrl: '' }))}
                    className="h-9 px-3 rounded-[10px] border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold">Group Description</label>
              <span className="text-[11px] tabular-nums text-slate-500">{setupForm.description.length}/255</span>
            </div>
            <textarea
              rows={3}
              maxLength={255}
              value={setupForm.description}
              onChange={(e) => setSetupForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Official discussion, schedules, and announcements group for enrolled students."
              className="w-full p-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">Pinned Welcome Message (optional)</label>
            <textarea
              rows={3}
              maxLength={1500}
              value={setupForm.welcomeMessage}
              onChange={(e) => setSetupForm((p) => ({ ...p, welcomeMessage: e.target.value }))}
              className="w-full p-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">
              Existing Telegram Group ID <span className="font-normal text-slate-500">(optional — leave blank to auto-connect after adding the bot)</span>
            </label>
            <input
              value={setupForm.telegramGroupId}
              onChange={(e) => setSetupForm((p) => ({ ...p, telegramGroupId: e.target.value }))}
              placeholder="-1002145987199"
              className="w-full h-10 px-3 text-xs tabular-nums rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              { key: 'strictEnrollmentGuard' as const, label: 'Strict Enrollment Guard', desc: 'Auto-remove unenrolled joiners' },
              { key: 'autoRemoveOnExpiry' as const, label: 'Auto-Remove on Expiry', desc: 'Kick students when validity ends' },
              { key: 'chatLocked' as const, label: 'Announcement-Only Mode', desc: 'Lock member chatting; bot posts freely' },
              { key: 'protectContent' as const, label: 'Protect Content', desc: 'Block forwarding & saving bot posts' },
            ].map((opt) => (
              <label
                key={opt.key}
                className="flex items-start gap-2.5 p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high/40"
              >
                <input
                  type="checkbox"
                  checked={setupForm[opt.key]}
                  onChange={(e) => setSetupForm((p) => ({ ...p, [opt.key]: e.target.checked }))}
                  className="mt-0.5 accent-[var(--brand-primary)] w-4 h-4 shrink-0"
                />
                <div>
                  <p className="text-xs font-semibold">{opt.label}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</p>
                </div>
              </label>
            ))}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-outline-variant">
            <button
              type="button"
              onClick={() => setSetupOpen(false)}
              className="h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-semibold w-full sm:w-auto"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={setupSaving}
              className="h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold w-full sm:w-auto"
            >
              {setupSaving ? 'Saving...' : setupForm.telegramGroupId.trim() ? 'Connect & Apply Now' : 'Save & Get Add-Bot Link'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // Full inline page view: Manage Group Hub & Dedicated Sub-Pages
  if (activeGroup) {
    const isConnected = activeGroup.setupStatus === 'connected';
    const statusLabel = isConnected
      ? 'Connected'
      : activeGroup.setupStatus === 'error'
        ? 'Action needed'
        : 'Awaiting bot add';
    const statusClasses = isConnected
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
      : activeGroup.setupStatus === 'error'
        ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
        : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300';
    const pendingPostsCount = activeGroup.scheduledPosts.filter((p) => p.status === 'pending').length;

    const hubCards: Array<{
      id: Exclude<GroupSubPage, 'hub'>;
      title: string;
      description: string;
      meta: string;
      icon: typeof ShieldCheck;
    }> = [
      {
        id: 'controls',
        title: 'Profile & Controls',
        description: 'Group photo, title, bio, protection switches & welcome message',
        meta: `${activeGroup.chatLocked ? 'Chat Locked' : 'Open Chat'} · ${
          activeGroup.strictEnrollmentGuard !== false ? 'Guard On' : 'Guard Off'
        }`,
        icon: ShieldCheck,
      },
      {
        id: 'messages',
        title: 'Messages & Schedule',
        description: 'Broadcast text or image posts now or schedule future group posts',
        meta: `${pendingPostsCount} scheduled · ${activeGroup.scheduledPosts.length} total posts`,
        icon: Send,
      },
      {
        id: 'members',
        title: 'Members & Invites',
        description: 'Verify enrolled students, copy group join link & send reusable invites',
        meta: `${activeGroup.verifiedMemberCount}/${activeGroup.enrolledCount} joined${
          activeGroup.pendingJoinCount > 0 ? ` · ${activeGroup.pendingJoinCount} pending` : ''
        }`,
        icon: Users,
      },
    ];

    return (
      <div className="space-y-5">
        {subPage === 'hub' && (
          <>
            {/* Group Identity Summary Card */}
            <section className="rounded-[20px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-4 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  {activeGroup.photoUrl ? (
                    <img
                      src={activeGroup.photoUrl}
                      alt={activeGroup.groupName}
                      className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-cover border border-slate-200 dark:border-outline-variant shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] font-display font-bold text-lg sm:text-xl flex items-center justify-center shrink-0">
                      {groupMonogram(activeGroup.groupName)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-medium text-slate-500 dark:text-outline truncate">
                        {activeGroup.courseName}
                      </p>
                      <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full shrink-0 ${statusClasses}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface truncate mt-0.5">
                      {activeGroup.groupName}
                    </h2>
                    <p className="text-[11px] tabular-nums text-slate-500 dark:text-outline truncate mt-0.5">
                      {activeGroup.telegramGroupId || 'Waiting for bot addition'}
                      {typeof activeGroup.memberCount === 'number' ? ` · ${activeGroup.memberCount} TG members` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                  {activeGroup.addBotUrl && !isConnected ? (
                    <a
                      href={activeGroup.addBotUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Add Bot in Telegram
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => syncGroup(activeGroup.id)}
                      disabled={syncingId === activeGroup.id}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingId === activeGroup.id ? 'animate-spin' : ''}`} />
                      {syncingId === activeGroup.id ? 'Syncing...' : 'Sync Status'}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-outline-variant/60 text-center">
                <div className="p-2.5 rounded-[12px] bg-slate-50 dark:bg-surface-lowest">
                  <p className="font-display text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-on-surface">
                    {activeGroup.verifiedMemberCount}/{activeGroup.enrolledCount}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5">Enrolled Joined</p>
                </div>
                <div className="p-2.5 rounded-[12px] bg-slate-50 dark:bg-surface-lowest">
                  <p className="font-display text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-on-surface">
                    {activeGroup.memberCount ?? '—'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5">TG Members</p>
                </div>
                <div className="p-2.5 rounded-[12px] bg-slate-50 dark:bg-surface-lowest">
                  <p className="font-display text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-on-surface">
                    {pendingPostsCount}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5">Scheduled</p>
                </div>
              </div>

              {/* Primary Group Join Link Bar */}
              {activeGroup.telegramGroupId && (
                <div className="pt-3 border-t border-slate-100 dark:border-outline-variant/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-outline">
                      Primary Group Join Link
                    </p>
                    <p className="text-xs font-medium text-slate-800 dark:text-on-surface truncate mt-0.5 tabular-nums">
                      {activeGroup.inviteUrl || 'Not generated yet — click Refresh Link'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {activeGroup.inviteUrl && (
                      <>
                        <button
                          type="button"
                          onClick={() => copyText('primary-hub', activeGroup.inviteUrl!)}
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-slate-300 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-semibold cursor-pointer"
                        >
                          {copiedKey === 'primary-hub' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          Copy
                        </button>
                        <a
                          href={activeGroup.inviteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-[var(--brand-border)] text-[var(--brand-text)] hover:bg-[var(--brand-soft)] text-xs font-semibold"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Open
                        </a>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={refreshingInviteId === activeGroup.id}
                      onClick={() => refreshPrimaryInvite(activeGroup.id)}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingInviteId === activeGroup.id ? 'animate-spin' : ''}`} />
                      {refreshingInviteId === activeGroup.id ? 'Refreshing...' : 'Refresh Link'}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {!isConnected && (
              <div className="p-4 sm:p-5 rounded-[16px] bg-[var(--brand-soft)] border border-[var(--brand-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                <div className="space-y-1 text-xs">
                  <p className="font-semibold text-[var(--brand-text)]">
                    Step 1: Add {botUsername ? `@${botUsername}` : 'your bot'} to your Telegram group as Admin
                  </p>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    Tap the button to pick or create a group with pre-checked admin permissions. Once added, this group connects and applies your title, photo, description &amp; protections automatically.
                  </p>
                </div>
                {activeGroup.addBotUrl && (
                  <a
                    href={activeGroup.addBotUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap shrink-0 w-full sm:w-auto"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open Telegram &amp; Add Bot
                  </a>
                )}
              </div>
            )}

            {/* 4 Dedicated Page Entry Cards */}
            <section aria-label="Group management sections" className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {hubCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => openSubPage(card.id)}
                    className="group text-left p-4 sm:p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-[var(--brand-border)] hover:bg-slate-50/80 dark:hover:bg-surface-high/60 transition-colors cursor-pointer flex items-start gap-3.5"
                  >
                    <div className="w-11 h-11 rounded-[14px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-on-surface truncate">
                          {card.title}
                        </h3>
                        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[var(--brand-text)] group-hover:translate-x-0.5 transition-all shrink-0" />
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {card.description}
                      </p>
                      <p className="text-[11px] font-semibold text-[var(--brand-text)] pt-1">
                        {card.meta}
                      </p>
                    </div>
                  </button>
                );
              })}
            </section>
          </>
        )}

        {/* PAGE 1: Profile & Controls */}
        {subPage === 'controls' && (
          <div className="space-y-5">
            {!isConnected && (
              <div className="p-4 sm:p-5 rounded-[16px] bg-[var(--brand-soft)] border border-[var(--brand-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                <div className="space-y-1 text-xs">
                  <p className="font-semibold text-[var(--brand-text)]">
                    Step 1: Add {botUsername ? `@${botUsername}` : 'your bot'} to your Telegram group as Admin
                  </p>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    Tap the button to pick or create a group with pre-checked admin permissions. Once added, this page connects and applies your title, photo, description &amp; protections automatically.
                  </p>
                </div>
                {activeGroup.addBotUrl && (
                  <a
                    href={activeGroup.addBotUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap shrink-0 w-full sm:w-auto"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open Telegram &amp; Add Bot
                  </a>
                )}
              </div>
            )}

            {/* Quick Protection Switches */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { key: 'strictEnrollmentGuard' as const, title: 'Enrollment Guard', desc: 'Auto-remove unenrolled' },
                { key: 'chatLocked' as const, title: 'Lock Group Chat', desc: 'Admin/bot posts only' },
                { key: 'protectContent' as const, title: 'Protect Content', desc: 'No forward / save' },
                { key: 'autoRemoveOnExpiry' as const, title: 'Expiry Removal', desc: 'Auto-kick expired' },
              ].map((sw) => {
                const on = Boolean(editForm[sw.key]);
                return (
                  <button
                    key={sw.key}
                    type="button"
                    onClick={() => quickToggle(sw.key, !on)}
                    className={`text-left p-3.5 sm:p-4 rounded-[16px] border transition-colors cursor-pointer ${
                      on
                        ? 'border-[var(--brand-border)] bg-[var(--brand-soft)]'
                        : 'border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:bg-slate-50 dark:hover:bg-surface-high/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900 dark:text-on-surface">{sw.title}</p>
                      <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${on ? 'text-[var(--brand-text)]' : 'text-slate-400'}`}>
                        {on ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-outline mt-1 leading-snug">{sw.desc}</p>
                  </button>
                );
              })}
            </div>

            {/* Edit Group Profile Form */}
            <form
              onSubmit={(e) => saveControls(e, false)}
              className="p-4 sm:p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm sm:text-base font-bold">Group Profile &amp; Branding</h3>
                {activeGroup.telegramGroupId && (
                  <button
                    type="button"
                    onClick={() => syncGroup(activeGroup.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingId === activeGroup.id ? 'animate-spin' : ''}`} />
                    Verify Bot Status
                  </button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 rounded-[14px] bg-slate-50 dark:bg-surface-lowest border border-slate-200/80 dark:border-outline-variant/80">
                {editForm.photoUrl && !editForm.removePhoto ? (
                  <img
                    src={editForm.photoUrl}
                    alt="Group photo"
                    className="w-16 h-16 rounded-2xl object-cover border border-slate-200 dark:border-outline-variant shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] font-display font-bold text-lg flex items-center justify-center shrink-0">
                    {groupMonogram(editForm.groupName || 'TG')}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5" /> Change Photo
                    <input type="file" accept="image/*" onChange={(e) => handlePhotoUpload(e, 'edit')} className="hidden" />
                  </label>
                  {editForm.photoUrl && !editForm.removePhoto && (
                    <button
                      type="button"
                      onClick={() => setEditForm((p) => ({ ...p, photoUrl: '', removePhoto: true }))}
                      className="h-9 px-3 rounded-[10px] border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium cursor-pointer"
                    >
                      Remove Photo
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Group Title</label>
                  <input
                    required
                    maxLength={128}
                    value={editForm.groupName}
                    onChange={(e) => setEditForm((p) => ({ ...p, groupName: e.target.value }))}
                    className="w-full h-10 px-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Telegram Group ID</label>
                  <input
                    value={editForm.telegramGroupId}
                    onChange={(e) => setEditForm((p) => ({ ...p, telegramGroupId: e.target.value }))}
                    placeholder="-1002145987199"
                    className="w-full h-10 px-3 text-xs tabular-nums rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold">Group Description</label>
                  <span
                    className={`text-[11px] tabular-nums ${
                      htmlToTelegramPlainText(editForm.description).length > TELEGRAM_DESCRIPTION_MAX
                        ? 'text-red-600 dark:text-red-400 font-semibold'
                        : 'text-slate-500'
                    }`}
                  >
                    {htmlToTelegramPlainText(editForm.description).length}/{TELEGRAM_DESCRIPTION_MAX} plain chars
                  </span>
                </div>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={editForm.description}
                  onChange={(e) => setEditForm((p) => ({ ...p, description: e.target.value }))}
                  placeholder="Official Telegram group description (plain text only — Telegram does not render HTML in bios)."
                  className="w-full p-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-outline">
                  Telegram group bios support plain text only (max 255 characters). Any pasted HTML tags are automatically converted to clean text on save.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold">Pinned Welcome Message</label>
                  <span className="text-[11px] tabular-nums text-slate-500">
                    {getTelegramPlainTextLength(editForm.welcomeMessage)}/3500
                  </span>
                </div>
                <TelegramHtmlToolbar
                  value={editForm.welcomeMessage}
                  onChange={(next) => setEditForm((p) => ({ ...p, welcomeMessage: next }))}
                  textareaRef={welcomeTextareaRef}
                  previewOpen={welcomePreviewOpen}
                  onTogglePreview={() => setWelcomePreviewOpen((o) => !o)}
                  compact
                />
                <textarea
                  ref={welcomeTextareaRef}
                  rows={3}
                  maxLength={3500}
                  value={editForm.welcomeMessage}
                  onChange={(e) => setEditForm((p) => ({ ...p, welcomeMessage: e.target.value }))}
                  placeholder="Supports Telegram HTML formatting (<b>bold</b>, <i>italic</i>, <a href='...'>links</a>, quotes, code)."
                  className="w-full p-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                />
                {welcomePreviewOpen && (
                  <TelegramHtmlPreview
                    html={editForm.welcomeMessage}
                    emptyText="Write a welcome message to see how it will appear in Telegram."
                  />
                )}
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-outline-variant/60">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmId(activeGroup.id)}
                  className="inline-flex items-center justify-center sm:justify-start gap-1.5 h-9 text-xs font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Disconnect Group
                </button>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  {activeGroup.telegramGroupId && editForm.welcomeMessage.trim() && (
                    <button
                      type="button"
                      disabled={editSaving}
                      onClick={(e) => saveControls(e as unknown as FormEvent, true)}
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-semibold hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                    >
                      <Pin className="w-3.5 h-3.5" /> Save &amp; Pin Welcome
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={editSaving}
                    className="h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                  >
                    {editSaving ? 'Syncing...' : 'Save & Push to Telegram'}
                  </button>
                </div>
              </div>
            </form>

            {/* Bot Permissions Checklist */}
            {activeGroup.botPermissions && (
              <div className="p-4 sm:p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
                <p className="text-xs font-semibold mb-3">Live Bot Admin Permissions</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {PERMISSION_LABELS.map((perm) => {
                    const ok = Boolean(activeGroup.botPermissions?.[perm.key]);
                    return (
                      <div key={perm.key} className="flex items-center gap-2 text-xs">
                        {ok ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                        )}
                        <span className={ok ? 'text-slate-800 dark:text-on-surface' : 'text-slate-400'}>{perm.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* PAGE 2: Messages & Schedule */}
        {subPage === 'messages' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form
              onSubmit={sendOrScheduleMessage}
              className="lg:col-span-7 p-4 sm:p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm sm:text-base font-bold">Post via Bot</h3>
                <div className="inline-flex rounded-[10px] border border-slate-200 dark:border-outline-variant p-0.5 bg-slate-50 dark:bg-surface-lowest">
                  <button
                    type="button"
                    onClick={() => setMsgMode('now')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer ${
                      msgMode === 'now'
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                        : 'text-slate-500 dark:text-outline'
                    }`}
                  >
                    Send Now
                  </button>
                  <button
                    type="button"
                    onClick={() => setMsgMode('schedule')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer ${
                      msgMode === 'schedule'
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                        : 'text-slate-500 dark:text-outline'
                    }`}
                  >
                    Schedule
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <TelegramHtmlToolbar
                  value={msgText}
                  onChange={setMsgText}
                  textareaRef={msgTextareaRef}
                  previewOpen={msgPreviewOpen}
                  onTogglePreview={() => setMsgPreviewOpen((o) => !o)}
                />
                <textarea
                  ref={msgTextareaRef}
                  rows={5}
                  value={msgText}
                  onChange={(e) => setMsgText(e.target.value)}
                  placeholder="Write a message or photo caption (supports Telegram HTML: <b>, <i>, <u>, <s>, <code>, <pre>, <blockquote>, <tg-spoiler>, <a>)..."
                  className="w-full p-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                />
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500 dark:text-outline">
                    {msgImage ? 'Photo caption limit: 1024 plain chars' : 'HTML tags auto-sanitized & balanced before sending'}
                  </span>
                  <span
                    className={`tabular-nums font-medium ${
                      msgImage && getTelegramPlainTextLength(msgText) > TELEGRAM_HTML_MAX_CAPTION
                        ? 'text-red-600 dark:text-red-400 font-semibold'
                        : 'text-slate-500 dark:text-outline'
                    }`}
                  >
                    {getTelegramPlainTextLength(msgText)}/{msgImage ? TELEGRAM_HTML_MAX_CAPTION : 3500}
                  </span>
                </div>
                {msgPreviewOpen && (
                  <TelegramHtmlPreview
                    html={msgText}
                    emptyText="Write a message to preview how Telegram will render your HTML."
                  />
                )}
              </div>

              {msgImage && (
                <div className="relative inline-block">
                  <img
                    src={msgImage}
                    alt="Attachment preview"
                    className="max-h-48 rounded-[12px] border border-slate-200 dark:border-outline-variant object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setMsgImage('')}
                    aria-label="Remove attached image"
                    className="absolute top-2 right-2 w-7 h-7 rounded-full bg-slate-950/75 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-surface-high">
                  <ImagePlus className="w-3.5 h-3.5" /> {msgImage ? 'Change Image' : 'Attach Image'}
                  <input type="file" accept="image/*" onChange={(e) => handlePhotoUpload(e, 'message')} className="hidden" />
                </label>
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={msgProtect}
                    onChange={(e) => setMsgProtect(e.target.checked)}
                    className="accent-[var(--brand-primary)] w-4 h-4"
                  />
                  Protect content
                </label>
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={msgPin}
                    onChange={(e) => setMsgPin(e.target.checked)}
                    className="accent-[var(--brand-primary)] w-4 h-4"
                  />
                  Pin in group
                </label>
              </div>

              {msgMode === 'schedule' && (
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Delivery Date &amp; Time</label>
                  <DateTimePicker
                    required
                    value={msgScheduleAt}
                    onChange={setMsgScheduleAt}
                    placeholder="Select delivery date & time"
                    ariaLabel="Message delivery date and time"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={msgSending || !activeGroup.telegramGroupId}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
              >
                {msgMode === 'now' ? <Send className="w-4 h-4" /> : <CalendarClock className="w-4 h-4" />}
                {msgSending ? 'Processing...' : msgMode === 'now' ? 'Send to Group Now' : 'Schedule Message'}
              </button>
            </form>

            <div className="lg:col-span-5 space-y-3">
              <h3 className="font-display text-sm font-bold">Group Post Queue &amp; History</h3>
              {activeGroup.scheduledPosts.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container">
                  No messages sent or scheduled for this group yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {activeGroup.scheduledPosts.map((post) => (
                    <div key={post.id} className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-semibold uppercase ${
                            post.status === 'sent'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : post.status === 'failed'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {post.status}
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          {new Date(post.sentAt || post.scheduledAt).toLocaleString('en-IN', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </span>
                      </div>
                      {post.imageUrl && (
                        <img src={post.imageUrl} alt="" className="w-full h-32 object-cover rounded-[10px] border border-slate-200 dark:border-outline-variant" />
                      )}
                      {post.messageText && (
                        <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-4 whitespace-pre-wrap">{post.messageText}</p>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-outline-variant/50">
                        <span className="text-[11px] text-slate-400">
                          {post.protectContent ? 'Protected' : 'Standard'}
                          {post.pinMessage ? ' · Pin' : ''}
                        </span>
                        <div className="flex items-center gap-3">
                          {post.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => triggerScheduledNow(post.id)}
                              className="text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                            >
                              Send Now
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteScheduledPost(post.id)}
                            className="text-xs text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* PAGE 3: Members & Invites */}
        {subPage === 'members' && (
          <div className="space-y-5">
            {/* Primary Stable Group Join Link */}
            {activeGroup.telegramGroupId && (
              <div className="p-4 rounded-[16px] border border-[var(--brand-border)] bg-[var(--brand-soft)]/50 dark:bg-surface-container flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900 dark:text-on-surface">
                    Primary Reusable Group Join Link
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-on-surface-variant truncate mt-0.5 tabular-nums">
                    {activeGroup.inviteUrl || 'No active link yet. Click Refresh Link to generate a fresh Telegram invite.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activeGroup.inviteUrl && (
                    <>
                      <button
                        type="button"
                        onClick={() => copyText('primary-members', activeGroup.inviteUrl!)}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-xs font-semibold hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
                      >
                        {copiedKey === 'primary-members' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        Copy Link
                      </button>
                      <a
                        href={activeGroup.inviteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-[var(--brand-border)] bg-white dark:bg-surface-lowest text-[var(--brand-text)] text-xs font-semibold hover:bg-[var(--brand-soft)]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Open
                      </a>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={refreshingInviteId === activeGroup.id}
                    onClick={() => refreshPrimaryInvite(activeGroup.id)}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshingInviteId === activeGroup.id ? 'animate-spin' : ''}`} />
                    {refreshingInviteId === activeGroup.id ? 'Refreshing...' : 'Refresh Link'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold whitespace-nowrap">Link Expiry:</span>
                  <CustomSelect
                    size="sm"
                    value={String(inviteHours)}
                    onChange={(val) => setInviteHours(Number(val))}
                    options={EXPIRY_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
                    ariaLabel="Invite link expiry"
                    className="w-36"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-on-surface-variant cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={singleUseInvite}
                    onChange={(e) => setSingleUseInvite(e.target.checked)}
                    className="rounded border-slate-300 dark:border-outline-variant accent-[var(--brand-primary)]"
                  />
                  Single-use link
                </label>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <button
                  type="button"
                  disabled={verifying || !activeGroup.telegramGroupId}
                  onClick={verifyAllMembers}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-xs font-semibold hover:bg-slate-50 dark:hover:bg-surface-high disabled:opacity-50 cursor-pointer"
                >
                  <UserCheck className="w-3.5 h-3.5" /> {verifying ? 'Verifying...' : 'Verify All via Telegram'}
                </button>
                <button
                  type="button"
                  disabled={bulkInviting || !activeGroup.telegramGroupId || activeGroup.pendingJoinCount === 0}
                  onClick={bulkInviteUnjoined}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" /> {bulkInviting ? 'Sending...' : `Invite Unjoined (${activeGroup.pendingJoinCount})`}
                </button>
              </div>
            </div>

            {/* Enrolled Students Verification Roster */}
            <div className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 dark:bg-surface-lowest border-b border-slate-200 dark:border-outline-variant flex items-center justify-between text-xs font-semibold">
                <span>Enrolled Student Roster</span>
                <span className="tabular-nums text-slate-500">{activeGroup.verifiedMemberCount}/{activeGroup.enrolledCount} joined</span>
              </div>
              {activeGroup.roster.length === 0 ? (
                <p className="p-5 text-xs text-slate-500 text-center">No active enrollments in this course yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-outline-variant/50">
                  {activeGroup.roster.map((row) => (
                    <div key={row.studentId} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-900 dark:text-on-surface truncate">
                          {row.studentName}
                          {row.telegramUsername && (
                            <span className="font-normal text-xs text-slate-500 ml-1.5">@{row.telegramUsername.replace(/^@/, '')}</span>
                          )}
                        </p>
                        <p className="text-[11px] tabular-nums text-slate-500 mt-0.5">TG ID: {row.telegramId}</p>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                            row.status === 'active'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : row.status === 'invited'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : row.status === 'removed'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-surface-high dark:text-slate-300'
                          }`}
                        >
                          {row.status === 'active'
                            ? 'Verified in group'
                            : row.status === 'invited'
                              ? 'Link sent'
                              : row.status === 'removed'
                                ? 'Removed'
                                : 'Not joined'}
                        </span>
                        {row.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => removeMember(row.studentId)}
                            className="inline-flex items-center gap-1 h-8 px-3 rounded-[9px] border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 font-medium hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          >
                            <UserMinus className="w-3.5 h-3.5" /> Remove
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!activeGroup.telegramGroupId}
                            onClick={() => sendTempInvite(row.studentId)}
                            className="inline-flex items-center gap-1 h-8 px-3 rounded-[9px] border border-[var(--brand-border)] text-[var(--brand-text)] font-semibold hover:bg-[var(--brand-soft)] disabled:opacity-50 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" /> Send Join Link
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Active Invite Links */}
            {activeGroup.inviteLinks.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500">
                  Recent Issued Join Links
                </h4>
                <div className="divide-y divide-slate-100 dark:divide-outline-variant/60 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
                  {activeGroup.inviteLinks.slice(0, 10).map((link) => (
                    <div key={link.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                      <div className="min-w-0">
                        <p className={`font-medium truncate ${link.isRevoked ? 'line-through text-slate-400' : ''}`}>
                          {link.inviteUrl}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {link.memberLimit ? `Limit ${link.memberLimit}` : 'Reusable'} · Expires {new Date(link.expiresAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                        </p>
                      </div>
                      {!link.isRevoked && (
                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={() => copyText(link.id, link.inviteUrl)}
                            className="inline-flex items-center gap-1 text-xs font-medium hover:text-[var(--brand-text)] cursor-pointer"
                          >
                            {copiedKey === link.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                            Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => revokeLink(link.id)}
                            className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                          >
                            Revoke
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Disconnect Confirmation */}
        {deleteConfirmId && (
          <div className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-5 space-y-4 shadow-2xl">
              <h4 className="font-display text-base font-bold">Disconnect Telegram Group?</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                This removes the link and saved settings from the dashboard. It will not delete the actual group inside Telegram.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmId(null)}
                  className="h-9 px-3.5 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => deleteGroup(deleteConfirmId)}
                  className="h-9 px-3.5 rounded-[10px] bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Disconnect
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!botConfigured && (
        <div className="p-4 rounded-[14px] border border-amber-300/70 dark:border-amber-700/60 bg-amber-50/80 dark:bg-amber-950/30 flex items-start gap-3 text-xs text-amber-950 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Telegram Bot token not configured yet</p>
            <p className="mt-0.5 text-amber-900/80 dark:text-amber-200/80">
              You can prepare course group titles, descriptions, photos, and protections now. Add <code>TELEGRAM_BOT_TOKEN</code> in your server secrets to enable live Telegram sync.
            </p>
          </div>
        </div>
      )}

      {/* Auto-Detected Telegram Groups Banner */}
      {unattachedDetected.length > 0 && (
        <section className="p-4 rounded-[16px] border border-[var(--brand-border)] bg-[var(--brand-soft)] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
              <h3 className="font-display text-sm font-semibold">
                Bot added to {unattachedDetected.length} Telegram group{unattachedDetected.length > 1 ? 's' : ''} — ready to connect
              </h3>
            </div>
          </div>
          <div className="space-y-2">
            {unattachedDetected.map((det) => (
              <div
                key={det.telegramGroupId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-[12px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{det.title}</p>
                  <p className="text-[11px] tabular-nums text-slate-500">
                    {det.telegramGroupId} · {det.chatType} · {det.botIsAdmin ? 'Bot is Admin' : 'Promote Bot to Admin'}
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto shrink-0">
                  <CustomSelect
                    size="sm"
                    value={attachTarget[det.telegramGroupId] || pendingCoursesForAttach[0]?.id || communities[0]?.id || ''}
                    onChange={(val) => setAttachTarget((p) => ({ ...p, [det.telegramGroupId]: val }))}
                    options={communities.map((c) => ({
                      value: c.id,
                      label: c.courseName,
                      sublabel: c.groupName,
                    }))}
                    ariaLabel="Select course group to connect"
                    className="w-full sm:w-60"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      attachDetected(
                        det.telegramGroupId,
                        attachTarget[det.telegramGroupId] || pendingCoursesForAttach[0]?.id || communities[0]?.id,
                      )
                    }
                    className="h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Connect &amp; Apply
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Group Cards Grid */}
      {loading && communities.length === 0 ? (
        <AppPreloader variant="admin_groups" fullScreen={false} message="Loading Telegram groups..." />
      ) : communities.length === 0 ? (
        <div className="p-10 rounded-[20px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center mx-auto">
            <Users className="w-6 h-6" />
          </div>
          <h3 className="font-display text-lg font-bold">No course Telegram groups configured yet</h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto">
            Set up your group title, profile image, description, and enrollment protection rules — then add the bot once in Telegram and our system configures everything automatically.
          </p>
          <button
            type="button"
            onClick={openSetupModal}
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> Setup First Course Group
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {communities.map((com) => {
            const status = com.setupStatus || (com.telegramGroupId ? (com.botIsAdmin ? 'connected' : 'error') : 'pending_bot_add');
            const isConnected = status === 'connected';
            return (
              <article
                key={com.id}
                className="p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex flex-col gap-4 transition-colors"
              >
                <div className="flex items-start gap-3.5">
                  {com.photoUrl ? (
                    <img
                      src={com.photoUrl}
                      alt={com.groupName}
                      className="w-14 h-14 rounded-2xl object-cover border border-slate-200 dark:border-outline-variant shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] font-display font-bold text-lg flex items-center justify-center shrink-0">
                      {groupMonogram(com.groupName)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-medium text-slate-500 truncate">{com.courseName}</p>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                          isConnected
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : status === 'error'
                              ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {isConnected ? 'Connected' : status === 'error' ? 'Action needed' : 'Awaiting bot add'}
                      </span>
                    </div>
                    <h3 className="font-display text-base font-bold mt-0.5 truncate">{com.groupName}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">
                      {com.description || 'No group description set yet.'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-outline-variant/60 text-center">
                  <div>
                    <p className="font-display text-sm font-bold tabular-nums">{com.verifiedMemberCount}/{com.enrolledCount}</p>
                    <p className="text-[11px] text-slate-500">Enrolled Joined</p>
                  </div>
                  <div>
                    <p className="font-display text-sm font-bold tabular-nums">{com.memberCount ?? '—'}</p>
                    <p className="text-[11px] text-slate-500">TG Members</p>
                  </div>
                  <div>
                    <p className="font-display text-sm font-bold tabular-nums">
                      {com.scheduledPosts.filter((p) => p.status === 'pending').length}
                    </p>
                    <p className="text-[11px] text-slate-500">Scheduled</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck className={`w-3.5 h-3.5 ${com.strictEnrollmentGuard !== false ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`} />
                    {com.strictEnrollmentGuard !== false ? 'Enrollment Guard On' : 'Guard Off'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    {com.chatLocked ? (
                      <><Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /> Chat Locked</>
                    ) : (
                      <><Unlock className="w-3.5 h-3.5 text-slate-400" /> Open Chat</>
                    )}
                  </span>
                  {com.protectContent && (
                    <span className="inline-flex items-center gap-1 text-[var(--brand-text)]">
                      <Check className="w-3.5 h-3.5" /> No Forwarding
                    </span>
                  )}
                </div>

                {com.lastError && (
                  <p className="text-[11px] text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 rounded-lg px-2.5 py-1.5">
                    {com.lastError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1 mt-auto">
                  <button
                    type="button"
                    onClick={() => openGroupHub(com.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                  >
                    Manage Group
                  </button>
                  {!isConnected && com.addBotUrl && (
                    <a
                      href={com.addBotUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[11px] border border-[var(--brand-border)] text-[var(--brand-text)] hover:bg-[var(--brand-soft)] text-xs font-semibold whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Add Bot in Telegram
                    </a>
                  )}
                  {isConnected && (
                    <button
                      type="button"
                      onClick={() => syncGroup(com.id)}
                      disabled={syncingId === com.id}
                      aria-label="Sync group from Telegram"
                      className="h-9 px-3 rounded-[11px] border border-slate-300 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingId === com.id ? 'animate-spin' : ''}`} /> Sync
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

    </div>
  );
}
