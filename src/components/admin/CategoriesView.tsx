import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FolderTree,
  ImagePlus,
  Palette,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import {
  analyzeImageDominantPalette,
  pickDistinctCategoryPalette,
  SOFT_CATEGORY_PALETTES,
} from '../../utils/iconColorAnalyzer';
import { uploadImageFileToDatabase } from '../../utils/mediaUpload';
import { AppPreloader } from '../AppPreloader';
import { ActionSpinner } from '../ActionLoaderViewport';
import { CustomSelect } from '../CustomSelect';
import type { AdminHeaderOverride } from './AdminLayout';
import type { Category, Subcategory } from '../../shared/types';

interface CategoriesResponse {
  categories: Category[];
  subcategories: Subcategory[];
  courseCountsByCategory: Record<string, number>;
  courseCountsBySubcategory: Record<string, number>;
}

interface CategoriesViewProps {
  refreshSignal?: number;
  onHeaderChange?: (override: AdminHeaderOverride | null) => void;
}

const INPUT_CLS =
  'w-full px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]';

export function CategoriesView({ refreshSignal = 0, onHeaderChange }: CategoriesViewProps) {
  const [data, setData] = useState<CategoriesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const onHeaderChangeRef = useRef(onHeaderChange);
  onHeaderChangeRef.current = onHeaderChange;

  // Main category modal
  const [catModalMode, setCatModalMode] = useState<'create' | 'edit' | null>(null);
  const [catSaving, setCatSaving] = useState(false);
  const [analyzingColor, setAnalyzingColor] = useState(false);
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [catForm, setCatForm] = useState({
    id: '',
    name: '',
    iconUrl: '',
    bgColor: '#E0F2FE',
    bgColorDark: '#CBE7F8',
    isActive: true,
    isPopular: false,
  });
  const [togglingPopularId, setTogglingPopularId] = useState('');

  // Subcategory modal
  const [subModalMode, setSubModalMode] = useState<'create' | 'edit' | null>(null);
  const [subSaving, setSubSaving] = useState(false);
  const [subForm, setSubForm] = useState({
    id: '',
    categoryId: '',
    name: '',
    isActive: true,
  });

  // Safe Delete Reassignment dialog
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'category' | 'subcategory';
    id: string;
    name: string;
    parentCategoryId?: string;
    courseCount: number;
  } | null>(null);
  const [reassignTo, setReassignTo] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = async () => {
    try {
      const res = await adminApi.get<CategoriesResponse>('/api/admin/categories');
      setData(res);
      setExpandedIds((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        const next: Record<string, boolean> = {};
        for (const c of res.categories) next[c.id] = true;
        return next;
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load categories.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshSignal]);

  const openCreateCategory = () => {
    const palette = pickDistinctCategoryPalette(data?.categories.length ?? 0);
    setCatForm({
      id: '',
      name: '',
      iconUrl: '',
      bgColor: palette.bgLight,
      bgColorDark: palette.bgDark,
      isActive: true,
      isPopular: false,
    });
    setCatModalMode('create');
  };

  const openEditCategory = (cat: Category) => {
    setCatForm({
      id: cat.id,
      name: cat.name,
      iconUrl: cat.iconUrl || '',
      bgColor: cat.bgColor || '#E0F2FE',
      bgColorDark: cat.bgColorDark || '#CBE7F8',
      isActive: cat.isActive,
      isPopular: Boolean(cat.isPopular),
    });
    setCatModalMode('edit');
  };

  const toggleCategoryPopular = async (cat: Category) => {
    const nextPopular = !cat.isPopular;
    setTogglingPopularId(cat.id);
    try {
      await adminApi.patch(`/api/admin/categories/${cat.id}`, { isPopular: nextPopular });
      setData((prev) =>
        prev
          ? {
              ...prev,
              categories: prev.categories.map((c) =>
                c.id === cat.id ? { ...c, isPopular: nextPopular } : c,
              ),
            }
          : prev,
      );
      toast.success(
        nextPopular
          ? `"${cat.name}" will now appear under Popular Exams.`
          : `"${cat.name}" moved to All Exams.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update Popular Exams toggle.');
    } finally {
      setTogglingPopularId('');
    }
  };

  const actionsRef = useRef({ openCreateCategory });
  actionsRef.current = { openCreateCategory };

  useEffect(() => {
    const updateHeader = onHeaderChangeRef.current;
    if (!updateHeader) return;
    updateHeader({
      title: 'Category Management',
      actions: (
        <button
          type="button"
          onClick={() => actionsRef.current.openCreateCategory()}
          className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" />
          <span>Add Category</span>
        </button>
      ),
    });
  }, []);

  useEffect(() => {
    return () => {
      onHeaderChangeRef.current?.(null);
    };
  }, []);

  const handleIconFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const isAllowed =
      file.type === 'image/png' ||
      file.type === 'image/webp' ||
      file.type === 'image/svg+xml' ||
      /\.(png|webp|svg)$/i.test(file.name);
    if (!isAllowed) {
      toast.error('Please upload a PNG, WebP, or SVG icon file.');
      return;
    }

    setUploadingIcon(true);
    try {
      const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
      const uploaded = await uploadImageFileToDatabase(file, {
        category: 'category_icon',
        maxWidth: 256,
        maxHeight: 256,
        outputMime: isSvg ? undefined : file.type === 'image/webp' ? 'image/webp' : 'image/png',
      });

      setCatForm((f) => ({ ...f, iconUrl: uploaded.url }));
      setAnalyzingColor(true);
      const palette = await analyzeImageDominantPalette(
        uploaded.url,
        data?.categories.length ?? 0,
      );
      setCatForm((f) => ({
        ...f,
        iconUrl: uploaded.url,
        bgColor: palette.bgLight,
        bgColorDark: palette.bgDark,
      }));
      toast.success('Icon uploaded & complementary background color generated.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not upload category icon.');
    } finally {
      setUploadingIcon(false);
      setAnalyzingColor(false);
    }
  };

  const reanalyzeColor = async () => {
    if (!catForm.iconUrl) return;
    setAnalyzingColor(true);
    try {
      const palette = await analyzeImageDominantPalette(catForm.iconUrl, data?.categories.length ?? 0);
      setCatForm((f) => ({ ...f, bgColor: palette.bgLight, bgColorDark: palette.bgDark }));
      toast.info('Regenerated complementary background colors from icon.');
    } finally {
      setAnalyzingColor(false);
    }
  };

  const saveCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (catForm.name.trim().length < 2) {
      toast.error('Enter a category name (at least 2 characters).');
      return;
    }
    setCatSaving(true);
    try {
      const payload = {
        name: catForm.name.trim(),
        iconUrl: catForm.iconUrl,
        bgColor: catForm.bgColor,
        bgColorDark: catForm.bgColorDark,
        isActive: catForm.isActive,
        isPopular: catForm.isPopular,
      };
      if (catModalMode === 'create') {
        const res = await adminApi.post<{ category: Category }>('/api/admin/categories', payload);
        setExpandedIds((prev) => ({ ...prev, [res.category.id]: true }));
        toast.success(`Created category "${res.category.name}".`);
      } else if (catModalMode === 'edit') {
        await adminApi.patch(`/api/admin/categories/${catForm.id}`, payload);
        toast.success(`Updated "${payload.name}" — subcategories automatically inherited the latest icon & color.`);
      }
      setCatModalMode(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save category.');
    } finally {
      setCatSaving(false);
    }
  };

  const saveSubcategory = async (e: FormEvent) => {
    e.preventDefault();
    if (subForm.name.trim().length < 2) {
      toast.error('Enter a subcategory name.');
      return;
    }
    setSubSaving(true);
    try {
      if (subModalMode === 'create') {
        await adminApi.post('/api/admin/subcategories', {
          categoryId: subForm.categoryId,
          name: subForm.name.trim(),
          isActive: subForm.isActive,
        });
        toast.success(`Added subcategory "${subForm.name.trim()}".`);
        setExpandedIds((prev) => ({ ...prev, [subForm.categoryId]: true }));
      } else if (subModalMode === 'edit') {
        await adminApi.patch(`/api/admin/subcategories/${subForm.id}`, {
          name: subForm.name.trim(),
          isActive: subForm.isActive,
        });
        toast.success(`Updated subcategory "${subForm.name.trim()}".`);
      }
      setSubModalMode(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save subcategory.');
    } finally {
      setSubSaving(false);
    }
  };

  const requestDeleteCategory = (cat: Category) => {
    const count = data?.courseCountsByCategory[cat.id] || 0;
    const alt = data?.categories.find((c) => c.id !== cat.id);
    setReassignTo(alt?.id || '');
    setDeleteTarget({
      kind: 'category',
      id: cat.id,
      name: cat.name,
      courseCount: count,
    });
  };

  const requestDeleteSubcategory = (sub: Subcategory) => {
    const count = data?.courseCountsBySubcategory[sub.id] || 0;
    setReassignTo('none');
    setDeleteTarget({
      kind: 'subcategory',
      id: sub.id,
      name: sub.name,
      parentCategoryId: sub.categoryId,
      courseCount: count,
    });
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.courseCount > 0 && deleteTarget.kind === 'category' && !reassignTo) {
      toast.error('Select another category to reassign courses to before deleting.');
      return;
    }
    setDeleting(true);
    try {
      if (deleteTarget.kind === 'category') {
        const qs =
          deleteTarget.courseCount > 0
            ? `?reassignTo=${encodeURIComponent(reassignTo)}`
            : '';
        await adminApi.del(`/api/admin/categories/${deleteTarget.id}${qs}`);
        toast.success(`Deleted category "${deleteTarget.name}".`);
      } else {
        const qs =
          deleteTarget.courseCount > 0
            ? `?reassignTo=${encodeURIComponent(reassignTo || 'none')}`
            : '';
        await adminApi.del(`/api/admin/subcategories/${deleteTarget.id}${qs}`);
        toast.success(`Deleted subcategory "${deleteTarget.name}".`);
      }
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete item.');
    } finally {
      setDeleting(false);
    }
  };

  const filteredCategories = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.categories.filter((cat) => {
      if (statusFilter === 'active' && !cat.isActive) return false;
      if (statusFilter === 'inactive' && cat.isActive) return false;
      if (!q) return true;
      if (cat.name.toLowerCase().includes(q)) return true;
      const children = data.subcategories.filter((sc) => sc.categoryId === cat.id);
      return children.some((sc) => sc.name.toLowerCase().includes(q));
    });
  }, [data, search, statusFilter]);

  if (loading || !data) {
    return <AppPreloader variant="admin_categories" fullScreen={false} message="Loading categories..." />;
  }

  const totalSubs = data.subcategories.length;
  const activeCount = data.categories.filter((c) => c.isActive).length;
  const parentOfSubForm = subForm.categoryId
    ? data.categories.find((c) => c.id === subForm.categoryId)
    : undefined;

  return (
    <div className="space-y-5">
      {/* Compact Stats & Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-on-surface-variant">
          <span>
            <strong className="font-display text-sm font-bold text-slate-900 dark:text-on-surface tabular-nums">
              {data.categories.length}
            </strong>{' '}
            Main Categories
          </span>
          <span className="text-slate-300 dark:text-outline-variant">•</span>
          <span>
            <strong className="font-display text-sm font-bold text-slate-900 dark:text-on-surface tabular-nums">
              {totalSubs}
            </strong>{' '}
            Subcategories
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
              placeholder="Search categories or subcategories..."
              aria-label="Search categories"
              className={`${INPUT_CLS} h-9 pl-9 text-xs`}
            />
          </div>
          <div className="w-36 shrink-0">
            <CustomSelect
              value={statusFilter}
              onChange={(val) => setStatusFilter(val as 'all' | 'active' | 'inactive')}
              options={[
                { value: 'all', label: 'All Status' },
                { value: 'active', label: 'Active Only' },
                { value: 'inactive', label: 'Inactive Only' },
              ]}
              ariaLabel="Filter category status"
            />
          </div>
        </div>
      </div>

      {/* Category Cards List */}
      {filteredCategories.length === 0 ? (
        <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
          <FolderTree className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
            {data.categories.length === 0 ? 'No categories created yet' : 'No matching categories'}
          </p>
          <p className="text-xs text-slate-500 dark:text-outline max-w-sm mx-auto">
            Create main categories with custom PNG, WebP, or SVG icons — background colors are automatically harmonized and inherited by every subcategory.
          </p>
          {data.categories.length === 0 && (
            <button
              type="button"
              onClick={openCreateCategory}
              className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create First Category</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredCategories.map((cat) => {
            const subs = data.subcategories
              .filter((sc) => sc.categoryId === cat.id)
              .sort((a, b) => a.sortOrder - b.sortOrder);
            const courseCount = data.courseCountsByCategory[cat.id] || 0;
            const expanded = expandedIds[cat.id] ?? true;

            return (
              <section
                key={cat.id}
                className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden"
              >
                <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setExpandedIds((prev) => ({ ...prev, [cat.id]: !expanded }))}
                      aria-label={expanded ? `Collapse ${cat.name}` : `Expand ${cat.name}`}
                      className="w-7 h-7 rounded-[8px] text-slate-500 dark:text-outline hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>

                    {/* Icon Preview Tile (luminous pastel preserves dark line strokes in both themes) */}
                    <div
                      className="w-14 h-14 rounded-[14px] border border-black/10 flex items-center justify-center p-1 shrink-0 shadow-xs"
                      style={{ backgroundColor: cat.bgColor || '#E0F2FE' }}
                    >
                      {cat.iconUrl ? (
                        <img
                          src={cat.iconUrl}
                          alt={cat.name}
                          className="w-full h-full object-contain"
                          draggable={false}
                        />
                      ) : (
                        <FolderTree className="w-6 h-6 text-slate-700" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface truncate">
                          {cat.name}
                        </h3>
                        <span
                          className={`text-[11px] font-semibold ${
                            cat.isActive
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-outline'
                          }`}
                        >
                          {cat.isActive ? 'Active' : 'Inactive'}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            cat.isPopular
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-slate-500 dark:text-outline'
                          }`}
                        >
                          {cat.isPopular ? '· Popular Exams' : '· All Exams'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-500 dark:text-outline">
                        <span className="tabular-nums">
                          {subs.length} {subs.length === 1 ? 'subcategory' : 'subcategories'}
                        </span>
                        <span className="tabular-nums">
                          {courseCount} {courseCount === 1 ? 'course' : 'courses'}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[11px] tabular-nums">
                          <span
                            className="w-3 h-3 rounded-full border border-black/15 inline-block"
                            style={{ backgroundColor: cat.bgColor }}
                            title={`Light tile: ${cat.bgColor}`}
                          />
                          {cat.bgColor}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-10 sm:pl-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(cat.isPopular)}
                      aria-label={`Show ${cat.name} in Popular Exams`}
                      disabled={togglingPopularId === cat.id}
                      onClick={() => toggleCategoryPopular(cat)}
                      title={
                        cat.isPopular
                          ? 'Shown in Popular Exams (click to move to All Exams)'
                          : 'Shown in All Exams (click to feature in Popular Exams)'
                      }
                      className={`h-8 px-2.5 rounded-[9px] border text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
                        cat.isPopular
                          ? 'border-amber-300 dark:border-amber-600/60 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                          : 'border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-lowest text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high'
                      }`}
                    >
                      <span>Popular</span>
                      <span
                        aria-hidden="true"
                        className={`w-7 h-4 rounded-full p-0.5 flex items-center transition-colors ${
                          cat.isPopular ? 'bg-amber-500 justify-end' : 'bg-slate-300 dark:bg-slate-600 justify-start'
                        }`}
                      >
                        <span className="w-3 h-3 rounded-full bg-white shadow-xs" />
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSubForm({ id: '', categoryId: cat.id, name: '', isActive: true });
                        setSubModalMode('create');
                      }}
                      className="h-8 px-2.5 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] hover:bg-[var(--brand-primary)] hover:text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Subcategory</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditCategory(cat)}
                      aria-label={`Edit category ${cat.name}`}
                      className="h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDeleteCategory(cat)}
                      aria-label={`Delete category ${cat.name}`}
                      className="h-8 w-8 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Subcategories Grid (strictly inherits parent icon & bg color) */}
                {expanded && (
                  <div className="px-4 sm:px-5 pb-4 pt-3 border-t border-slate-100 dark:border-outline-variant/70 bg-slate-50/50 dark:bg-surface-low/50">
                    {subs.length === 0 ? (
                      <div className="flex items-center justify-between gap-3 py-1">
                        <p className="text-xs text-slate-500 dark:text-outline">
                          No subcategories yet. Subcategories inherit this category&apos;s icon &amp; background automatically.
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {subs.map((sc) => {
                          const scCourses = data.courseCountsBySubcategory[sc.id] || 0;
                          return (
                            <div
                              key={sc.id}
                              className="p-2.5 rounded-[12px] border border-slate-200/80 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-2.5"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div
                                  className="w-11 h-11 rounded-[11px] border border-black/10 flex items-center justify-center p-1 shrink-0"
                                  style={{ backgroundColor: cat.bgColor || '#E0F2FE' }}
                                >
                                  {cat.iconUrl ? (
                                    <img
                                      src={cat.iconUrl}
                                      alt={sc.name}
                                      className="w-full h-full object-contain"
                                      draggable={false}
                                    />
                                  ) : (
                                    <FolderTree className="w-5 h-5 text-slate-700" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-slate-900 dark:text-on-surface truncate">
                                    {sc.name}
                                  </p>
                                  <p className="text-[11px] text-slate-500 dark:text-outline tabular-nums">
                                    {scCourses} {scCourses === 1 ? 'course' : 'courses'}
                                    {!sc.isActive && ' · Inactive'}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  aria-label={`Edit subcategory ${sc.name}`}
                                  onClick={() => {
                                    setSubForm({
                                      id: sc.id,
                                      categoryId: sc.categoryId,
                                      name: sc.name,
                                      isActive: sc.isActive,
                                    });
                                    setSubModalMode('edit');
                                  }}
                                  className="w-7 h-7 rounded-[8px] text-slate-500 dark:text-outline hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete subcategory ${sc.name}`}
                                  onClick={() => requestDeleteSubcategory(sc)}
                                  className="w-7 h-7 rounded-[8px] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* MAIN CATEGORY CREATE / EDIT MODAL */}
      {catModalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={catModalMode === 'create' ? 'Add Main Category' : 'Edit Main Category'}
          className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setCatModalMode(null)}
        >
          <form
            onSubmit={saveCategory}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter max-h-[92vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center">
                  <FolderTree className="w-4 h-4" />
                </span>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  {catModalMode === 'create' ? 'Add Main Category' : 'Edit Main Category'}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close category dialog"
                onClick={() => setCatModalMode(null)}
                className="w-8 h-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-500 hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div>
                <label htmlFor="cat-name" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Category Name
                </label>
                <input
                  id="cat-name"
                  required
                  value={catForm.name}
                  onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                  placeholder="e.g., Defence Exams, SSC & Railways"
                  className={`${INPUT_CLS} h-10`}
                />
              </div>

              {/* Icon Upload + Auto Dominant-Color Preview */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
                  Category Icon (PNG, WebP, or sanitized SVG)
                </label>
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-low">
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div
                      className="w-16 h-16 rounded-[16px] border border-black/10 flex items-center justify-center p-2.5 shadow-xs"
                      style={{ backgroundColor: catForm.bgColor }}
                      title="Light theme preview"
                    >
                      {catForm.iconUrl ? (
                        <img src={catForm.iconUrl} alt="Icon preview" className="w-full h-full object-contain" />
                      ) : (
                        <ImagePlus className="w-6 h-6 text-slate-500" />
                      )}
                    </div>
                    <div
                      className="w-16 h-16 rounded-[16px] border border-white/15 flex items-center justify-center p-2.5 shadow-xs"
                      style={{ backgroundColor: catForm.bgColorDark }}
                      title="Dark theme preview"
                    >
                      {catForm.iconUrl ? (
                        <img src={catForm.iconUrl} alt="Dark icon preview" className="w-full h-full object-contain" />
                      ) : (
                        <ImagePlus className="w-6 h-6 text-slate-500" />
                      )}
                    </div>
                  </div>
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer">
                        {uploadingIcon ? <ActionSpinner size="sm" /> : <ImagePlus className="w-3.5 h-3.5" />}
                        <span>{uploadingIcon ? 'Uploading...' : catForm.iconUrl ? 'Replace Icon' : 'Upload Icon'}</span>
                        <input
                          type="file"
                          accept=".png,.webp,.svg,image/png,image/webp,image/svg+xml"
                          onChange={handleIconFile}
                          disabled={uploadingIcon}
                          className="hidden"
                        />
                      </label>
                      {catForm.iconUrl && (
                        <>
                          <button
                            type="button"
                            onClick={reanalyzeColor}
                            disabled={analyzingColor}
                            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[9px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                            <span>{analyzingColor ? 'Analyzing...' : 'Auto Color'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setCatForm((f) => ({ ...f, iconUrl: '' }))}
                            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[9px] border border-red-200 dark:border-red-900/60 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-outline">
                      Left preview: light mode tile · Right preview: dark mode tile. Uploading analyzes dominant colors automatically.
                    </p>
                  </div>
                </div>
              </div>

              {/* Manual Background Color Controls */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
                  <Palette className="w-3.5 h-3.5" />
                  <span>Background Colors (inherited by all subcategories)</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex items-center gap-2 p-2.5 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest cursor-pointer">
                    <input
                      type="color"
                      value={catForm.bgColor}
                      onChange={(e) => setCatForm({ ...catForm, bgColor: e.target.value.toUpperCase() })}
                      className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">Light Theme</p>
                      <p className="text-[11px] text-slate-500 dark:text-outline tabular-nums">{catForm.bgColor}</p>
                    </div>
                  </label>
                  <label className="flex items-center gap-2 p-2.5 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest cursor-pointer">
                    <input
                      type="color"
                      value={catForm.bgColorDark}
                      onChange={(e) => setCatForm({ ...catForm, bgColorDark: e.target.value.toUpperCase() })}
                      className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">Dark Theme</p>
                      <p className="text-[11px] text-slate-500 dark:text-outline tabular-nums">{catForm.bgColorDark}</p>
                    </div>
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {SOFT_CATEGORY_PALETTES.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      title={p.label}
                      onClick={() => setCatForm((f) => ({ ...f, bgColor: p.bgLight, bgColorDark: p.bgDark }))}
                      className={`w-7 h-7 rounded-[8px] border transition-transform hover:scale-105 cursor-pointer ${
                        catForm.bgColor.toUpperCase() === p.bgLight.toUpperCase()
                          ? 'ring-2 ring-[var(--brand-primary)] border-[var(--brand-primary)]'
                          : 'border-black/15'
                      }`}
                      style={{ backgroundColor: p.bgLight }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2.5 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer">
                  <input
                    type="checkbox"
                    checked={catForm.isPopular}
                    onChange={(e) => setCatForm({ ...catForm, isPopular: e.target.checked })}
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                  Show in Popular Exams (when OFF, shown in All Exams)
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer">
                  <input
                    type="checkbox"
                    checked={catForm.isActive}
                    onChange={(e) => setCatForm({ ...catForm, isActive: e.target.checked })}
                    className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                  />
                  Active (visible during course assignment)
                </label>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-low flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCatModalMode(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={catSaving || uploadingIcon}
                className="h-9 px-5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {catSaving && <ActionSpinner size="sm" />}
                <span>{catModalMode === 'create' ? 'Create Category' : 'Save Changes'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBCATEGORY CREATE / EDIT MODAL */}
      {subModalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={subModalMode === 'create' ? 'Add Subcategory' : 'Edit Subcategory'}
          className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSubModalMode(null)}
        >
          <form
            onSubmit={saveSubcategory}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex items-center justify-between gap-3">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                {subModalMode === 'create' ? 'Add Subcategory' : 'Edit Subcategory'}
              </h3>
              <button
                type="button"
                aria-label="Close subcategory dialog"
                onClick={() => setSubModalMode(null)}
                className="w-8 h-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-500 hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {parentOfSubForm && (
                <div className="flex items-center gap-3 p-3 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-low">
                  <div
                    className="w-10 h-10 rounded-[10px] border border-black/10 flex items-center justify-center p-1.5 shrink-0"
                    style={{ backgroundColor: parentOfSubForm.bgColor }}
                  >
                    {parentOfSubForm.iconUrl ? (
                      <img src={parentOfSubForm.iconUrl} alt={parentOfSubForm.name} className="w-full h-full object-contain" />
                    ) : (
                      <FolderTree className="w-4 h-4 text-slate-700" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-on-surface truncate">
                      Parent: {parentOfSubForm.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-outline">
                      Automatically inherits icon &amp; background color.
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="subcat-name" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Subcategory Name
                </label>
                <input
                  id="subcat-name"
                  required
                  value={subForm.name}
                  onChange={(e) => setSubForm({ ...subForm, name: e.target.value })}
                  placeholder="e.g., CDS, NDA, AFCAT"
                  className={`${INPUT_CLS} h-10`}
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer">
                <input
                  type="checkbox"
                  checked={subForm.isActive}
                  onChange={(e) => setSubForm({ ...subForm, isActive: e.target.checked })}
                  className="accent-[var(--brand-primary)] w-4 h-4 cursor-pointer"
                />
                Active
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-low flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubModalMode(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={subSaving}
                className="h-9 px-5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {subSaving && <ActionSpinner size="sm" />}
                <span>{subModalMode === 'create' ? 'Add Subcategory' : 'Save Changes'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SAFE DELETE / REASSIGNMENT MODAL */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm deletion"
          className="fixed inset-0 z-50 bg-[#02060A]/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-[9px] bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-400 inline-flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </span>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                Delete {deleteTarget.kind === 'category' ? 'Category' : 'Subcategory'}
              </h3>
            </div>
            <div className="p-5 space-y-3.5 text-xs text-slate-600 dark:text-on-surface-variant">
              <p>
                Are you sure you want to delete <strong className="text-slate-900 dark:text-on-surface">&ldquo;{deleteTarget.name}&rdquo;</strong>?
              </p>
              {deleteTarget.courseCount > 0 && (
                <div className="p-3.5 rounded-[12px] border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 space-y-2.5">
                  <p className="font-semibold text-amber-900 dark:text-amber-300">
                    {deleteTarget.courseCount} course(s) currently reference this {deleteTarget.kind}. Reassign them before deleting:
                  </p>
                  {deleteTarget.kind === 'category' ? (
                    data.categories.filter((c) => c.id !== deleteTarget.id).length === 0 ? (
                      <p className="text-red-700 dark:text-red-400 font-semibold">
                        Create another main category first so courses can be reassigned.
                      </p>
                    ) : (
                      <CustomSelect
                        value={reassignTo}
                        onChange={setReassignTo}
                        options={data.categories
                          .filter((c) => c.id !== deleteTarget.id)
                          .map((c) => ({ value: c.id, label: c.name }))}
                        ariaLabel="Reassign courses to category"
                      />
                    )
                  ) : (
                    <CustomSelect
                      value={reassignTo}
                      onChange={setReassignTo}
                      options={[
                        { value: 'none', label: 'Clear subcategory (keep parent category)' },
                        ...data.subcategories
                          .filter((sc) => sc.id !== deleteTarget.id)
                          .map((sc) => {
                            const p = data.categories.find((c) => c.id === sc.categoryId);
                            return { value: sc.id, label: p ? `${p.name} → ${sc.name}` : sc.name };
                          }),
                      ]}
                      ariaLabel="Reassign courses to subcategory"
                    />
                  )}
                </div>
              )}
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-low flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                disabled={
                  deleting ||
                  (deleteTarget.courseCount > 0 &&
                    deleteTarget.kind === 'category' &&
                    !reassignTo)
                }
                className="h-9 px-4 rounded-[10px] bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {deleting && <ActionSpinner size="sm" />}
                <span>{deleteTarget.courseCount > 0 ? 'Reassign & Delete' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
