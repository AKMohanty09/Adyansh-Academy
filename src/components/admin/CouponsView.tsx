import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Filter,
  Plus,
  Search,
  Tag,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { ActionSpinner } from '../ActionLoaderViewport';
import { CustomSelect } from '../CustomSelect';
import { CalendarPicker } from '../DateTimePickers';
import type { AdminHeaderOverride } from './AdminLayout';
import type { Coupon, CouponDiscountType, CouponScope } from '../../shared/types';

interface AdminCouponRow extends Coupon {
  effectiveUsedCount: number;
  applicableCourseNames: string[];
}

interface CourseOption {
  id: string;
  name: string;
  priceInr: number;
  isFree: boolean;
  status: string;
}

interface CouponFormState {
  code: string;
  description: string;
  discountType: CouponDiscountType;
  discountValue: string;
  maxDiscountInr: string;
  minOrderAmountInr: string;
  scope: CouponScope;
  applicableCourseIds: string[];
  usageLimitTotal: string;
  usageLimitPerStudent: string;
  startsAt: string;
  expiresAt: string;
  isActive: boolean;
}

const EMPTY_FORM: CouponFormState = {
  code: '',
  description: '',
  discountType: 'percentage',
  discountValue: '10',
  maxDiscountInr: '',
  minOrderAmountInr: '0',
  scope: 'all_courses',
  applicableCourseIds: [],
  usageLimitTotal: '0',
  usageLimitPerStudent: '1',
  startsAt: '',
  expiresAt: '',
  isActive: true,
};

const PAGE_SIZE = 10;

const THEME_INPUT_CLS =
  'w-full px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]';

function toDateInputValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function formatCouponStatus(c: AdminCouponRow): { label: string; className: string } {
  if (!c.isActive) {
    return {
      label: 'Inactive',
      className: 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-surface-high border-slate-200 dark:border-outline-variant',
    };
  }
  const now = Date.now();
  if (c.expiresAt && new Date(c.expiresAt).getTime() < now) {
    return {
      label: 'Expired',
      className: 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900',
    };
  }
  if (c.startsAt && new Date(c.startsAt).getTime() > now) {
    return {
      label: 'Scheduled',
      className: 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900',
    };
  }
  if (c.usageLimitTotal > 0 && c.effectiveUsedCount >= c.usageLimitTotal) {
    return {
      label: 'Limit Reached',
      className: 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900',
    };
  }
  return {
    label: 'Active',
    className: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900',
  };
}

export function CouponsView({
  refreshSignal = 0,
  onHeaderChange,
}: {
  refreshSignal?: number;
  onHeaderChange?: (override: AdminHeaderOverride | null) => void;
}) {
  const [coupons, setCoupons] = useState<AdminCouponRow[]>([]);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [loading, setLoading] = useState(true);

  // Dedicated Page Form State
  const [viewMode, setViewMode] = useState<'list' | 'form'>('list');
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [editingCoupon, setEditingCoupon] = useState<AdminCouponRow | null>(null);
  const [form, setForm] = useState<CouponFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Filters & Pagination State
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'expired'>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'all_courses' | 'specific_courses'>('all');
  const [currentPage, setCurrentPage] = useState(1);

  const onHeaderChangeRef = useRef(onHeaderChange);
  onHeaderChangeRef.current = onHeaderChange;

  const loadCoupons = async () => {
    const res = await adminApi.get<{ coupons: AdminCouponRow[]; courses: CourseOption[] }>(
      '/api/admin/coupons',
    );
    setCoupons(res.coupons || []);
    setCourses(res.courses || []);
  };

  useEffect(() => {
    loadCoupons()
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Unable to load coupons.'))
      .finally(() => setLoading(false));
  }, [refreshSignal]);

  const openCreate = useCallback(() => {
    setEditingCoupon(null);
    setForm(EMPTY_FORM);
    setFormMode('create');
    setViewMode('form');
  }, []);

  const openEdit = useCallback((c: AdminCouponRow) => {
    setEditingCoupon(c);
    setForm({
      code: c.code,
      description: c.description || '',
      discountType: c.discountType,
      discountValue: String(c.discountValue),
      maxDiscountInr: c.maxDiscountInr ? String(c.maxDiscountInr) : '',
      minOrderAmountInr: String(c.minOrderAmountInr || 0),
      scope: c.scope,
      applicableCourseIds: c.applicableCourseIds || [],
      usageLimitTotal: String(c.usageLimitTotal || 0),
      usageLimitPerStudent: String(c.usageLimitPerStudent || 0),
      startsAt: toDateInputValue(c.startsAt),
      expiresAt: toDateInputValue(c.expiresAt),
      isActive: c.isActive,
    });
    setFormMode('edit');
    setViewMode('form');
  }, []);

  const handleBackToList = useCallback(() => {
    setViewMode('list');
    setEditingCoupon(null);
  }, []);

  // Sync Header Override
  useEffect(() => {
    const updateHeader = onHeaderChangeRef.current;
    if (!updateHeader) return;
    if (viewMode === 'form') {
      updateHeader({
        title: formMode === 'create' ? 'Coupons & Discounts / Create Coupon' : `Coupons & Discounts / Edit: ${editingCoupon?.code || ''}`,
        parent: 'Coupons & Discounts',
        onBack: handleBackToList,
        actions: (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleBackToList}
              className="h-9 px-3.5 rounded-[11px] border border-slate-200 dark:border-outline-variant text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="coupon-form"
              disabled={saving}
              className="h-9 px-4 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>{saving ? 'Saving...' : formMode === 'create' ? 'Create Coupon' : 'Save Changes'}</span>
            </button>
          </div>
        ),
      });
    } else {
      updateHeader({
        title: 'Coupons & Discounts',
        actions: (
          <button
            type="button"
            onClick={openCreate}
            className="h-9 px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Create Coupon</span>
          </button>
        ),
      });
    }
    return () => {
      onHeaderChangeRef.current?.(null);
    };
  }, [viewMode, formMode, editingCoupon, saving, openCreate, handleBackToList]);

  const toggleCourseSelection = (courseId: string) => {
    setForm((prev) => {
      const exists = prev.applicableCourseIds.includes(courseId);
      return {
        ...prev,
        applicableCourseIds: exists
          ? prev.applicableCourseIds.filter((id) => id !== courseId)
          : [...prev.applicableCourseIds, courseId],
      };
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const discountValue = Number(form.discountValue);
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      toast.error('Enter a valid discount value greater than 0.');
      return;
    }
    if (form.discountType === 'percentage' && discountValue > 100) {
      toast.error('Percentage discount cannot exceed 100%.');
      return;
    }
    if (form.scope === 'specific_courses' && form.applicableCourseIds.length === 0) {
      toast.error('Select at least one course for this coupon.');
      return;
    }

    const payload = {
      code: form.code.trim().toUpperCase(),
      description: form.description.trim(),
      discountType: form.discountType,
      discountValue,
      maxDiscountInr:
        form.discountType === 'percentage' && Number(form.maxDiscountInr) > 0
          ? Number(form.maxDiscountInr)
          : null,
      minOrderAmountInr: Math.max(0, Number(form.minOrderAmountInr) || 0),
      scope: form.scope,
      applicableCourseIds: form.scope === 'specific_courses' ? form.applicableCourseIds : [],
      usageLimitTotal: Math.max(0, Math.floor(Number(form.usageLimitTotal) || 0)),
      usageLimitPerStudent: Math.max(0, Math.floor(Number(form.usageLimitPerStudent) || 0)),
      startsAt: form.startsAt ? new Date(`${form.startsAt}T00:00:00.000Z`).toISOString() : null,
      expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59.999Z`).toISOString() : null,
      isActive: form.isActive,
    };

    setSaving(true);
    try {
      if (editingCoupon) {
        await adminApi.patch(`/api/admin/coupons/${editingCoupon.id}`, payload);
        toast.success(`Coupon ${payload.code} updated.`);
      } else {
        await adminApi.post('/api/admin/coupons', payload);
        toast.success(`Coupon ${payload.code} created.`);
      }
      setViewMode('list');
      await loadCoupons();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save coupon.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (c: AdminCouponRow) => {
    try {
      await adminApi.patch(`/api/admin/coupons/${c.id}`, { isActive: !c.isActive });
      toast.success(`Coupon ${c.code} ${!c.isActive ? 'activated' : 'paused'}.`);
      await loadCoupons();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update coupon status.');
    }
  };

  const deleteCoupon = async (c: AdminCouponRow) => {
    try {
      await adminApi.del(`/api/admin/coupons/${c.id}`);
      toast.success(`Coupon ${c.code} deleted.`);
      await loadCoupons();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete coupon.');
    }
  };

  // Filter and Paginate Coupons (10 per page)
  const filteredCoupons = useMemo(() => {
    return coupons.filter((c) => {
      const matchesSearch =
        c.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (c.description && c.description.toLowerCase().includes(searchQuery.toLowerCase()));
      if (!matchesSearch) return false;

      const st = formatCouponStatus(c);
      if (statusFilter === 'active' && st.label !== 'Active') return false;
      if (statusFilter === 'inactive' && st.label !== 'Inactive') return false;
      if (statusFilter === 'expired' && st.label !== 'Expired') return false;

      if (scopeFilter !== 'all' && c.scope !== scopeFilter) return false;

      return true;
    });
  }, [coupons, searchQuery, statusFilter, scopeFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredCoupons.length / PAGE_SIZE));
  const paginatedCoupons = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredCoupons.slice(start, start + PAGE_SIZE);
  }, [filteredCoupons, currentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, scopeFilter]);

  const paidCourses = courses.filter((c) => !c.isFree);
  const activeCount = coupons.filter((c) => formatCouponStatus(c).label === 'Active').length;
  const totalRedemptions = coupons.reduce((sum, c) => sum + (c.effectiveUsedCount || 0), 0);

  if (viewMode === 'form') {
    return (
      <form id="coupon-form" onSubmit={handleSubmit} className="max-w-4xl mx-auto space-y-5 animate-surface-enter pb-10">
        <section className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center shrink-0">
              <Tag className="w-4 h-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                {formMode === 'create' ? 'Create Promotional / Scholarship Coupon' : `Edit Coupon · ${editingCoupon?.code}`}
              </h2>
              <p className="text-xs text-slate-500 dark:text-outline">
                Configure percentage or fixed discount, eligible courses, validity dates, and usage caps.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Coupon Code *
              </label>
              <input
                required
                minLength={2}
                maxLength={32}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                placeholder="e.g. OFFICER50"
                className={`${THEME_INPUT_CLS} h-10 font-mono uppercase font-bold tracking-wider`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Discount Type *
              </label>
              <CustomSelect
                value={form.discountType}
                onChange={(val) => setForm({ ...form, discountType: val as CouponDiscountType })}
                ariaLabel="Discount Type"
                options={[
                  { value: 'percentage', label: 'Percentage (%)', sublabel: 'e.g. 20% off total course price' },
                  { value: 'fixed', label: 'Fixed Amount (₹)', sublabel: 'e.g. Flat ₹500 off' },
                ]}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                {form.discountType === 'percentage' ? 'Discount Percent (%) *' : 'Discount Amount (₹) *'}
              </label>
              <input
                type="number"
                required
                min={0.01}
                max={form.discountType === 'percentage' ? 100 : 100000}
                step="0.01"
                value={form.discountValue}
                onChange={(e) => setForm({ ...form, discountValue: e.target.value })}
                className={`${THEME_INPUT_CLS} h-10 font-mono tabular-nums`}
              />
            </div>

            {form.discountType === 'percentage' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Max Discount Cap (₹, optional)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={form.maxDiscountInr}
                  onChange={(e) => setForm({ ...form, maxDiscountInr: e.target.value })}
                  placeholder="e.g. 1000 (No cap if blank)"
                  className={`${THEME_INPUT_CLS} h-10 font-mono tabular-nums`}
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Min Order Amount (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  max={500000}
                  value={form.minOrderAmountInr}
                  onChange={(e) => setForm({ ...form, minOrderAmountInr: e.target.value })}
                  className={`${THEME_INPUT_CLS} h-10 font-mono tabular-nums`}
                />
              </div>
            )}

            {form.discountType === 'percentage' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Min Order Amount (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  max={500000}
                  value={form.minOrderAmountInr}
                  onChange={(e) => setForm({ ...form, minOrderAmountInr: e.target.value })}
                  className={`${THEME_INPUT_CLS} h-10 font-mono tabular-nums`}
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Total Usage Limit (0 = unlimited)
              </label>
              <input
                type="number"
                min={0}
                max={1000000}
                value={form.usageLimitTotal}
                onChange={(e) => setForm({ ...form, usageLimitTotal: e.target.value })}
                className={`${THEME_INPUT_CLS} h-10 font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Per-Student Usage Limit (0 = unlimited)
              </label>
              <input
                type="number"
                min={0}
                max={1000}
                value={form.usageLimitPerStudent}
                onChange={(e) => setForm({ ...form, usageLimitPerStudent: e.target.value })}
                className={`${THEME_INPUT_CLS} h-10 font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Start Date (optional)
              </label>
              <CalendarPicker
                value={form.startsAt}
                onChange={(val) => setForm({ ...form, startsAt: val })}
                placeholder="No start restriction"
                ariaLabel="Coupon start date"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Expiry Date (optional)
              </label>
              <CalendarPicker
                value={form.expiresAt}
                onChange={(val) => setForm({ ...form, expiresAt: val })}
                minDate={form.startsAt || undefined}
                placeholder="No expiry date"
                ariaLabel="Coupon expiry date"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Description / Remarks (optional)
              </label>
              <input
                maxLength={240}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="e.g. Special launch scholarship discount for enrolled aspirants"
                className={`${THEME_INPUT_CLS} h-10`}
              />
            </div>
          </div>

          {/* Applicability Scope */}
          <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-outline-variant">
            <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
              Course Applicability Scope
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(
                [
                  { id: 'all_courses', label: 'Entire Catalog (All Courses)' },
                  { id: 'specific_courses', label: 'Specific Courses Only' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setForm({ ...form, scope: opt.id })}
                  className={`h-10 px-4 rounded-[11px] border text-xs font-semibold transition-colors text-left flex items-center justify-between cursor-pointer ${
                    form.scope === opt.id
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                      : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high'
                  }`}
                >
                  <span>{opt.label}</span>
                  {form.scope === opt.id && <Check className="w-4 h-4 shrink-0" />}
                </button>
              ))}
            </div>

            {form.scope === 'specific_courses' && (
              <div className="max-h-52 overflow-y-auto rounded-[12px] border border-slate-200 dark:border-outline-variant p-2.5 space-y-1.5 bg-slate-50/70 dark:bg-surface-low/60">
                {paidCourses.length === 0 ? (
                  <p className="text-xs text-slate-500 p-3 text-center">No paid courses available yet.</p>
                ) : (
                  paidCourses.map((course) => {
                    const checked = form.applicableCourseIds.includes(course.id);
                    return (
                      <button
                        key={course.id}
                        type="button"
                        onClick={() => toggleCourseSelection(course.id)}
                        className={`w-full px-3 py-2.5 rounded-[10px] text-left text-xs flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          checked
                            ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                            : 'hover:bg-slate-100 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface-variant'
                        }`}
                      >
                        <span className="truncate">{course.name}</span>
                        <span className="shrink-0 inline-flex items-center gap-2 font-mono text-xs tabular-nums">
                          ₹{course.priceInr.toLocaleString('en-IN')}
                          {checked && <Check className="w-4 h-4" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-outline-variant">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
              />
              Enable coupon immediately for student checkout
            </label>
          </div>
        </section>

        {/* Dedicated Page Bottom Action Bar */}
        <div className="p-4 sm:px-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={handleBackToList}
            className="h-10 px-4 rounded-[11px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 min-w-[136px] h-10 px-5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-80 disabled:cursor-wait text-[var(--brand-on-primary)] text-xs font-semibold transition-all cursor-pointer"
          >
            {saving && <ActionSpinner size="sm" />}
            <span>
              {saving
                ? formMode === 'create'
                  ? 'Creating...'
                  : 'Saving...'
                : formMode === 'create'
                  ? 'Create Coupon'
                  : 'Save Changes'}
            </span>
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-5 animate-surface-enter">
      {/* Overview Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Total Coupons</p>
          <p className="font-display text-2xl font-bold text-slate-900 dark:text-on-surface mt-1 tabular-nums">
            {coupons.length}
          </p>
        </div>
        <div className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Active Coupons</p>
          <p className="font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {activeCount}
          </p>
        </div>
        <div className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Total Redemptions</p>
          <p className="font-display text-2xl font-bold text-[var(--brand-text)] mt-1 tabular-nums">
            {totalRedemptions}
          </p>
        </div>
      </div>

      {/* 3 Elements in One Horizontal Row */}
      <div className="p-3.5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search coupon code or description..."
            className="w-full h-10 pl-9 pr-3 rounded-[11px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-xs text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
          />
        </div>

        <div className="w-full sm:w-48 shrink-0">
          <CustomSelect
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as typeof statusFilter)}
            ariaLabel="Filter by status"
            options={[
              { value: 'all', label: 'All Statuses' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
              { value: 'expired', label: 'Expired' },
            ]}
          />
        </div>

        <div className="w-full sm:w-52 shrink-0">
          <CustomSelect
            value={scopeFilter}
            onChange={(val) => setScopeFilter(val as typeof scopeFilter)}
            ariaLabel="Filter by scope"
            options={[
              { value: 'all', label: 'All Scopes' },
              { value: 'all_courses', label: 'Entire Catalog' },
              { value: 'specific_courses', label: 'Specific Courses' },
            ]}
          />
        </div>
      </div>

      {loading ? (
        <AppPreloader variant="admin_coupons" fullScreen={false} message="Loading coupons..." />
      ) : filteredCoupons.length === 0 ? (
        <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
          <div className="w-11 h-11 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] mx-auto flex items-center justify-center">
            <Tag className="w-5 h-5" />
          </div>
          <p className="text-sm font-semibold text-slate-900 dark:text-on-surface">
            {coupons.length === 0 ? 'No coupons created yet' : 'No matching coupons found'}
          </p>
          <p className="text-xs text-slate-500 dark:text-outline max-w-sm mx-auto">
            {coupons.length === 0
              ? 'Create your first promotional or scholarship coupon code for Razorpay checkout.'
              : 'Try adjusting your search query or filter settings.'}
          </p>
          {coupons.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Create First Coupon
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Coupon Cards Grid (Responsive Grid) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedCoupons.map((c) => {
              const st = formatCouponStatus(c);
              return (
                <div
                  key={c.id}
                  className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 flex flex-col justify-between gap-4 hover:border-[var(--brand-border)] transition-colors duration-[120ms]"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-base font-bold text-slate-900 dark:text-on-surface tracking-wider">
                            {c.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(c.code);
                              toast.success(`Copied coupon ${c.code}`);
                            }}
                            title="Copy code"
                            className="text-slate-400 hover:text-slate-600 dark:hover:text-on-surface cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {c.description && (
                          <p className="text-xs text-slate-500 dark:text-outline line-clamp-2 mt-1">
                            {c.description}
                          </p>
                        )}
                      </div>
                      <span className={`px-2.5 py-1 rounded-[8px] border text-[11px] font-semibold whitespace-nowrap shrink-0 ${st.className}`}>
                        {st.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 p-3 rounded-[12px] bg-slate-50 dark:bg-surface-low border border-slate-100 dark:border-outline-variant/60 font-mono text-xs">
                      <div>
                        <p className="text-[10px] text-slate-500 dark:text-outline font-sans">Discount</p>
                        <p className="font-bold text-slate-900 dark:text-on-surface mt-0.5">
                          {c.discountType === 'percentage' ? `${c.discountValue}% OFF` : `₹${c.discountValue} OFF`}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-500 dark:text-outline font-sans">Usage</p>
                        <p className="font-bold text-slate-900 dark:text-on-surface mt-0.5 tabular-nums">
                          {c.effectiveUsedCount} / {c.usageLimitTotal > 0 ? c.usageLimitTotal : '∞'}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1 text-[11px] text-slate-600 dark:text-on-surface-variant font-mono">
                      <p className="truncate">
                        Scope:{' '}
                        <strong className="text-slate-900 dark:text-on-surface font-sans">
                          {c.scope === 'all_courses' ? 'Entire Catalog (All Courses)' : `${c.applicableCourseNames.length} Course(s)`}
                        </strong>
                      </p>
                      {c.scope === 'specific_courses' && c.applicableCourseNames.length > 0 && (
                        <p className="text-[10px] text-slate-500 dark:text-outline truncate">
                          {c.applicableCourseNames.join(', ')}
                        </p>
                      )}
                      <p>
                        Expires:{' '}
                        <span className="text-slate-900 dark:text-on-surface">
                          {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : 'No expiry'}
                        </span>
                      </p>
                    </div>
                  </div>

                  {/* Card Actions Footer */}
                  <div className="pt-3 border-t border-slate-100 dark:border-outline-variant flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleActive(c)}
                      className={`h-8 px-2.5 rounded-[9px] border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        c.isActive
                          ? 'border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/20'
                          : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant'
                      }`}
                    >
                      {c.isActive ? <ToggleRight className="w-4 h-4 shrink-0" /> : <ToggleLeft className="w-4 h-4 shrink-0" />}
                      <span>{c.isActive ? 'Active' : 'Paused'}</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        aria-label={`Edit ${c.code}`}
                        title="Edit coupon"
                        className="h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:text-[var(--brand-text)] hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteCoupon(c)}
                        aria-label={`Delete ${c.code}`}
                        title="Delete coupon"
                        className="h-8 w-8 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination Controls (Strict 10 per page) */}
          {filteredCoupons.length > PAGE_SIZE && (
            <div className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-4">
              <p className="text-xs text-slate-500 dark:text-outline font-mono tabular-nums">
                Showing {(currentPage - 1) * PAGE_SIZE + 1} to {Math.min(currentPage * PAGE_SIZE, filteredCoupons.length)} of {filteredCoupons.length} coupons
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant disabled:opacity-40 text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>
                <span className="px-3 text-xs font-mono font-bold text-slate-900 dark:text-on-surface tabular-nums">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant disabled:opacity-40 text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
