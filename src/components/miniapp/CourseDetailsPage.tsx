import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Share,
  Star,
  X,
} from 'lucide-react';
import { RichCourseDescription } from './RichCourseDescription';
import {
  formatCourseEndDateLabel,
  formatValidityLabel,
  getCourseBatchStatus,
} from '../../utils/courseCard';
import { resolveTeacherColors } from '../../utils/teacherColors';
import { AppPreloader } from '../AppPreloader';
import type { Course, CourseTeacherPublic } from '../../shared/types';

interface CourseDetailsPageProps {
  course: Course & {
    categoryName?: string;
    subcategoryName?: string;
    teachers?: CourseTeacherPublic[];
  };
  clockNowMs: number;
  openFaqId: string | null;
  onToggleFaq: (faqId: string | null) => void;
  onBack?: () => void;
  onShare: () => void;
  onOverlayOpenChange?: (open: boolean) => void;
  loading?: boolean;
}

const MINI_AVATAR_PX = 30;
const MINI_AVATAR_GAP_PX = 5;
const VISIBLE_TEACHER_COUNT = 3;
const MINI_STRIP_VIEWPORT_PX =
  VISIBLE_TEACHER_COUNT * MINI_AVATAR_PX + (VISIBLE_TEACHER_COUNT - 1) * MINI_AVATAR_GAP_PX;

function getTeacherInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'T'
  );
}

export function CourseDetailsPage({
  course,
  clockNowMs,
  openFaqId,
  onToggleFaq,
  onBack,
  onShare,
  onOverlayOpenChange,
  loading = false,
}: CourseDetailsPageProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'teachers'>('overview');
  const [selectedTeacher, setSelectedTeacher] = useState<CourseTeacherPublic | null>(null);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [stripPaused, setStripPaused] = useState(false);
  const [entryShimmer, setEntryShimmer] = useState(true);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [indicatorStyle, setIndicatorStyle] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });

  const bannerRef = useRef<HTMLDivElement | null>(null);
  const tabsSectionRef = useRef<HTMLDivElement | null>(null);
  const overviewTabRef = useRef<HTMLButtonElement | null>(null);
  const teachersTabRef = useRef<HTMLButtonElement | null>(null);

  const teachers = Array.isArray(course.teachers) ? course.teachers : [];
  const shouldAutoScrollTeachers = teachers.length > VISIBLE_TEACHER_COUNT;
  const marqueeDurationSec = Math.max(8, teachers.length * 2.6);

  // Reset UI state and show brief smooth shimmer when opening/switching courses
  useEffect(() => {
    setActiveTab('overview');
    setSelectedTeacher(null);
    setStripPaused(false);
    setThumbLoaded(false);
    setThumbFailed(false);
    setEntryShimmer(true);
    window.scrollTo({ top: 0 });
    const timer = window.setTimeout(() => {
      setEntryShimmer(false);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [course.id]);

  // Reset thumbnail shimmer whenever URL changes
  useEffect(() => {
    setThumbLoaded(false);
    setThumbFailed(false);
  }, [course.thumbnailUrl]);

  // Inform parent shell when teacher overlay opens/closes so bottom purchase bar hides cleanly
  useEffect(() => {
    onOverlayOpenChange?.(Boolean(selectedTeacher));
    return () => {
      onOverlayOpenChange?.(false);
    };
  }, [selectedTeacher, onOverlayOpenChange]);

  // Lock body scroll and listen for Escape while teacher overlay is open
  useEffect(() => {
    if (!selectedTeacher) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedTeacher(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [selectedTeacher]);

  // Continuous gradient scroll-reactive header progress (0 at top -> 1 once thumbnail scrolls past)
  useEffect(() => {
    let rafId = 0;
    const computeProgress = () => {
      const bannerH = bannerRef.current?.offsetHeight ?? 200;
      const start = Math.max(12, bannerH * 0.16);
      const end = Math.max(start + 48, bannerH - 52);
      const raw = (window.scrollY - start) / (end - start);
      const clamped = Math.max(0, Math.min(1, raw));
      setScrollProgress(clamped);
    };

    const handleScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        computeProgress();
      });
    };

    computeProgress();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, [course.id]);

  // Measure sliding underline bar position for Overview / Teachers tabs
  const updateTabIndicator = useCallback(() => {
    const el = activeTab === 'overview' ? overviewTabRef.current : teachersTabRef.current;
    if (!el) return;
    setIndicatorStyle({ left: el.offsetLeft, width: el.offsetWidth });
  }, [activeTab]);

  useLayoutEffect(() => {
    if (loading || entryShimmer) return;
    updateTabIndicator();
  }, [updateTabIndicator, course.id, loading, entryShimmer]);

  useEffect(() => {
    window.addEventListener('resize', updateTabIndicator, { passive: true });
    return () => window.removeEventListener('resize', updateTabIndicator);
  }, [updateTabIndicator]);

  const batchStatus = getCourseBatchStatus(course.startDate, course.createdAt, clockNowMs);
  const endDateLabel = formatCourseEndDateLabel(course.endDate);
  const validityLabel = formatValidityLabel(course.validityDays, 'short');
  const categoryOrSubLabel = course.subcategoryName || course.categoryName || '';
  const headerRevealed = scrollProgress >= 0.48;

  const jumpToTeachers = () => {
    setActiveTab('teachers');
    window.requestAnimationFrame(() => {
      tabsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const renderMiniTeacherAvatar = (tch: CourseTeacherPublic, key: string) => {
    const colors = resolveTeacherColors(tch);
    return (
      <button
        key={key}
        type="button"
        onClick={() => setSelectedTeacher(tch)}
        title={tch.fullName}
        style={{
          width: `${MINI_AVATAR_PX}px`,
          height: `${MINI_AVATAR_PX}px`,
          marginRight: `${MINI_AVATAR_GAP_PX}px`,
          ['--tint-light' as string]: colors.bgLight,
          ['--tint-dark' as string]: colors.bgDark,
          ['--tint-border-light' as string]: colors.borderLight,
          ['--tint-border-dark' as string]: colors.borderDark,
        }}
        className="theme-tint-surface rounded-[7px] border overflow-hidden shrink-0 flex items-center justify-center cursor-pointer hover:brightness-95 transition-transform active:scale-95"
      >
        {tch.avatarUrl ? (
          <img
            src={tch.avatarUrl}
            alt={tch.fullName}
            className="w-full h-full object-cover object-top"
          />
        ) : (
          <span className="font-display text-[9px] font-bold text-slate-700 dark:text-white/90">
            {getTeacherInitials(tch.fullName)}
          </span>
        )}
      </button>
    );
  };

  if (loading || entryShimmer) {
    return (
      <AppPreloader
        variant="course_details"
        fullScreen={false}
        message="Loading course details..."
      />
    );
  }

  return (
    <div className="w-full pb-28">
      {/* Scroll-reactive Sticky Header: transparent with floating Back & Share over banner -> smooth gradient bar with Course Name */}
      <header className="fixed top-0 left-1/2 -translate-x-1/2 w-full max-w-[430px] z-40 h-14 pointer-events-none">
        {/* Smooth gradient background layer driven by scroll progress */}
        <div
          aria-hidden="true"
          style={{ opacity: scrollProgress }}
          className="absolute inset-0 bg-gradient-to-b from-white via-white/95 to-white/90 dark:from-surface-lowest dark:via-surface-lowest/95 dark:to-surface-lowest/90 backdrop-blur-md border-b border-slate-200/90 dark:border-outline-variant/80 transition-opacity duration-150"
        />

        <div className="relative h-full px-3.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Go back"
                className={`pointer-events-auto w-9 h-9 rounded-full inline-flex items-center justify-center shrink-0 transition-all duration-200 cursor-pointer ${
                  headerRevealed
                    ? 'bg-transparent text-slate-900 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high'
                    : 'bg-black/55 text-white backdrop-blur-sm hover:bg-black/75 shadow-sm'
                }`}
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <span
              style={{
                opacity: headerRevealed ? Math.min(1, (scrollProgress - 0.4) / 0.45) : 0,
                transform: headerRevealed ? 'translateY(0)' : 'translateY(4px)',
              }}
              className={`font-display text-[15px] sm:text-[16px] font-bold tracking-[-0.01em] text-slate-900 dark:text-on-surface truncate transition-[opacity,transform] duration-200 ${
                headerRevealed ? '' : 'select-none'
              }`}
            >
              {course.name}
            </span>
          </div>

          <button
            type="button"
            onClick={onShare}
            aria-label="Share course"
            className={`pointer-events-auto w-9 h-9 rounded-full inline-flex items-center justify-center shrink-0 transition-all duration-200 cursor-pointer ${
              headerRevealed
                ? 'bg-transparent text-slate-900 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high'
                : 'bg-black/55 text-white backdrop-blur-sm hover:bg-black/75 shadow-sm'
            }`}
          >
            <Share className="w-[17px] h-[17px]" />
          </button>
        </div>
      </header>

      {/* 1. Edge-to-edge 2:1 Course Thumbnail (touches very top edge behind transparent header) */}
      <div
        ref={bannerRef}
        className="relative w-full aspect-[2/1] bg-slate-200 dark:bg-surface-lowest overflow-hidden"
      >
        {course.thumbnailUrl && !thumbFailed ? (
          <>
            {!thumbLoaded && (
              <div aria-hidden="true" className="shimmer absolute inset-0 w-full h-full" />
            )}
            <img
              src={course.thumbnailUrl}
              alt={course.name}
              referrerPolicy="no-referrer"
              onLoad={() => setThumbLoaded(true)}
              onError={() => setThumbFailed(true)}
              className={`w-full h-full object-cover transition-opacity duration-300 ${
                thumbLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </>
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-outline">
            <BookOpen className="w-12 h-12" />
          </div>
        )}
      </div>

      {/* Main content */}
      <div className="w-full px-4">
        {/* 2. Centered Validity Badge & Course Name (no offer banner) */}
        <div className="mt-4 text-center space-y-2">
          <span className="inline-flex items-center px-3 py-0.5 rounded-[6px] border border-slate-300/80 dark:border-outline-variant bg-slate-100 dark:bg-surface-high text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-700 dark:text-on-surface-variant tabular-nums">
            {validityLabel}
          </span>
          <h1 className="font-display text-[21px] sm:text-[25px] font-extrabold tracking-[-0.02em] text-slate-900 dark:text-on-surface leading-tight">
            {course.name}
          </h1>
        </div>

        {/* 3. Course Details Card */}
        <section className="mt-4 p-4 sm:p-5 rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant/60 space-y-3">
          {/* Compact 3-teacher avatar strip with seamless one-direction continuous scroll if > 3 */}
          {teachers.length > 0 && (
            <div className="flex items-center gap-2.5 pb-1">
              <div
                data-paused={stripPaused ? 'true' : undefined}
                onMouseEnter={() => setStripPaused(true)}
                onMouseLeave={() => setStripPaused(false)}
                onTouchStart={() => setStripPaused(true)}
                onTouchEnd={() => setStripPaused(false)}
                style={{
                  maxWidth: shouldAutoScrollTeachers
                    ? `${MINI_STRIP_VIEWPORT_PX}px`
                    : undefined,
                  ['--teacher-marquee-duration' as string]: `${marqueeDurationSec}s`,
                }}
                className={`teacher-strip-viewport overflow-hidden shrink-0 ${
                  shouldAutoScrollTeachers ? 'w-[100px]' : ''
                }`}
                aria-label="Course teachers"
              >
                {shouldAutoScrollTeachers ? (
                  <div className="teacher-strip-track">
                    {teachers.map((tch) => renderMiniTeacherAvatar(tch, `a-${tch.id}`))}
                    {teachers.map((tch) => renderMiniTeacherAvatar(tch, `b-${tch.id}`))}
                  </div>
                ) : (
                  <div className="flex items-center">
                    {teachers.map((tch) => renderMiniTeacherAvatar(tch, `s-${tch.id}`))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={jumpToTeachers}
                className="inline-flex items-center gap-1 text-[13.5px] font-semibold text-slate-900 dark:text-on-surface hover:text-[var(--brand-text)] underline underline-offset-4 decoration-slate-400 dark:decoration-on-surface-variant/60 hover:decoration-[var(--brand-primary)] transition-colors cursor-pointer whitespace-nowrap min-w-0"
              >
                <span className="truncate">
                  {teachers.length === 1
                    ? 'View teacher'
                    : `View all ${teachers.length} teachers`}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          )}

          {/* Metadata rows */}
          <div className="space-y-2.5 text-[13.5px] text-slate-800 dark:text-on-surface">
            {categoryOrSubLabel && (
              <div className="flex items-center gap-2.5">
                <BookOpen className="w-[17px] h-[17px] text-slate-600 dark:text-on-surface-variant shrink-0" />
                <span className="font-medium leading-snug">{categoryOrSubLabel}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <Calendar className="w-[17px] h-[17px] text-slate-600 dark:text-on-surface-variant shrink-0" />
              <span className="font-medium leading-snug tabular-nums">
                {batchStatus ? batchStatus.combinedLabel : 'Available Now'}
              </span>
            </div>

            {endDateLabel && (
              <div className="flex items-center gap-2.5">
                <Calendar className="w-[17px] h-[17px] text-slate-600 dark:text-on-surface-variant shrink-0" />
                <span className="font-medium leading-snug tabular-nums">
                  Classes End On {endDateLabel}
                </span>
              </div>
            )}
          </div>
        </section>

        {/* 4. Full-width Overview & Teachers Tabs with smooth sliding underline indicator */}
        <div
          ref={tabsSectionRef}
          role="tablist"
          aria-label="Course details sections"
          className="mt-5 -mx-4 px-4 relative border-b border-slate-200 dark:border-outline-variant/60 flex items-center gap-8 scroll-mt-16"
        >
          <button
            ref={overviewTabRef}
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            onClick={() => setActiveTab('overview')}
            className={`pb-3 text-[15px] font-bold transition-colors duration-200 cursor-pointer ${
              activeTab === 'overview'
                ? 'text-slate-900 dark:text-on-surface'
                : 'text-slate-500 dark:text-outline hover:text-slate-800 dark:hover:text-on-surface-variant'
            }`}
          >
            Overview
          </button>

          <button
            ref={teachersTabRef}
            type="button"
            role="tab"
            aria-selected={activeTab === 'teachers'}
            onClick={() => setActiveTab('teachers')}
            className={`pb-3 text-[15px] font-bold transition-colors duration-200 cursor-pointer ${
              activeTab === 'teachers'
                ? 'text-slate-900 dark:text-on-surface'
                : 'text-slate-500 dark:text-outline hover:text-slate-800 dark:hover:text-on-surface-variant'
            }`}
          >
            Teachers
          </button>

          {/* Animated sliding underline indicator */}
          {indicatorStyle.width > 0 && (
            <span
              aria-hidden="true"
              style={{
                transform: `translate3d(${indicatorStyle.left}px, 0, 0)`,
                width: `${indicatorStyle.width}px`,
              }}
              className="absolute bottom-[-1px] left-0 h-[2.5px] rounded-full bg-[var(--brand-primary)] transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] pointer-events-none"
            />
          )}
        </div>

        {/* 5. Tab Panels */}
        <div key={activeTab} className="mt-5 animate-surface-enter">
          {activeTab === 'overview' ? (
            <div className="space-y-7">
              {/* Description */}
              <section className="space-y-3">
                <h2 className="font-display text-[19px] font-bold tracking-[-0.015em] text-slate-900 dark:text-on-surface">
                  Description
                </h2>
                <RichCourseDescription
                  html={course.description}
                  emptyFallback="Complete structured learning batch with subjects, chapters, and MCQ practice tests. Your validity countdown starts from the day you enroll."
                />
                <p className="text-xs text-slate-500 dark:text-outline pt-1">
                  Validity countdown begins on the date you enroll.
                </p>
              </section>

              {/* Smooth Collapsible FAQ Accordion */}
              {Array.isArray(course.faqs) && course.faqs.length > 0 && (
                <section className="space-y-3">
                  <h2 className="font-display text-[19px] font-bold tracking-[-0.015em] text-slate-900 dark:text-on-surface">
                    Frequently Asked Questions
                  </h2>
                  <div className="space-y-2.5">
                    {course.faqs.map((faq) => {
                      const expanded = openFaqId === faq.id;
                      return (
                        <div
                          key={faq.id}
                          className="rounded-[12px] overflow-hidden border border-slate-200/90 dark:border-outline-variant/60 bg-white dark:bg-surface-container transition-colors"
                        >
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() => onToggleFaq(expanded ? null : faq.id)}
                            className={`w-full px-4 py-3.5 text-left flex items-center justify-between gap-3 transition-colors duration-200 cursor-pointer ${
                              expanded
                                ? 'bg-slate-50 dark:bg-surface-high/60'
                                : 'hover:bg-slate-50/80 dark:hover:bg-surface-high/40'
                            }`}
                          >
                            <span className="text-[14px] font-semibold text-slate-900 dark:text-on-surface leading-snug">
                              {faq.question}
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 shrink-0 text-slate-500 dark:text-outline transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                expanded ? 'rotate-180 text-[var(--brand-text)]' : ''
                              }`}
                            />
                          </button>

                          <div
                            aria-hidden={!expanded}
                            className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                              expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                            }`}
                          >
                            <div className="overflow-hidden">
                              <div className="px-4 py-3.5 text-[13.5px] text-slate-600 dark:text-on-surface-variant leading-relaxed whitespace-pre-line border-t border-slate-200/70 dark:border-outline-variant/40 bg-white dark:bg-surface-lowest/50">
                                {faq.answer}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          ) : teachers.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <GraduationCap className="w-8 h-8 mx-auto text-slate-400 dark:text-outline" />
              <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                Faculty details coming soon
              </p>
              <p className="text-xs text-slate-500 dark:text-outline">
                Assigned teachers for this course will appear here once published.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {teachers.map((tch) => {
                const colors = resolveTeacherColors(tch);
                return (
                  <button
                    key={tch.id}
                    type="button"
                    onClick={() => setSelectedTeacher(tch)}
                    className="w-full rounded-[16px] border border-slate-200 dark:border-outline-variant/60 bg-white dark:bg-surface-container hover:border-[var(--brand-primary)]/70 overflow-hidden flex items-stretch text-left transition-all active:scale-[0.99] cursor-pointer shadow-xs"
                  >
                    {/* Left portrait ONLY gets admin-selected teacher background color */}
                    <div
                      style={{
                        ['--tint-light' as string]: colors.bgLight,
                        ['--tint-dark' as string]: colors.bgDark,
                        ['--tint-border-light' as string]: colors.borderLight,
                        ['--tint-border-dark' as string]: colors.borderDark,
                      }}
                      className="theme-tint-surface relative w-[112px] sm:w-[132px] min-h-[132px] sm:min-h-[144px] shrink-0 overflow-hidden border-r flex items-center justify-center"
                    >
                      {tch.avatarUrl ? (
                        <img
                          src={tch.avatarUrl}
                          alt={tch.fullName}
                          className="absolute inset-0 w-full h-full object-cover object-top"
                        />
                      ) : (
                        <span className="font-display text-2xl font-bold text-slate-700 dark:text-white/90">
                          {getTeacherInitials(tch.fullName)}
                        </span>
                      )}

                      {tch.experience?.trim() && (
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/60 to-transparent pt-6 pb-2 px-2">
                          <p className="text-[10.5px] sm:text-[11px] font-bold text-white leading-tight line-clamp-2 text-center">
                            {tch.experience.trim()}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Right side: Theme card surface with Name + Description */}
                    <div className="flex-1 min-w-0 p-3.5 sm:p-4 flex flex-col justify-center gap-1.5">
                      <h3 className="font-display text-[15px] sm:text-[16px] font-bold text-slate-900 dark:text-on-surface leading-snug">
                        {tch.fullName}
                      </h3>
                      {tch.shortDescription?.trim() ? (
                        <p className="text-xs sm:text-[13px] text-slate-600 dark:text-on-surface-variant leading-relaxed line-clamp-3">
                          {tch.shortDescription.trim()}
                        </p>
                      ) : tch.experience?.trim() ? (
                        <p className="text-xs text-slate-500 dark:text-outline leading-relaxed line-clamp-2">
                          {tch.experience.trim()}
                        </p>
                      ) : null}
                      <span className="mt-0.5 inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-[var(--brand-text)]">
                        View profile <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 6. Teacher Profile Bottom-Sheet Overlay rendered in document.body portal so it ALWAYS anchors to viewport bottom & hides the bottom bar */}
      {selectedTeacher &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const colors = resolveTeacherColors(selectedTeacher);
            return (
              <div
                role="dialog"
                aria-modal="true"
                aria-label={`About ${selectedTeacher.fullName}`}
                onClick={() => setSelectedTeacher(null)}
                className="fixed inset-0 z-[100] bg-black/65 backdrop-blur-[2px] flex flex-col justify-end items-center animate-teacher-backdrop-in"
              >
                {/* Floating centered X close button positioned just above the sheet */}
                <div className="mb-3 flex items-center justify-center shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedTeacher(null);
                    }}
                    aria-label="Close teacher details"
                    className="w-11 h-11 rounded-full bg-white dark:bg-surface-high text-slate-900 dark:text-on-surface border border-slate-200 dark:border-outline-variant shadow-xl inline-flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Bottom sheet sliding up from the bottom edge of the viewport */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-[430px] max-h-[82vh] rounded-t-[24px] bg-white dark:bg-surface-container border-t border-x border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden flex flex-col animate-teacher-sheet-up"
                >
                  {/* Top portrait frame filled edge-to-edge with the teacher's admin-selected background color */}
                  <div
                    style={{
                      ['--tint-light' as string]: colors.bgLight,
                      ['--tint-dark' as string]: colors.bgDark,
                      ['--tint-border-light' as string]: colors.borderLight,
                      ['--tint-border-dark' as string]: colors.borderDark,
                    }}
                    className="theme-tint-surface w-full h-[260px] sm:h-[300px] border-b flex items-end justify-center overflow-hidden shrink-0"
                  >
                    {selectedTeacher.avatarUrl ? (
                      <img
                        src={selectedTeacher.avatarUrl}
                        alt={selectedTeacher.fullName}
                        className="h-full w-auto max-w-full object-contain object-bottom"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <span className="font-display text-5xl font-bold text-slate-700 dark:text-white/90">
                          {getTeacherInitials(selectedTeacher.fullName)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Theme-matched teacher details */}
                  <div className="p-5 sm:p-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] overflow-y-auto space-y-4">
                    <h2 className="font-display text-xl font-extrabold text-center text-slate-900 dark:text-on-surface tracking-[-0.015em]">
                      {selectedTeacher.fullName}
                    </h2>

                    <div className="space-y-3">
                      <h3 className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface">
                        About the teacher
                      </h3>

                      {selectedTeacher.experience?.trim() && (
                        <div className="flex items-start gap-3 text-sm text-slate-700 dark:text-on-surface-variant">
                          <Star className="w-[18px] h-[18px] text-slate-500 dark:text-outline shrink-0 mt-0.5" />
                          <span className="font-medium leading-snug">
                            {selectedTeacher.experience.trim()}
                          </span>
                        </div>
                      )}

                      {selectedTeacher.shortDescription?.trim() && (
                        <div className="flex items-start gap-3 text-sm text-slate-700 dark:text-on-surface-variant">
                          <GraduationCap className="w-[18px] h-[18px] text-slate-500 dark:text-outline shrink-0 mt-0.5" />
                          <p className="leading-relaxed whitespace-pre-line">
                            {selectedTeacher.shortDescription.trim()}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })(),
          document.body,
        )}
    </div>
  );
}
