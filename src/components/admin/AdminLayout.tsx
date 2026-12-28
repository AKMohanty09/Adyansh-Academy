import { useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  Users,
  BookOpen,
  Radio,
  CreditCard,
  FolderTree,
  GraduationCap,
  Tag,
  MessageSquare,
  Megaphone,
  Bell,
  Bot,
  Settings,
  UserCog,
  Menu,
  X,
  LogOut,
  ArrowLeft,
} from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import type { PublicBrandInfo } from '../../shared/types';

export interface AdminHeaderOverride {
  parent?: string;
  title: string;
  onBack?: () => void;
  actions?: ReactNode;
}

export type AdminSection =
  | 'dashboard'
  | 'categories'
  | 'teachers'
  | 'students'
  | 'courses'
  | 'live_classes'
  | 'payments'
  | 'coupons'
  | 'communities'
  | 'announcements'
  | 'notifications'
  | 'bot_settings'
  | 'settings'
  | 'profile';

export const ADMIN_NAV_ITEMS: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'categories', label: 'Category Management', icon: FolderTree },
  { id: 'teachers', label: 'Teacher Management', icon: GraduationCap },
  { id: 'students', label: 'Student Management', icon: Users },
  { id: 'courses', label: 'Course Management', icon: BookOpen },
  { id: 'live_classes', label: 'Live Classes', icon: Radio },
  { id: 'payments', label: 'Payment Management', icon: CreditCard },
  { id: 'coupons', label: 'Coupons & Discounts', icon: Tag },
  { id: 'communities', label: 'Telegram Groups', icon: MessageSquare },
  { id: 'announcements', label: 'Announcements', icon: Megaphone },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'bot_settings', label: 'Telegram Bot Settings', icon: Bot },
  { id: 'settings', label: 'General Settings', icon: Settings },
  { id: 'profile', label: 'Admin Profile', icon: UserCog },
];

interface AdminLayoutProps {
  brand: PublicBrandInfo;
  active: AdminSection;
  onSelect: (section: AdminSection) => void;
  admin: { name: string; email: string; role: string; avatarUrl: string };
  onSignOut: () => void;
  headerOverride?: AdminHeaderOverride | null;
  drawerOpen?: boolean;
  onDrawerOpenChange?: (open: boolean) => void;
  children: ReactNode;
}

export function AdminLayout({
  brand,
  active,
  onSelect,
  admin,
  onSignOut,
  headerOverride,
  drawerOpen: controlledDrawerOpen,
  onDrawerOpenChange,
  children,
}: AdminLayoutProps) {
  const [internalDrawerOpen, setInternalDrawerOpen] = useState(false);
  const drawerOpen = controlledDrawerOpen ?? internalDrawerOpen;
  const setDrawerOpen = (open: boolean) => {
    if (onDrawerOpenChange) {
      onDrawerOpenChange(open);
    } else {
      setInternalDrawerOpen(open);
    }
  };
  const currentLabel = ADMIN_NAV_ITEMS.find((i) => i.id === active)?.label || 'Dashboard';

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
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-on-surface truncate">
            {brand.platformName}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 rounded-[10px] text-slate-500 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0 transition-colors duration-[120ms]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav aria-label="Admin navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        {ADMIN_NAV_ITEMS.map((item) => {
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
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-[13px] font-semibold rounded-[12px] transition-colors duration-[120ms] text-left whitespace-nowrap ${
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
          <div className="w-8 h-8 rounded-full overflow-hidden bg-slate-200 dark:bg-surface-high border border-slate-200 dark:border-outline-variant shrink-0">
            <img
              src={admin.avatarUrl || '/src/assets/images/admin_avatar_1797940113430.jpg'}
              alt={admin.name}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-on-surface truncate">{admin.name}</p>
            <p className="text-[11px] text-slate-500 dark:text-outline truncate">{admin.role}</p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            className="p-1.5 rounded-[10px] text-slate-500 dark:text-outline hover:text-red-700 dark:hover:text-error hover:bg-slate-100 dark:hover:bg-surface-high transition-colors duration-[120ms]"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-low sticky top-0 h-screen">
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#02101A]/75 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-white dark:bg-surface-low border-r border-slate-200 dark:border-outline-variant h-full animate-surface-enter">
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 sticky top-0 z-30 bg-white/95 dark:bg-surface-low/95 backdrop-blur-md border-b border-slate-200 dark:border-outline-variant px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {headerOverride?.onBack ? (
              <button
                type="button"
                onClick={headerOverride.onBack}
                aria-label={headerOverride.parent ? `Back to ${headerOverride.parent}` : 'Go back'}
                className="p-2 -ml-2 rounded-[10px] text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high hover:text-slate-900 dark:hover:text-on-surface shrink-0 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 -ml-2 rounded-[10px] text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
            <div className="flex items-center gap-2 text-sm min-w-0">
              {headerOverride?.parent ? (
                <>
                  <span className="hidden sm:inline text-slate-500 dark:text-outline truncate max-w-[200px]">
                    {headerOverride.parent}
                  </span>
                  <span className="hidden sm:inline text-slate-300 dark:text-outline-variant">/</span>
                </>
              ) : (
                <>
                  <span className="hidden sm:inline text-slate-500 dark:text-outline">Admin</span>
                  <span className="hidden sm:inline text-slate-300 dark:text-outline-variant">/</span>
                </>
              )}
              <h1 className="font-display font-bold text-slate-900 dark:text-on-surface truncate">
                {headerOverride?.title || currentLabel}
              </h1>
            </div>
          </div>

          {headerOverride?.actions && (
            <div className="flex items-center gap-2 shrink-0">
              {headerOverride.actions}
            </div>
          )}
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1200px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
