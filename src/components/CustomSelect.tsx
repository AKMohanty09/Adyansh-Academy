import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
  disabled?: boolean;
  icon?: ReactNode;
}

export interface CustomSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  size?: 'xs' | 'sm' | 'md';
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  align?: 'left' | 'right';
  icon?: ReactNode;
  ariaLabel?: string;
  className?: string;
  buttonClassName?: string;
  menuMinWidth?: number;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  openUp: boolean;
}

const SIZE_CLASSES: Record<NonNullable<CustomSelectProps['size']>, string> = {
  xs: 'h-8 px-2.5 text-[11px] rounded-[9px]',
  sm: 'h-9 px-3 text-xs rounded-[10px]',
  md: 'h-10 px-3.5 text-sm rounded-[12px]',
};

export function CustomSelect({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  disabled = false,
  size = 'md',
  searchable,
  searchPlaceholder = 'Search options...',
  emptyText = 'No matching options',
  align = 'left',
  icon,
  ariaLabel,
  className = '',
  buttonClassName = '',
  menuMinWidth,
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const showSearch = searchable ?? options.length >= 10;

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value],
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.sublabel && opt.sublabel.toLowerCase().includes(q)),
    );
  }, [options, query]);

  const computePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const gap = 6;

    const preferredMin = menuMinWidth ?? Math.min(220, vw - margin * 2);
    const width = Math.min(vw - margin * 2, Math.max(rect.width, preferredMin));

    let left = align === 'right' ? rect.right - width : rect.left;
    if (left + width > vw - margin) left = vw - margin - width;
    if (left < margin) left = margin;

    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const openUp = spaceBelow < 210 && spaceAbove > spaceBelow;
    const available = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(150, Math.min(300, available));

    if (openUp) {
      setCoords({
        bottom: vh - rect.top + gap,
        left,
        width,
        maxHeight,
        openUp: true,
      });
    } else {
      setCoords({
        top: rect.bottom + gap,
        left,
        width,
        maxHeight,
        openUp: false,
      });
    }
  };

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }

    computePosition();
    const idx = filteredOptions.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(idx >= 0 ? idx : filteredOptions.findIndex((o) => !o.disabled));

    const focusTimer = window.setTimeout(() => {
      if (showSearch) {
        searchInputRef.current?.focus();
      }
    }, 10);

    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const onViewportChange = () => computePosition();

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, showSearch]);

  useEffect(() => {
    if (!open) return;
    const node = optionRefs.current[activeIndex];
    node?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const selectOption = (opt: SelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const moveActive = (delta: number) => {
    if (filteredOptions.length === 0) return;
    let next = activeIndex;
    for (let i = 0; i < filteredOptions.length; i++) {
      next = (next + delta + filteredOptions.length) % filteredOptions.length;
      if (!filteredOptions[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      const first = filteredOptions.findIndex((o) => !o.disabled);
      if (first >= 0) setActiveIndex(first);
    } else if (e.key === 'End') {
      e.preventDefault();
      for (let i = filteredOptions.length - 1; i >= 0; i--) {
        if (!filteredOptions[i].disabled) {
          setActiveIndex(i);
          break;
        }
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const candidate = filteredOptions[activeIndex];
      if (candidate && !candidate.disabled) {
        selectOption(candidate);
      }
    }
  };

  const menu =
    open && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel || placeholder}
            onKeyDown={handleKeyDown}
            style={{
              position: 'fixed',
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
              zIndex: 150,
            }}
            className={`rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-[0_14px_38px_-10px_rgba(2,16,26,0.38)] dark:shadow-[0_18px_42px_-8px_rgba(0,0,0,0.72)] overflow-hidden animate-surface-enter ${
              coords.openUp ? 'origin-bottom' : 'origin-top'
            }`}
          >
            {showSearch && (
              <div className="p-2 border-b border-slate-100 dark:border-outline-variant/80">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-slate-400 dark:text-outline absolute left-2.5 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setActiveIndex(0);
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full h-8 pl-8 pr-7 text-xs rounded-[9px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Clear search"
                      className="absolute right-2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-on-surface"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div
              className="overflow-y-auto overscroll-contain p-1.5 space-y-0.5"
              style={{ maxHeight: showSearch ? Math.max(110, coords.maxHeight - 48) : coords.maxHeight }}
            >
              {filteredOptions.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-slate-500 dark:text-outline">
                  {emptyText}
                </p>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={`${opt.value}-${idx}`}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => {
                        if (!opt.disabled) setActiveIndex(idx);
                      }}
                      onClick={() => selectOption(opt)}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 min-h-[38px] text-left rounded-[10px] transition-colors duration-[100ms] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        isSelected
                          ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                          : isActive
                            ? 'bg-slate-100 dark:bg-surface-high text-slate-900 dark:text-on-surface'
                            : 'text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-xs leading-snug truncate ${
                              isSelected ? 'font-semibold' : 'font-medium'
                            }`}
                          >
                            {opt.label}
                          </p>
                          {opt.sublabel && (
                            <p className="text-[11px] text-slate-500 dark:text-outline truncate mt-0.5">
                              {opt.sublabel}
                            </p>
                          )}
                        </div>
                      </div>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
        className={`w-full inline-flex items-center justify-between gap-2 border transition-colors duration-[120ms] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/45 ${
          SIZE_CLASSES[size]
        } ${
          open
            ? 'border-[var(--brand-primary)] bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface'
            : 'border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest hover:bg-slate-50 dark:hover:bg-surface-high/60 text-slate-900 dark:text-on-surface'
        } ${buttonClassName}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0 flex-1 text-left">
          {icon && <span className="shrink-0 flex items-center">{icon}</span>}
          {selectedOption?.icon && !icon && (
            <span className="shrink-0 flex items-center">{selectedOption.icon}</span>
          )}
          <span
            className={`truncate ${
              selectedOption
                ? 'font-medium'
                : 'text-slate-400 dark:text-outline font-normal'
            }`}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 dark:text-outline shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[var(--brand-text)]' : ''
          }`}
        />
      </button>
      {menu}
    </div>
  );
}
