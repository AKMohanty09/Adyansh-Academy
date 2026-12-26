import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, FolderTree, Moon, Search, Sun, X } from 'lucide-react';
import {
  getPopularExamCardTheme,
  partitionCategoriesByPopular,
} from '../../utils/courseExtras';
import { AppPreloader } from '../AppPreloader';
import type { Category, Subcategory } from '../../shared/types';

export interface SelectedGoalInfo {
  categoryId: string;
  categoryName: string;
  categoryIconUrl?: string;
  categoryBgColor?: string;
  categoryBgColorDark?: string;
  subcategoryId: string;
  subcategoryName: string;
}

interface GoalSelectionPageProps {
  categories: Category[];
  subcategories: Subcategory[];
  loading?: boolean;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  selectedSubcategoryId?: string | null;
  onSelectSubcategory: (goal: SelectedGoalInfo) => void;
  onBack: () => void;
}

function CategoryIconTile({
  category,
  sizeClass = 'w-12 h-12',
  roundedClass = 'rounded-[11px]',
}: {
  category: Category;
  sizeClass?: string;
  roundedClass?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [category.iconUrl]);

  const lightBg = category.bgColor || '#E0F2FE';
  const darkBg = category.bgColorDark || '#CBE7F8';
  return (
    <div
      style={{
        ['--tint-light' as string]: lightBg,
        ['--tint-dark' as string]: darkBg,
        ['--tint-border-light' as string]: 'rgba(15,23,42,0.08)',
        ['--tint-border-dark' as string]: 'rgba(255,255,255,0.14)',
      }}
      className={`theme-tint-surface ${sizeClass} ${roundedClass} border shrink-0 flex items-center justify-center overflow-hidden p-0.5 shadow-xs`}
    >
      {category.iconUrl && !imgFailed ? (
        <img
          src={category.iconUrl}
          alt={category.name}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-contain"
        />
      ) : (
        <FolderTree className="w-6 h-6 text-slate-700" />
      )}
    </div>
  );
}

export function GoalSelectionPage({
  categories,
  subcategories,
  loading = false,
  theme = 'light',
  onToggleTheme,
  selectedSubcategoryId,
  onSelectSubcategory,
  onBack,
}: GoalSelectionPageProps) {
  const [search, setSearch] = useState('');
  const [sheetCategory, setSheetCategory] = useState<Category | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);

  const { popular, allExams, matchedSubcategoryIdsByCategory } = useMemo(
    () => partitionCategoriesByPopular(categories, subcategories, search),
    [categories, subcategories, search],
  );

  const sheetSubcategories = useMemo(() => {
    if (!sheetCategory) return [];
    return matchedSubcategoryIdsByCategory[sheetCategory.id] || [];
  }, [sheetCategory, matchedSubcategoryIdsByCategory]);

  // Brief shimmer transition inside the bottom sheet overlay whenever a category is opened
  useEffect(() => {
    if (!sheetCategory) {
      setSheetLoading(false);
      return;
    }
    setSheetLoading(true);
    const timer = window.setTimeout(() => {
      setSheetLoading(false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [sheetCategory?.id]);

  const handleCategoryClick = (cat: Category) => {
    setSheetCategory(cat);
  };

  const handleSubcategorySelect = (cat: Category, sc: Subcategory) => {
    setSheetCategory(null);
    onSelectSubcategory({
      categoryId: cat.id,
      categoryName: cat.name,
      categoryIconUrl: cat.iconUrl || undefined,
      categoryBgColor: cat.bgColor || undefined,
      categoryBgColorDark: cat.bgColorDark || undefined,
      subcategoryId: sc.id,
      subcategoryName: sc.name,
    });
  };

  const buildSubtitle = (catId: string): string => {
    const subs = matchedSubcategoryIdsByCategory[catId] || [];
    if (subs.length === 0) return 'Tap to explore exams';
    if (subs.length <= 3) return subs.map((s) => s.name).join(', ');
    const head = subs.slice(0, 3).map((s) => s.name).join(', ');
    return `${head} and ${subs.length - 3} more`;
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex flex-col">
      {/* Top Header matched identically in scale, spacing & controls with StudentMiniApp headers */}
      <header className="sticky top-0 z-30 h-16 px-3.5 sm:px-6 lg:px-8 bg-white/95 dark:bg-surface-low/95 backdrop-blur border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to homepage"
            className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <h1 className="font-display font-bold text-[15px] sm:text-[17px] tracking-[-0.01em] text-slate-900 dark:text-on-surface truncate">
            Select Your Goal
          </h1>
        </div>

        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="h-10 w-10 inline-flex items-center justify-center rounded-[12px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0 transition-colors cursor-pointer"
          >
            {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>
        )}
      </header>

      <main className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-6 flex-1 animate-surface-enter">
        {loading ? (
          <AppPreloader
            variant="goal_selection"
            fullScreen={false}
            message="Loading exam goals..."
          />
        ) : (
          <>
            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search For Exams"
                aria-label="Search for exams"
                className="w-full h-11 pl-10 pr-9 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-sm text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear exam search"
                  className="h-7 w-7 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-on-surface absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {popular.length === 0 && allExams.length === 0 ? (
              <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-2">
                <FolderTree className="w-8 h-8 text-slate-400 dark:text-outline mx-auto" />
                <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  No exams found
                </p>
                <p className="text-xs text-slate-500 dark:text-outline">
                  {search.trim()
                    ? 'Try a different exam or category name.'
                    : 'Categories added in Admin Category Management will appear here.'}
                </p>
              </div>
            ) : (
              <>
                {/* Popular Exams — sleek 2-column grid with complementary card gradients derived from icon bgColor */}
                {popular.length > 0 && (
                  <section className="space-y-2.5">
                    <h2 className="font-display text-base font-bold text-slate-800 dark:text-on-surface tracking-[-0.01em]">
                      Popular Exams
                    </h2>
                    <div className="grid grid-cols-2 gap-3">
                      {popular.map((cat, idx) => {
                        const cardTheme = getPopularExamCardTheme(cat, idx);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => handleCategoryClick(cat)}
                            style={{
                              background: cardTheme.bg,
                              borderColor: cardTheme.border,
                            }}
                            className="group min-h-[56px] px-2.5 py-1.5 rounded-[12px] border text-left flex items-center gap-2.5 shadow-sm hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <CategoryIconTile
                              category={cat}
                              sizeClass="w-11 h-11 sm:w-12 sm:h-12"
                              roundedClass="rounded-[10px]"
                            />
                            <span className="font-display text-[14px] sm:text-[15px] font-bold text-white leading-tight line-clamp-2 min-w-0">
                              {cat.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* All Exams — slim stacked full-width rows */}
                {allExams.length > 0 && (
                  <section className="space-y-2.5">
                    <h2 className="font-display text-base font-bold text-slate-800 dark:text-on-surface tracking-[-0.01em]">
                      All Exams
                    </h2>
                    <div className="space-y-2">
                      {allExams.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => handleCategoryClick(cat)}
                          className="w-full px-3 py-2 sm:px-3.5 sm:py-2 rounded-[13px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-[var(--brand-primary)]/70 hover:bg-slate-50 dark:hover:bg-surface-high text-left flex items-center gap-3 transition-colors cursor-pointer"
                        >
                          <CategoryIconTile
                            category={cat}
                            sizeClass="w-12 h-12"
                            roundedClass="rounded-[10px]"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-display text-[14.5px] font-bold text-slate-900 dark:text-on-surface leading-snug truncate">
                              {cat.name}
                            </p>
                            <p className="text-[12px] text-slate-500 dark:text-outline mt-0.5 truncate">
                              {buildSubtitle(cat.id)}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>

      {/* Bottom Sheet Subcategory Overlay */}
      {sheetCategory && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex flex-col justify-end items-center"
          role="dialog"
          aria-modal="true"
          aria-label={`Select exam in ${sheetCategory.name}`}
          onClick={() => setSheetCategory(null)}
        >
          {/* Floating centered close button OUTSIDE the bottom sheet container with a clean gap above */}
          <div className="mb-3 flex items-center justify-center shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSheetCategory(null);
              }}
              aria-label="Close subcategory picker"
              className="w-11 h-11 rounded-full bg-white dark:bg-surface-high text-slate-900 dark:text-on-surface border border-slate-200 dark:border-outline-variant shadow-xl inline-flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Bottom sheet container */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[78vh] rounded-t-[24px] bg-white dark:bg-surface-container border-t border-x border-slate-200 dark:border-outline-variant shadow-2xl flex flex-col overflow-hidden animate-surface-enter"
          >
            {/* Grab bar */}
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-surface-variant" />
            </div>

            {/* Sheet Header */}
            <div className="px-4 sm:px-6 pt-1 pb-2.5 flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setSheetCategory(null)}
                aria-label="Back to categories"
                className="h-9 w-9 rounded-[10px] border border-slate-200 dark:border-outline-variant inline-flex items-center justify-center hover:bg-slate-100 dark:hover:bg-surface-high transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <h3 className="font-display text-base sm:text-[17px] font-bold text-slate-900 dark:text-on-surface">
                Select your Exam
              </h3>
            </div>

            <div className="px-4 sm:px-6 pb-2.5 shrink-0">
              <p className="font-display text-sm font-semibold text-slate-500 dark:text-on-surface-variant">
                {sheetCategory.name}
              </p>
            </div>

            {/* Scrollable Subcategory list with shimmer while loading/preparing */}
            <div className="px-4 sm:px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain space-y-2">
              {sheetLoading ? (
                <AppPreloader
                  variant="goal_subcategories"
                  fullScreen={false}
                  message={`Loading ${sheetCategory.name} exams...`}
                />
              ) : sheetSubcategories.length === 0 ? (
                <div className="p-6 rounded-[14px] border border-dashed border-slate-300 dark:border-outline-variant text-center space-y-1">
                  <p className="text-sm font-semibold text-slate-700 dark:text-on-surface">
                    No exams added under {sheetCategory.name} yet
                  </p>
                  <p className="text-xs text-slate-500 dark:text-outline">
                    Admin can add subcategories inside Category Management.
                  </p>
                </div>
              ) : (
                sheetSubcategories.map((sc) => {
                  const isSelected = selectedSubcategoryId === sc.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => handleSubcategorySelect(sheetCategory, sc)}
                      className={`w-full px-3 py-1.5 rounded-[12px] border text-left flex items-center gap-3 transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)]'
                          : 'border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-high/60 hover:border-[var(--brand-primary)]/70 hover:bg-slate-100/80 dark:hover:bg-surface-high'
                      }`}
                    >
                      <CategoryIconTile
                        category={sheetCategory}
                        sizeClass="w-11 h-11 sm:w-12 sm:h-12"
                        roundedClass="rounded-[10px]"
                      />
                      <span className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface flex-1 min-w-0 truncate">
                        {sc.name}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
