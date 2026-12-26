import { useEffect, useRef, useState } from 'react';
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
}

const MINI_AVATAR_PX = 36;
const MINI_AVATAR_GAP_PX = 6;
const MINI_AVATAR_STEP_PX = MINI_AVATAR_PX + MINI_AVATAR_GAP_PX;
const VISIBLE_TEACHER_COUNT = 3;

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
}: CourseDetailsPageProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'teachers'>('overview');
  const [selectedTeacher, setSelectedTeacher] = useState<CourseTeacherPublic | null>(null);
  const [headerSolid, setHeaderSolid] = useState(false);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);

  const bannerRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const scrollIndexRef = useRef(0);

  const teachers = Array.isArray(course.teachers) ? course.teachers : [];
  const shouldAutoScrollTeachers = teachers.length > VISIBLE_TEACHER_COUNT;

  // Reset local UI state when switching courses
  useEffect(() => {
    setActiveTab('overview');
    setSelectedTeacher(null);
    scrollIndexRef.current = 0;
    if (stripRef.current) stripRef.current.scrollLeft = 0;
  }, [course.id]);

  // Scroll-reactive header transition (floating pills over banner -> solid bar with title)
  useEffect(() => {
    const updateHeader = () => {
      const bannerHeight = bannerRef.current?.offsetHeight ?? 200;
      const threshold = Math.max(88, bannerHeight - 60);
      setHeaderSolid(window.scrollY >= threshold);
    };
    updateHeader();
    window.addEventListener('scroll', updateHeader, { passive: true });
    window.addEventListener('resize', updateHeader, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateHeader);
      window.removeEventListener('resize', updateHeader);
    };
  }, [course.id]);

  // Auto-scroll teachers strip 1-by-1 when more than 3 teachers exist
  useEffect(() => {
    if (!shouldAutoScrollTeachers || autoScrollPaused) return;
    if (typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const maxIndex = teachers.length - VISIBLE_TEACHER_COUNT;
    const timer = window.setInterval(() => {
      const el = stripRef.current;
      if (!el) return;
      const next = scrollIndexRef.current >= maxIndex ? 0 : scrollIndexRef.current + 1;
      scrollIndexRef.current = next;
      el.scrollTo({
        left: next * MINI_AVATAR_STEP_PX,
        behavior: 'smooth',
      });
    }, 2200);

    return () => window.clearInterval(timer);
  }, [shouldAutoScrollTeachers, autoScrollPaused, teachers.length]);

  // Close teacher overlay on Escape key
  useEffect(() => {
    if (!selectedTeacher) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedTeacher(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTeacher]);

  const batchStatus = getCourseBatchStatus(course.startDate, course.createdAt, clockNowMs);
  const endDateLabel = formatCourseEndDateLabel(course.endDate);
  const validityLabel = formatValidityLabel(course.validityDays, 'short');
  const categoryOrSubLabel = course.subcategoryName || course.categoryName || '';
  const hasOfferBanner = Boolean(
    course.offerBannerHeading?.trim() || course.offerBannerSubheading?.trim(),
  );

  const jumpToTeachers = () => {
    setActiveTab('teachers');
    window.requestAnimationFrame(() => {
      tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="w-full pb-8 animate-surface-enter">
      {/* Scroll-reactive Header (before: floating circular icons over banner; after: solid theme bar with title) */}
      <header
        className={`fixed top-0 inset-x-0 z-30 transition-all duration-200 ${
          headerSolid
            ? 'bg-white/95 dark:bg-surface-lowest/95 border-b border-slate-200 dark:border-outline-variant backdrop-blur-md shadow-xs'
            : 'bg-transparent border-b border-transparent pointer-events-none'
        }`}
      >
        <div className="max-w-3xl mx-auto h-14 px-3.5 sm:px-4 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Go back"
                className={`pointer-events-auto w-9 h-9 rounded-full inline-flex items-center justify-center shrink-0 transition-all duration-200 cursor-pointer ${
                  headerSolid
                    ? 'bg-transparent text-slate-900 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high'
                    : 'bg-black/70 text-white backdrop-blur-sm hover:bg-black/85'
                }`}
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <span
              className={`font-display text-[15px] sm:text-[16px] font-bold tracking-[-0.01em] text-slate-900 dark:text-on-surface truncate transition-opacity duration-200 ${
                headerSolid ? 'opacity-100' : 'opacity-0 select-none'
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
              headerSolid
                ? 'bg-transparent text-slate-900 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high'
                : 'bg-black/70 text-white backdrop-blur-sm hover:bg-black/85'
            }`}
          >
            <Share className="w-[18px] h-[18px]" />
          </button>
        </div>
      </header>

      {/* 1. Full-width Course Thumbnail touching top edge */}
      <div
        ref={bannerRef}
        className="w-full max-w-3xl mx-auto aspect-[16/9] bg-slate-200 dark:bg-surface-lowest overflow-hidden"
      >
        {course.thumbnailUrl ? (
          <img
            src={course.thumbnailUrl}
            alt={course.name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-outline">
            <BookOpen className="w-12 h-12" />
          </div>
        )}
      </div>

      {/* Main content container (no nested box-in-box styling) */}
      <div className="max-w-3xl mx-auto px-4">
        {/* Optional Offer Strip */}
        {hasOfferBanner && (
          <div className="mt-3 rounded-[10px] bg-[#FFF1E6] dark:bg-[#FCEADB] px-3 py-2 flex items-center gap-2 min-w-0">
            {course.offerBannerHeading?.trim() && (
              <span className="shrink-0 px-2 py-0.5 rounded-[5px] bg-[#EA5E13] text-white text-[11px] font-bold leading-tight whitespace-nowrap">
                {course.offerBannerHeading.trim()}
              </span>
            )}
            {course.offerBannerSubheading?.trim() && (
              <span className="text-[12.5px] font-semibold text-[#231912] leading-snug">
                {course.offerBannerSubheading.trim()}
              </span>
            )}
          </div>
        )}

        {/* 2. Centered Validity Badge & Course Name */}
        <div className="mt-4 text-center space-y-2">
          <span className="inline-flex items-center px-3 py-0.5 rounded-[6px] border border-slate-300/80 dark:border-outline-variant bg-slate-100 dark:bg-surface-high text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-700 dark:text-on-surface-variant tabular-nums">
            {validityLabel}
          </span>
          <h1 className="font-display text-[21px] sm:text-[25px] font-extrabold tracking-[-0.02em] text-slate-900 dark:text-on-surface leading-tight">
            {course.name}
          </h1>
        </div>

        {/* 3. Theme-Matched Flat Course Summary Card */}
        <section className="mt-4 p-4 sm:p-5 rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant/60 space-y-3">
          {/* Teachers mini strip: smaller 36x36 portraits, strictly 3 in frame, auto-scrolls 1-by-1 if > 3 */}
          {teachers.length > 0 && (
            <div className="flex items-center gap-2.5 pb-1">
              <div
                ref={stripRef}
                onMouseEnter={() => setAutoScrollPaused(true)}
                onMouseLeave={() => setAutoScrollPaused(false)}
                onTouchStart={() => setAutoScrollPaused(true)}
                onTouchEnd={() => setAutoScrollPaused(false)}
                style={
                  shouldAutoScrollTeachers
                    ? { maxWidth: `${VISIBLE_TEACHER_COUNT * MINI_AVATAR_PX + (VISIBLE_TEACHER_COUNT - 1) * MINI_AVATAR_GAP_PX}px` }
                    : undefined
                }
                className={`flex items-center gap-[6px] shrink-0 ${
                  shouldAutoScrollTeachers
                    ? 'overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
                    : ''
                }`}
                aria-label="Course teachers"
              >
                {teachers.map((tch) => {
                  const colors = resolveTeacherColors(tch);
                  return (
                    <button
                      key={tch.id}
                      type="button"
                      onClick={() => setSelectedTeacher(tch)}
                      title={tch.fullName}
                      style={{
                        width: `${MINI_AVATAR_PX}px`,
                        height: `${MINI_AVATAR_PX}px`,
                        ['--tint-light' as string]: colors.bgLight,
                        ['--tint-dark' as string]: colors.bgDark,
                        ['--tint-border-light' as string]: colors.borderLight,
                        ['--tint-border-dark' as string]: colors.borderDark,
                      }}
                      className="theme-tint-surface rounded-[8px] border overflow-hidden shrink-0 snap-start flex items-center justify-center cursor-pointer hover:brightness-95 transition-all"
                    >
                      {tch.avatarUrl ? (
                        <img
                          src={tch.avatarUrl}
                          alt={tch.fullName}
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <span className="font-display text-[10px] font-bold text-slate-700 dark:text-white/90">
                          {getTeacherInitials(tch.fullName)}
                        </span>
                      )}
                    </button>
                  );
                })}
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

        {/* 4. Flush Tabs: Overview / Teachers */}
        <div
          ref={tabsRef}
          role="tablist"
          aria-label="Course details sections"
          className="mt-5 border-b border-slate-200 dark:border-outline-variant/60 flex items-center gap-6 scroll-mt-16"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            onClick={() => setActiveTab('overview')}
            className={`pb-2.5 text-[14.5px] font-bold border-b-[2.5px] -mb-[1px] transition-colors cursor-pointer ${
              activeTab === 'overview'
                ? 'border-[var(--brand-primary)] text-slate-900 dark:text-on-surface'
                : 'border-transparent text-slate-500 dark:text-outline hover:text-slate-800 dark:hover:text-on-surface-variant'
            }`}
          >
            Overview
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'teachers'}
            onClick={() => setActiveTab('teachers')}
            className={`pb-2.5 text-[14.5px] font-bold border-b-[2.5px] -mb-[1px] transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              activeTab === 'teachers'
                ? 'border-[var(--brand-primary)] text-slate-900 dark:text-on-surface'
                : 'border-transparent text-slate-500 dark:text-outline hover:text-slate-800 dark:hover:text-on-surface-variant'
            }`}
          >
            <span>Teachers</span>
            {teachers.length > 0 && (
              <span className="text-[11px] font-semibold tabular-nums text-slate-500 dark:text-outline">
                ({teachers.length})
              </span>
            )}
          </button>
        </div>

        {/* 5. Tab Panels — directly on page background (no container inside container) */}
        <div className="mt-5">
          {activeTab === 'overview' ? (
            <div className="space-y-7">
              {/* Description (replaces "Select a Plan", rendered directly with NO card wrapper) */}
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

              {/* Frequently Asked Questions — standalone separated accordion cards (matches g_8b017969.jpg) */}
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
                          className="rounded-[12px] overflow-hidden border border-slate-200/90 dark:border-outline-variant/60 bg-white dark:bg-surface-container"
                        >
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() => onToggleFaq(expanded ? null : faq.id)}
                            className={`w-full px-4 py-3.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                              expanded
                                ? 'bg-slate-50 dark:bg-surface-high/60'
                                : 'hover:bg-slate-50/80 dark:hover:bg-surface-high/40'
                            }`}
                          >
                            <span className="text-[14px] font-semibold text-slate-900 dark:text-on-surface leading-snug">
                              {faq.question}
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 shrink-0 text-slate-500 dark:text-outline transition-transform duration-200 ${
                                expanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                          {expanded && (
                            <div className="px-4 py-3.5 text-[13.5px] text-slate-600 dark:text-on-surface-variant leading-relaxed whitespace-pre-line border-t border-slate-200/70 dark:border-outline-variant/40 bg-white dark:bg-surface-lowest/50">
                              {faq.answer}
                            </div>
                          )}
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
                    className="w-full rounded-[16px] border border-slate-200 dark:border-outline-variant/60 bg-white dark:bg-surface-container hover:border-[var(--brand-primary)]/70 overflow-hidden flex items-stretch text-left transition-all active:scale-[0.99] cursor-pointer"
                  >
                    {/* Left portrait with remembered background color + bottom experience overlay */}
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

                    {/* Right side: Name + Description */}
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

      {/* 6. Teacher Detail Bottom-Sheet Overlay (matches reference screenshot 00_77d72d6a.jpg) */}
      {selectedTeacher && (() => {
        const colors = resolveTeacherColors(selectedTeacher);
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`About ${selectedTeacher.fullName}`}
            onClick={() => setSelectedTeacher(null)}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex flex-col justify-end items-center"
          >
            {/* Floating centered X close button OUTSIDE the sheet */}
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

            {/* Bottom sheet container */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[82vh] rounded-t-[24px] bg-white dark:bg-surface-container border-t border-x border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden flex flex-col animate-surface-enter"
            >
              {/* Top portrait showcase with teacher's remembered background color */}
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

              {/* Details section */}
              <div className="p-5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] overflow-y-auto space-y-4">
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
      })()}
    </div>
  );
}
