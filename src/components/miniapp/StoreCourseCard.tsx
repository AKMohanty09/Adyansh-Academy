import { useId, useState } from 'react';
import { BookOpen, ChevronRight } from 'lucide-react';
import {
  computeCourseDiscount,
  formatCoursePrice,
  formatValidityLabel,
  getCourseBatchStatus,
  getCourseCoverTone,
  getCourseInitials,
} from '../../utils/courseCard';

export interface StorefrontCourseItem {
  id: string;
  name: string;
  description: string;
  thumbnailUrl: string;
  isFree: boolean;
  priceInr: number;
  originalPriceInr?: number;
  offerBannerHeading?: string;
  offerBannerSubheading?: string;
  validityDays: number;
  startDate?: string;
  createdAt: string;
  subjectCount: number;
  chapterCount?: number;
  mcqSetCount?: number;
  questionCount?: number;
  courseIsFor?: string;
  categoryName?: string;
  subcategoryName?: string;
  hasCommunity: boolean;
  communityName?: string;
}

interface StoreCourseCardProps {
  course: StorefrontCourseItem;
  academyName: string;
  onSelect: (courseId: string) => void;
  onBuy?: (courseId: string) => void;
}

export function StoreCourseCard({
  course,
  academyName,
  onSelect,
  onBuy,
}: StoreCourseCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const svgUid = useId().replace(/:/g, '');
  const showPhoto = Boolean(course.thumbnailUrl) && !imgFailed;

  const batchStatus = getCourseBatchStatus(course.startDate, course.createdAt);
  const discount = computeCourseDiscount(course.isFree, course.priceInr, course.originalPriceInr);
  const priceLabel = formatCoursePrice(course.isFree, course.priceInr);
  const originalPriceLabel =
    discount.hasDiscount && discount.originalPrice !== null
      ? formatCoursePrice(false, discount.originalPrice)
      : null;
  const validityBadge = formatValidityLabel(course.validityDays, 'short');
  const initials = getCourseInitials(course.name);
  const tone = getCourseCoverTone(course.id || course.name);

  const hasOfferBanner = Boolean(
    course.offerBannerHeading?.trim() || course.offerBannerSubheading?.trim(),
  );

  const gradId = `course-cover-grad-${svgUid}`;
  const glowId = `course-cover-glow-${svgUid}`;
  const gridId = `course-cover-grid-${svgUid}`;

  const handlePrimaryAction = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onBuy) {
      onBuy(course.id);
    } else {
      onSelect(course.id);
    }
  };

  return (
    <article
      onClick={() => onSelect(course.id)}
      className="group rounded-[20px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-[var(--brand-primary)]/70 shadow-[0_10px_28px_-14px_rgba(5,21,31,0.14)] dark:shadow-[0_18px_38px_-18px_rgba(0,0,0,0.8)] overflow-hidden flex flex-col h-full transition-all duration-200 cursor-pointer"
    >
      {/* Crisp 2:1 Cover Image (matches 1080x540 thumbnail, zero gaps or cropping) */}
      <div className="aspect-[2/1] w-full relative overflow-hidden bg-surface-lowest shrink-0">
        {showPhoto ? (
          <>
            {!imgLoaded && (
              <div aria-hidden="true" className="shimmer absolute inset-0 w-full h-full" />
            )}
            <img
              src={course.thumbnailUrl}
              alt={course.name}
              referrerPolicy="no-referrer"
              loading="lazy"
              onLoad={() => setImgLoaded(true)}
              onError={() => setImgFailed(true)}
              className={`w-full h-full object-cover group-hover:scale-[1.02] transition-[transform,opacity] duration-300 ease-out ${
                imgLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </>
        ) : (
          <div className="w-full h-full relative select-none">
            <svg
              aria-hidden="true"
              viewBox="0 0 640 320"
              preserveAspectRatio="xMidYMid slice"
              className="absolute inset-0 w-full h-full"
            >
              <defs>
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={tone.bgFrom} />
                  <stop offset="100%" stopColor={tone.bgTo} />
                </linearGradient>
                <radialGradient id={glowId} cx="82%" cy="18%" r="65%">
                  <stop offset="0%" stopColor={tone.accentHex} stopOpacity="0.28" />
                  <stop offset="65%" stopColor={tone.accentHex} stopOpacity="0.05" />
                  <stop offset="100%" stopColor={tone.bgTo} stopOpacity="0" />
                </radialGradient>
                <pattern id={gridId} width="32" height="32" patternUnits="userSpaceOnUse">
                  <path
                    d="M 32 0 L 0 0 0 32"
                    fill="none"
                    stroke={tone.gridRgba}
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              <rect width="640" height="320" fill={`url(#${gradId})`} />
              <rect width="640" height="320" fill={`url(#${gridId})`} />
              <rect width="640" height="320" fill={`url(#${glowId})`} />
              <circle cx="535" cy="72" r="142" fill="none" stroke={tone.accentHex} strokeOpacity="0.16" strokeWidth="1.25" />
              <circle cx="535" cy="72" r="96" fill="none" stroke={tone.accentHex} strokeOpacity="0.24" strokeWidth="1.25" strokeDasharray="6 6" />
              <text
                x="555"
                y="220"
                textAnchor="middle"
                fill={tone.accentHex}
                fillOpacity="0.1"
                fontFamily="var(--font-display), sans-serif"
                fontSize="132"
                fontWeight="800"
                letterSpacing="-4"
              >
                {initials}
              </text>
            </svg>
            <div className="relative z-10 h-full px-5 py-4 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[10.5px] font-bold uppercase tracking-[0.06em] text-white/80 truncate">
                  {(course.courseIsFor || academyName).toUpperCase()}
                </span>
                <BookOpen className="w-4 h-4 text-white/65 shrink-0" />
              </div>
              <div className="w-12 h-12 rounded-[14px] border border-white/25 bg-white/10 backdrop-blur-xs flex items-center justify-center font-display text-lg font-extrabold text-white">
                {initials}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Card Body (No description shown — crisp reference layout) */}
      <div className="px-4 pt-3.5 pb-4 flex flex-col gap-2.5 flex-1">
        {/* Top Row: Course is For (UPPERCASE, left) + Validity Box (right) */}
        <div className="flex items-center justify-between gap-2.5 min-w-0">
          <p className="font-display text-[12px] font-bold uppercase tracking-[0.04em] text-[#C87A35] dark:text-[#F09A56] truncate min-w-0">
            {(course.courseIsFor || academyName).toUpperCase()}
          </p>

          <span className="shrink-0 px-2.5 py-0.5 rounded-[7px] border border-slate-300/90 dark:border-surface-variant bg-slate-50 dark:bg-surface-high/60 text-[11px] font-semibold uppercase tracking-[0.03em] text-slate-700 dark:text-on-surface whitespace-nowrap tabular-nums">
            {validityBadge}
          </span>
        </div>

        {/* Full-Width Course Name */}
        <h2 className="font-display text-[18px] font-bold tracking-[-0.015em] text-slate-900 dark:text-white leading-[1.28] line-clamp-2 group-hover:text-[var(--brand-text)] dark:group-hover:text-[#FFC880] transition-colors">
          {course.name}
        </h2>

        {/* Book Icon + Subcategory Name */}
        {(course.subcategoryName || course.categoryName) && (
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-600 dark:text-on-surface-variant min-w-0 -mt-1">
            <BookOpen className="w-3.5 h-3.5 shrink-0 text-[var(--brand-text)]" />
            <span className="truncate">{course.subcategoryName || course.categoryName}</span>
          </div>
        )}

        {/* Batch Status Row: Ongoing / Upcoming + Start Date */}
        {batchStatus && (
          <div className="flex items-center gap-2 text-[13px] min-w-0">
            <span
              aria-hidden="true"
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                batchStatus.status === 'ongoing'
                  ? 'bg-rose-400 dark:bg-[#F5B0B0] ring-4 ring-rose-400/20 dark:ring-[#F5B0B0]/15'
                  : 'bg-sky-400 dark:bg-sky-300 ring-4 ring-sky-400/20 dark:ring-sky-300/15'
              }`}
            />
            <span className="font-semibold text-slate-800 dark:text-on-surface shrink-0">
              {batchStatus.label}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-surface-variant">
              |
            </span>
            <span className="text-slate-600 dark:text-on-surface-variant truncate tabular-nums">
              {batchStatus.combinedLabel}
            </span>
          </div>
        )}

        {/* Pricing + Action Row */}
        <div className="pt-1.5 flex items-end justify-between gap-3">
          <div className="min-w-0 leading-tight">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="font-display text-[21px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums tracking-[-0.02em]">
                {priceLabel}
              </span>
              {originalPriceLabel && (
                <span className="text-[13px] font-medium text-slate-400 dark:text-outline line-through tabular-nums">
                  {originalPriceLabel}
                </span>
              )}
            </div>
            {discount.hasDiscount ? (
              <p className="mt-0.5 text-[12.5px] font-bold text-emerald-700 dark:text-success tracking-[0.01em] tabular-nums">
                {discount.discountPercent}% OFF
              </p>
            ) : (
              <p className="mt-0.5 text-[12px] font-medium text-slate-500 dark:text-outline">
                {course.isFree ? 'Open Access' : 'Full Batch Access'}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrimaryAction}
              className="h-11 px-5 rounded-[12px] bg-slate-900 hover:bg-slate-800 text-white dark:bg-[var(--app-cta-bg)] dark:hover:bg-[var(--app-cta-hover)] dark:text-[var(--app-cta-text)] text-[14px] font-bold tracking-tight whitespace-nowrap transition-colors cursor-pointer"
            >
              {course.isFree ? 'Enroll Free' : 'Buy Now'}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(course.id);
              }}
              aria-label={`View ${course.name} details`}
              className="h-11 w-11 rounded-[12px] border border-slate-300 dark:border-surface-variant bg-transparent hover:bg-slate-100 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Optional Offer / Discount Banner Strip with upward pointer */}
        {hasOfferBanner && (
          <div className="relative mt-auto pt-2.5">
            {/* Upward triangle pointer pointing toward the price block */}
            <span
              aria-hidden="true"
              className="w-3 h-3 rotate-45 bg-[#FFF1E6] dark:bg-[#FCEADB] border-l border-t border-[#F5D6BE] dark:border-transparent absolute top-[5px] left-7 z-20"
            />
            <div className="relative z-10 rounded-[10px] bg-[#FFF1E6] dark:bg-[#FCEADB] border border-[#F5D6BE] dark:border-transparent px-2.5 py-2 flex items-center gap-2.5 min-w-0">
              {course.offerBannerHeading?.trim() && (
                <span className="shrink-0 px-2 py-0.5 rounded-[5px] bg-[#EA5E13] text-white text-[11px] font-bold leading-tight whitespace-nowrap">
                  {course.offerBannerHeading.trim()}
                </span>
              )}
              {course.offerBannerSubheading?.trim() && (
                <span className="text-[12px] font-semibold text-[#231912] truncate">
                  {course.offerBannerSubheading.trim()}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
