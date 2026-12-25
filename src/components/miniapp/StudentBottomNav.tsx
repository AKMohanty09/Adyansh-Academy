import { BookOpen, Home, User } from 'lucide-react';

export type StudentNavTab = 'courses' | 'home' | 'profile';

interface StudentBottomNavProps {
  activeTab: StudentNavTab;
  onSelect: (tab: StudentNavTab) => void;
  enrolledCount?: number;
}

const NAV_ITEMS: Array<{
  id: StudentNavTab;
  label: string;
  icon: typeof Home;
}> = [
  { id: 'courses', label: 'My Courses', icon: BookOpen },
  { id: 'home', label: 'Home', icon: Home },
  { id: 'profile', label: 'Account', icon: User },
];

function triggerSelectionHaptic() {
  try {
    const tg = (
      window as unknown as {
        Telegram?: {
          WebApp?: {
            HapticFeedback?: { selectionChanged?: () => void };
          };
        };
      }
    ).Telegram?.WebApp;
    tg?.HapticFeedback?.selectionChanged?.();
  } catch {
    // Silent fallback outside Telegram
  }
}

export function StudentBottomNav({
  activeTab,
  onSelect,
  enrolledCount = 0,
}: StudentBottomNavProps) {
  const activeIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => item.id === activeTab),
  );

  const handleSelect = (id: StudentNavTab) => {
    if (id !== activeTab) {
      triggerSelectionHaptic();
    }
    onSelect(id);
  };

  return (
    <div
      aria-hidden="false"
      className="md:hidden fixed inset-x-0 bottom-0 z-40 pointer-events-none px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-5"
    >
      {/* Subtle bottom gradient fade so content glides seamlessly behind the dock */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-50/90 via-slate-50/45 to-transparent dark:from-surface/95 dark:via-surface/55 dark:to-transparent"
      />

      <nav
        aria-label="Student navigation"
        className="pointer-events-auto relative mx-auto max-w-[380px] rounded-[24px] p-1.5 border border-slate-200/90 dark:border-white/10 bg-white/88 dark:bg-[#0E1D28]/88 backdrop-blur-xl shadow-[0_14px_38px_-12px_rgba(5,21,31,0.22),0_2px_6px_rgba(5,21,31,0.06)] dark:shadow-[0_18px_46px_-10px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.08)]"
      >
        <div className="relative grid grid-cols-3 h-[58px]">
          {/* Fluid spring-sliding active pill */}
          <div
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-1/3 p-0.5 pointer-events-none transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
            style={{ transform: `translate3d(${activeIndex * 100}%, 0, 0)` }}
          >
            <div className="relative w-full h-full rounded-[18px] bg-[var(--brand-soft)] border border-[var(--brand-border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] dark:shadow-[inset_0_1px_0_rgba(255,200,128,0.18),0_4px_16px_-4px_rgba(245,166,35,0.22)]">
              {/* Crisp top accent beacon */}
              <span className="absolute -top-[1px] left-1/2 -translate-x-1/2 w-7 h-[2.5px] rounded-full bg-[var(--brand-primary)] shadow-[0_0_10px_rgba(245,166,35,0.65)]" />
            </div>
          </div>

          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            const showCount = item.id === 'courses' && enrolledCount > 0 && !isActive;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={item.id === 'courses' && enrolledCount > 0 ? `${item.label} (${enrolledCount})` : item.label}
                className={`relative z-10 flex flex-col items-center justify-center gap-1 rounded-[18px] select-none cursor-pointer transition-all duration-200 active:scale-[0.94] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] focus-visible:ring-inset ${
                  isActive
                    ? 'text-[var(--brand-text)]'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-on-surface'
                }`}
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon
                    strokeWidth={isActive ? 2.3 : 1.85}
                    className={`w-[21px] h-[21px] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
                      isActive ? '-translate-y-0.5 scale-[1.06]' : 'scale-100'
                    }`}
                  />
                  {showCount && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--brand-primary)] text-[var(--brand-on-primary)] font-mono text-[9.5px] font-bold leading-none inline-flex items-center justify-center ring-2 ring-white dark:ring-[#0E1D28] tabular-nums"
                    >
                      {enrolledCount > 9 ? '9+' : enrolledCount}
                    </span>
                  )}
                </span>
                <span
                  className={`text-[10.5px] leading-none tracking-[0.01em] whitespace-nowrap transition-all duration-200 motion-reduce:transition-none ${
                    isActive ? 'font-display font-bold' : 'font-medium opacity-90'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
