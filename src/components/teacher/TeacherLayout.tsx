import { useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  BookOpen,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Radio,
  Sun,
  UserCircle,
  X,
} from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { resolveTeacherColors } from '../../utils/teacherColors';
import type { PublicBrandInfo, TeacherPublicInfo } from '../../shared/types';
import type { TeacherRouteSection } from '../../utils/appRoutes';

export type TeacherNavSection = Exclude<TeacherRouteSection, 'login' | 'reset_password'>;

export const TEACHER_NAV_ITEMS: Array<{
  id: TeacherNavSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'courses', label: 'Assigned Courses', icon: BookOpen },
  { id: 'live_classes', label: 'Live Classes', icon: Radio },
  { id: 'announcements', label: 'Announcements', icon: Megaphone },
  { id: 'profile', label: 'My Profile', icon: UserCircle },
];

export interface TeacherHeaderOverride {
  parent?: string;
  title: string;
  onBack?: () => void;
  actions?: ReactNode;
}

interface TeacherLayoutProps {
  brand: PublicBrandInfo;
  teacher: TeacherPublicInfo;
  active: TeacherNavSection;
  onSelect: (section: TeacherNavSection) => void;
  onSignOut: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  headerOverride?: TeacherHeaderOverride | null;
  children: ReactNode;
}

export function TeacherLayout({
  brand,
  teacher,
  active,
  onSelect,
  onSignOut,
  theme,
  onToggleTheme,
  headerOverride,
  children,
}: TeacherLayoutProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const currentLabel = TEACHER_NAV_ITEMS.find((i) => i.id === active)?.label || 'Overview';

  const initials =
    teacher.fullName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'T';

  const navContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-outline-variant shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandLogo
            name={brand.platformName}
            logoUrl={brand.logoUrl}
            logoUrlLight={brand.logoUrlLight}
            logoUrlDark={brand.logoUrlDark}
            size="sm"
          />
          <div className="min-w-0">
            <span className="block font-display text-sm font-bold tracking-tight text-slate-900 dark:text-on-surface truncate">
              {brand.platformName}
            </span>
            <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--brand-text)]">
              Teacher Portal
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 rounded-[10px] text-slate-500 hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav aria-label="Teacher navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        {TEACHER_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === active;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                setDrawerOpen(false);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-[13px] font-semibold rounded-[12px] transition-colors text-left whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                  : 'text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high hover:text-slate-900 dark:hover:text-on-surface'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-outline-variant shrink-0">
        <div className="flex items-center gap-2.5 px-2 py-1.5">
          {(() => {
            const avatarColors = resolveTeacherColors(teacher);
            return (
              <div
                style={{
                  ['--tint-light' as string]: avatarColors.bgLight,
                  ['--tint-dark' as string]: avatarColors.bgDark,
                  ['--tint-border-light' as string]: avatarColors.borderLight,
                  ['--tint-border-dark' as string]: avatarColors.borderDark,
                }}
                className="theme-tint-surface w-9 aspect-[375/485] rounded-[8px] overflow-hidden border shrink-0 flex items-center justify-center"
              >
                {teacher.avatarUrl ? (
                  <img src={teacher.avatarUrl} alt={teacher.fullName} className="w-full h-full object-cover object-top" />
                ) : (
                  <span className="text-xs font-bold text-slate-700 dark:text-white/90">{initials}</span>
                )}
              </div>
            );
          })()}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-on-surface truncate">{teacher.fullName}</p>
            <p className="text-[11.5px] text-slate-500 dark:text-outline truncate">{teacher.email}</p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            className="p-1.5 rounded-[10px] text-slate-500 hover:text-red-700 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex">
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-low sticky top-0 h-screen">
        {navContent}
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#02101A]/75 backdrop-blur-xs" onClick={() => setDrawerOpen(false)} />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-white dark:bg-surface-low border-r border-slate-200 dark:border-outline-variant h-full animate-surface-enter">
            {navContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 sticky top-0 z-30 bg-white/95 dark:bg-surface-low/95 backdrop-blur-md border-b border-slate-200 dark:border-outline-variant px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {headerOverride?.onBack ? (
              <button
                type="button"
                onClick={headerOverride.onBack}
                aria-label="Go back"
                className="p-2 -ml-2 rounded-[10px] text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 -ml-2 rounded-[10px] text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-500 dark:text-outline truncate">
                {headerOverride?.parent || 'Teacher'}
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-outline-variant">/</span>
              <h1 className="font-display font-bold text-slate-900 dark:text-on-surface truncate">
                {headerOverride?.title || currentLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerOverride?.actions}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle color theme"
              className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1200px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
