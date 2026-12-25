import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Edit3,
  Plus,
  Tag,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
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

export function CouponsView({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [coupons, setCoupons] = useState<AdminCouponRow[]>([]);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<AdminCouponRow | null>(null);
  const [form, setForm] = useState<CouponFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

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

  const openCreate = () => {
    setEditingCoupon(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (c: AdminCouponRow) => {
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
    setModalOpen(true);
  };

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
      setModalOpen(false);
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

  const paidCourses = courses.filter((c) => !c.isFree);
  const activeCount = coupons.filter((c) => formatCouponStatus(c).label === 'Active').length;
  const totalRedemptions = coupons.reduce((sum, c) => sum + (c.effectiveUsedCount || 0), 0);

  return (
    <div className="space-y-6 animate-surface-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-on-surface">
            Coupon Management
          </h2>
          <p className="text-sm text-slate-500 dark:text-outline mt-0.5">
            Create discount codes for all courses or selected courses with expiry and usage limits.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
        >
          <Plus className="w-4 h-4" />
          Create Coupon
        </button>
      </div>

      {/* Overview Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Total Coupons</p>
          <p className="font-display text-2xl font-bold text-slate-900 dark:text-on-surface mt-1 tabular-nums">
            {coupons.length}
          </p>
        </div>
        <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Active Coupons</p>
          <p className="font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {activeCount}
          </p>
        </div>
        <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Total Redemptions</p>
          <p className="font-display text-2xl font-bold text-[var(--brand-text)] mt-1 tabular-nums">
            {totalRedemptions}
          </p>
        </div>
      </div>

      {loading ? (
        <AppPreloader variant="admin_list" fullScreen={false} message="Loading coupons..." />
      ) : coupons.length === 0 ? (
        <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
          <div className="w-11 h-11 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] mx-auto flex items-center justify-center">
            <Tag className="w-5 h-5" />
          </div>
          <p className="text-sm font-semibold text-slate-900 dark:text-on-surface">
            No coupons created yet
          </p>
          <p className="text-xs text-slate-500 dark:text-outline max-w-sm mx-auto">
            Create your first promotional or scholarship coupon code for Razorpay checkout.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> Create First Coupon
          </button>
        </div>
      ) : (
        <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-surface-low text-slate-500 dark:text-outline border-b border-slate-200 dark:border-outline-variant">
                <tr>
                  <th className="text-left font-semibold px-4 py-3">Code</th>
                  <th className="text-left font-semibold px-3 py-3">Discount</th>
                  <th className="text-left font-semibold px-3 py-3">Scope</th>
                  <th className="text-left font-semibold px-3 py-3">Usage</th>
                  <th className="text-left font-semibold px-3 py-3">Validity</th>
                  <th className="text-left font-semibold px-3 py-3">Status</th>
                  <th className="text-right font-semibold px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                {coupons.map((c) => {
                  const st = formatCouponStatus(c);
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-surface-low/60">
                      <td className="px-4 py-3">
                        <p className="font-mono font-bold text-slate-900 dark:text-on-surface tracking-wide">
                          {c.code}
                        </p>
                        {c.description && (
                          <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5 max-w-[220px] truncate">
                            {c.description}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-mono font-semibold text-slate-900 dark:text-on-surface">
                          {c.discountType === 'percentage'
                            ? `${c.discountValue}% OFF`
                            : `₹${c.discountValue} OFF`}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-outline">
                          {c.minOrderAmountInr > 0 ? `Min ₹${c.minOrderAmountInr}` : 'No min order'}
                          {c.maxDiscountInr ? ` · Cap ₹${c.maxDiscountInr}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-slate-700 dark:text-on-surface-variant">
                        {c.scope === 'all_courses' ? (
                          <span className="font-medium">All Courses</span>
                        ) : (
                          <span className="font-medium" title={c.applicableCourseNames.join(', ')}>
                            {c.applicableCourseNames.length}{' '}
                            {c.applicableCourseNames.length === 1 ? 'Course' : 'Courses'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono tabular-nums">
                        <p className="font-semibold text-slate-900 dark:text-on-surface">
                          {c.effectiveUsedCount} / {c.usageLimitTotal > 0 ? c.usageLimitTotal : '∞'}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-outline">
                          {c.usageLimitPerStudent > 0
                            ? `${c.usageLimitPerStudent} / student`
                            : 'Unlimited / student'}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-[11px] font-mono text-slate-600 dark:text-on-surface-variant">
                        {c.expiresAt
                          ? `Until ${new Date(c.expiresAt).toLocaleDateString('en-IN')}`
                          : 'No expiry'}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-block px-2 py-0.5 rounded-[6px] border text-[11px] font-semibold whitespace-nowrap ${st.className}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleActive(c)}
                            aria-label={c.isActive ? `Pause ${c.code}` : `Activate ${c.code}`}
                            className="h-7 px-2 rounded-[8px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-slate-600 dark:text-on-surface-variant inline-flex items-center gap-1"
                          >
                            {c.isActive ? (
                              <ToggleRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <ToggleLeft className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            aria-label={`Edit ${c.code}`}
                            className="h-7 w-7 rounded-[8px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-slate-600 dark:text-on-surface-variant inline-flex items-center justify-center"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCoupon(c)}
                            aria-label={`Delete ${c.code}`}
                            className="h-7 w-7 rounded-[8px] border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 inline-flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Coupon Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
          <form
            onSubmit={handleSubmit}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 sm:p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface">
                  {editingCoupon ? `Edit Coupon · ${editingCoupon.code}` : 'Create New Coupon'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                  Configure discount value, course eligibility, expiry, and usage limits.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close coupon dialog"
                className="w-8 h-8 rounded-[8px] border border-slate-200 dark:border-outline-variant inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-on-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">Coupon Code *</label>
                <input
                  required
                  minLength={2}
                  maxLength={32}
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                  placeholder="WELCOME20"
                  className="w-full h-9 px-3 font-mono uppercase text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Discount Type *</label>
                <select
                  value={form.discountType}
                  onChange={(e) => setForm({ ...form, discountType: e.target.value as CouponDiscountType })}
                  className="w-full h-9 px-3 text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed Amount (₹)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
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
                  className="w-full h-9 px-3 font-mono text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                />
              </div>

              {form.discountType === 'percentage' ? (
                <div>
                  <label className="block text-xs font-medium mb-1">Max Discount Cap (₹, optional)</label>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={form.maxDiscountInr}
                    onChange={(e) => setForm({ ...form, maxDiscountInr: e.target.value })}
                    placeholder="No cap"
                    className="w-full h-9 px-3 font-mono text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium mb-1">Min Order Amount (₹)</label>
                  <input
                    type="number"
                    min={0}
                    max={500000}
                    value={form.minOrderAmountInr}
                    onChange={(e) => setForm({ ...form, minOrderAmountInr: e.target.value })}
                    className="w-full h-9 px-3 font-mono text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                  />
                </div>
              )}

              {form.discountType === 'percentage' && (
                <div>
                  <label className="block text-xs font-medium mb-1">Min Order Amount (₹)</label>
                  <input
                    type="number"
                    min={0}
                    max={500000}
                    value={form.minOrderAmountInr}
                    onChange={(e) => setForm({ ...form, minOrderAmountInr: e.target.value })}
                    className="w-full h-9 px-3 font-mono text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium mb-1">Total Usage Limit (0 = unlimited)</label>
                <input
                  type="number"
                  min={0}
                  max={1000000}
                  value={form.usageLimitTotal}
                  onChange={(e) => setForm({ ...form, usageLimitTotal: e.target.value })}
                  className="w-full h-9 px-3 font-mono text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Per-Student Limit (0 = unlimited)</label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={form.usageLimitPerStudent}
                  onChange={(e) => setForm({ ...form, usageLimitPerStudent: e.target.value })}
                  className="w-full h-9 px-3 font-mono text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Start Date (optional)</label>
                <input
                  type="date"
                  value={form.startsAt}
                  onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
                  className="w-full h-9 px-3 font-mono text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Expiry Date (optional)</label>
                <input
                  type="date"
                  value={form.expiresAt}
                  onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
                  className="w-full h-9 px-3 font-mono text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Description (optional)</label>
                <input
                  maxLength={240}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="e.g., Festive launch offer for CDS & NDA courses"
                  className="w-full h-9 px-3 text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low"
                />
              </div>
            </div>

            {/* Applicability Scope */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-outline-variant">
              <label className="block text-xs font-semibold">Applicable Courses</label>
              <div className="grid grid-cols-2 gap-2">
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
                    className={`h-9 px-3 rounded-[10px] border text-xs font-semibold transition-colors ${
                      form.scope === opt.id
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                        : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {form.scope === 'specific_courses' && (
                <div className="max-h-40 overflow-y-auto rounded-[10px] border border-slate-200 dark:border-outline-variant p-2 space-y-1 bg-slate-50/70 dark:bg-surface-low/60">
                  {paidCourses.length === 0 ? (
                    <p className="text-xs text-slate-500 p-2">No paid courses found yet.</p>
                  ) : (
                    paidCourses.map((course) => {
                      const checked = form.applicableCourseIds.includes(course.id);
                      return (
                        <button
                          key={course.id}
                          type="button"
                          onClick={() => toggleCourseSelection(course.id)}
                          className={`w-full px-2.5 py-2 rounded-[8px] text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                            checked
                              ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                              : 'hover:bg-slate-100 dark:hover:bg-surface-high'
                          }`}
                        >
                          <span className="truncate">{course.name}</span>
                          <span className="shrink-0 inline-flex items-center gap-2 font-mono text-[11px]">
                            ₹{course.priceInr}
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-outline-variant">
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  className="rounded border-slate-300"
                />
                Coupon active immediately
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-50 text-[var(--brand-on-primary)] text-xs font-semibold"
                >
                  {saving ? 'Saving...' : editingCoupon ? 'Save Changes' : 'Create Coupon'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
