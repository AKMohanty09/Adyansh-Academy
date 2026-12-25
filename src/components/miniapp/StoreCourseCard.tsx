import { useId, useState } from 'react';
import { ArrowRight, BookOpen, Calendar, Users } from 'lucide-react';
import {
  buildCourseHighlights,
  formatCoursePrice,
  formatCourseStartLabel,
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
  validityDays: number;
  startDate?: string;
  createdAt: string;
  subjectCount: number;
  chapterCount?: number;
  mcqSetCount?: number;
  questionCount?: number;
  hasCommunity: boolean;
  communityName?: string;
}

interface StoreCourseCardProps {
  course: StorefrontCourseItem;
  academyName: string;
  onSelect: (courseId: string) => void;
}

export function StoreCourseCard({
  course,
  academyName,
  onSelect,
}: StoreCourseCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const svgUid = useId().replace(/:/g, '');
  const showPhoto = Boolean(course.thumbnailUrl) && !imgFailed;

  const startLabel = formatCourseStartLabel(course.startDate, course.createdAt);
  const priceLabel = formatCoursePrice(course.isFree, course.priceInr);
  const initials = getCourseInitials(course.name);
  const tone = getCourseCoverTone(course.id || course.name);
  const highlights = buildCourseHighlights(course);

  const gradId = `course-cover-grad-${svgUid}`;
  const glowId = `course-cover-glow-${svgUid}`;
  const gridId = `course-cover-grid-${svgUid}`;

  const scheduleSummary = startLabel
    ? `Starts ${startLabel} · ${course.validityDays}d validity`
    : `${course.validityDays}d validity`;

  return (
    <article
      onClick={() => onSelect(course.id)}
      className="group rounded-[20px] border border-slate-200/90 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-[var(--brand-primary)]/75 shadow-[0_10px_28px_-14px_rgba(5,21,31,0.16)] dark:shadow-[0_16px_34px_-18px_rgba(0,0,0,0.68)] hover:-translate-y-0.5 overflow-hidden flex flex-col h-full transition-all duration-200 cursor-pointer"
    >
      {/* Featured 16:9 Cover Stage */}
      <div className="aspect-[16/9] w-full relative overflow-hidden bg-[#0B1D2C] border-b border-slate-200/70 dark:border-outline-variant shrink-0">
        {showPhoto ? (
          <img
            src={course.thumbnailUrl}
            alt={course.name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ease-out"
          />
        ) : (
          <div className="w-full h-full relative select-none">
            <svg
              aria-hidden="true"
              viewBox="0 0 640 360"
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
              <rect width="640" height="360" fill={`url(#${gradId})`} />
              <rect width="640" height="360" fill={`url(#${gridId})`} />
              <rect width="640" height="360" fill={`url(#${glowId})`} />

              {/* Geometric academic rings */}
              <circle
                cx="535"
                cy="72"
                r="142"
                fill="none"
                stroke={tone.accentHex}
                strokeOpacity="0.16"
                strokeWidth="1.25"
              />
              <circle
                cx="535"
                cy="72"
                r="96"
                fill="none"
                stroke={tone.accentHex}
                strokeOpacity="0.24"
                strokeWidth="1.25"
                strokeDasharray="6 6"
              />
              <path
                d="M 0 285 Q 210 235 640 295 L 640 360 L 0 360 Z"
                fill="#02101A"
                fillOpacity="0.35"
              />
              {/* Subtle watermark monogram in right background */}
              <text
                x="560"
                y="225"
                textAnchor="middle"
                fill={tone.accentHex}
                fillOpacity="0.09"
                fontFamily="var(--font-display), sans-serif"
                fontSize="132"
                fontWeight="800"
                letterSpacing="-4"
              >
                {initials}
              </text>
            </svg>

            {/* Architectural Cover Centerpiece (no duplicate title) */}
            <div className="relative z-10 h-full px-5 pt-4 pb-10 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-white/75 truncate">
                  {academyName}
                </span>
                <BookOpen className="w-4 h-4 text-white/65 shrink-0" />
              </div>

              <div className="flex items-center gap-4 min-w-0">
                <div
                  className="w-13 h-13 rounded-[15px] border border-white/25 bg-white/10 backdrop-blur-xs flex items-center justify-center shrink-0 font-display text-lg font-extrabold tracking-tight text-white shadow-inner"
                >
                  {initials}
                </div>
                <div className="min-w-0 space-y-1.5 flex-1">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-white/75 truncate">
                    {course.isFree ? 'Open Access Program' : 'Structured Exam Batch'}
                  </p>
                  <div className="flex items-center gap-1.5 max-w-[180px]" aria-hidden="true">
                    <span className="h-1.5 w-14 rounded-full bg-white/70" />
                    <span className="h-1.5 w-8 rounded-full bg-white/35" />
                    <span className="h-1.5 w-4 rounded-full bg-white/20" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Measured Bottom Scrim + Unboxed Schedule Line (zero pills) */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#04111B]/90 via-[#04111B]/45 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 z-10 px-4 py-2.5 flex items-center justify-between gap-2 text-[11px] font-mono text-white/95 tabular-nums">
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
            <Calendar className="w-3.5 h-3.5 text-[#FFC880] shrink-0" />
            <span className="truncate">{scheduleSummary}</span>
          </span>
          {course.hasCommunity && (
            <span className="inline-flex items-center gap-1 shrink-0 text-white/85">
              <Users className="w-3.5 h-3.5 text-[#FFC880] shrink-0" />
              <span>Group</span>
            </span>
          )}
        </div>
      </div>

      {/* Editorial Body */}
      <div className="p-4 sm:p-5 flex flex-col gap-3.5 flex-1">
        <div className="space-y-1.5 min-w-0">
          <h2 className="font-display text-[17px] sm:text-lg font-bold tracking-[-0.015em] text-slate-900 dark:text-on-surface leading-[1.3] line-clamp-2 group-hover:text-[var(--brand-text)] transition-colors duration-150">
            {course.name}
          </h2>
          <p className="text-[13px] text-slate-600 dark:text-on-surface-variant leading-relaxed line-clamp-2">
            {course.description || 'Structured subjects, chapter-wise MCQ sets, and ranked test analytics.'}
          </p>
        </div>

        {/* Clean 3-Column Curriculum Depth Strip */}
        <div className="grid grid-cols-3 divide-x divide-slate-200 dark:divide-outline-variant rounded-[12px] bg-slate-50/95 dark:bg-surface-low/85 border border-slate-200/80 dark:border-outline-variant/85 py-2.5">
          {highlights.map((item) => (
            <div key={item.key} className="px-2 text-center min-w-0">
              <p className="font-mono text-sm font-bold text-slate-900 dark:text-on-surface tabular-nums leading-tight truncate">
                {item.value}
              </p>
              <p className="text-[10px] font-medium uppercase tracking-[0.06em] text-slate-500 dark:text-outline mt-0.5 truncate">
                {item.label}
              </p>
            </div>
          ))}
        </div>

        {/* Price Anchor & Tactile CTA Footer */}
        <div className="mt-auto pt-3.5 border-t border-slate-200/80 dark:border-outline-variant flex items-center justify-between gap-3">
          <div className="leading-none min-w-0">
            <p className="text-[10px] font-mono font-medium uppercase tracking-[0.12em] text-slate-500 dark:text-outline">
              {course.isFree ? 'Open Access' : 'Batch Fee'}
            </p>
            <p className="font-mono text-xl font-bold text-slate-900 dark:text-on-surface tabular-nums tracking-tight mt-1">
              {priceLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(course.id);
            }}
            className="h-11 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-bold tracking-tight inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-xs transition-all duration-150 cursor-pointer"
          >
            <span>{course.isFree ? 'Enroll Free' : 'Explore & Buy'}</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
          </button>
        </div>
      </div>
    </article>
  );
}
