import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  X,
} from 'lucide-react';
import { computeFloatingPosition } from '../utils/pickerPosition';

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function formatLocalDateValue(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

export function formatLocalDateFromDate(date: Date): string {
  return formatLocalDateValue(date.getFullYear(), date.getMonth(), date.getDate());
}

export function formatLocalTimeFromDate(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatLocalDateTimeFromDate(date: Date): string {
  return `${formatLocalDateFromDate(date)}T${formatLocalTimeFromDate(date)}`;
}

export function parseDateValue(value: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  const check = new Date(year, month, day);
  if (check.getFullYear() !== year || check.getMonth() !== month || check.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

export function parseTimeValue(value: string): { hour24: number; minute: number } | null {
  const m = /^(\d{2}):(\d{2})$/.exec((value || '').trim());
  if (!m) return null;
  const hour24 = Number(m[1]);
  const minute = Number(m[2]);
  if (hour24 < 0 || hour24 > 23 || minute < 0 || minute > 59) return null;
  return { hour24, minute };
}

export function parseDateTimeValue(value: string): { date: string; time: string } {
  const raw = (value || '').trim();
  const [datePart = '', timePart = ''] = raw.split('T');
  const parsedDate = parseDateValue(datePart);
  const parsedTime = parseTimeValue(timePart.slice(0, 5));
  return {
    date: parsedDate ? datePart : '',
    time: parsedTime ? `${pad2(parsedTime.hour24)}:${pad2(parsedTime.minute)}` : '',
  };
}

export function formatDisplayDate(value: string): string {
  const p = parseDateValue(value);
  if (!p) return '';
  return `${pad2(p.day)} ${MONTH_SHORT[p.month]} ${p.year}`;
}

export function formatDisplayTime(value: string): string {
  const p = parseTimeValue(value);
  if (!p) return '';
  const period = p.hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = p.hour24 % 12 === 0 ? 12 : p.hour24 % 12;
  return `${pad2(hour12)}:${pad2(p.minute)} ${period}`;
}

export function formatDisplayDateTime(value: string): string {
  const { date, time } = parseDateTimeValue(value);
  if (!date && !time) return '';
  const d = date ? formatDisplayDate(date) : 'Select date';
  const t = time ? formatDisplayTime(time) : '12:00 AM';
  return `${d} · ${t}`;
}

function to12Hour(hour24: number): { hour12: number; period: 'AM' | 'PM' } {
  const period: 'AM' | 'PM' = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return { hour12, period };
}

function to24Hour(hour12: number, period: 'AM' | 'PM'): number {
  const h = hour12 % 12;
  return period === 'PM' ? h + 12 : h;
}

interface PopoverCoords {
  top: number;
  left: number;
  maxHeight: number;
  openUp: boolean;
}

function useFloatingPosition(
  open: boolean,
  triggerRef: React.RefObject<HTMLElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
  estimatedWidth: number,
  estimatedHeight: number,
  onClose: () => void,
) {
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }

    const compute = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const panelEl = panelRef.current;
      const next = computeFloatingPosition({
        rect: { top: rect.top, bottom: rect.bottom, left: rect.left },
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        estimatedWidth,
        estimatedHeight,
        actualWidth: panelEl?.offsetWidth,
        actualHeight: panelEl?.scrollHeight,
        margin: 10,
        gap: 6,
      });
      setCoords(next);
    };

    compute();
    const raf = window.requestAnimationFrame(() => {
      compute();
      // Second frame re-clamps after CSS entrance animation and fonts settle
      window.requestAnimationFrame(compute);
    });

    const onPointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      onCloseRef.current();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', compute);
    window.addEventListener('scroll', compute, true);

    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', compute);
      window.removeEventListener('scroll', compute, true);
    };
  }, [open, estimatedWidth, estimatedHeight, triggerRef, panelRef]);

  return coords;
}

// ---- Reusable In-Popover Dropdown for Month & Year ----
interface MiniDropdownProps {
  label: string;
  options: Array<{ value: number; label: string }>;
  value: number;
  onChange: (value: number) => void;
  ariaLabel: string;
  widthClass?: string;
}

function MiniDropdown({
  label,
  options,
  value,
  onChange,
  ariaLabel,
  widthClass = 'min-w-[104px]',
}: MiniDropdownProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    // Scroll selected option cleanly into view
    const raf = window.requestAnimationFrame(() => {
      activeItemRef.current?.scrollIntoView({ block: 'center' });
    });

    const onDown = (e: Event) => {
      const target = e.target as Node | null;
      if (target && !wrapRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center justify-between gap-1.5 h-8 px-2.5 text-xs font-semibold rounded-[8px] border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
          open
            ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
            : 'border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-slate-900 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-highest'
        }`}
      >
        <span>{label}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-outline transition-transform duration-150 ${
            open ? 'rotate-180 text-[var(--brand-text)]' : ''
          }`}
        />
      </button>

      {open && (
        <div
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute left-0 top-full mt-1 z-30 ${widthClass} max-h-56 overflow-y-auto overscroll-contain rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-[#14171C] shadow-[0_12px_28px_-8px_rgba(2,16,26,0.28)] dark:shadow-[0_14px_32px_-8px_rgba(0,0,0,0.75)] p-1 space-y-0.5`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                ref={isSelected ? activeItemRef : undefined}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs rounded-[7px] text-left transition-colors cursor-pointer tabular-nums ${
                  isSelected
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                    : 'text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high font-medium'
                }`}
              >
                <span className="whitespace-nowrap">{opt.label}</span>
                {isSelected && <Check className="w-3 h-3 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---- Reusable Calendar Grid Panel with Month & Year Dropdowns ----
export interface CalendarPanelProps {
  value: string;
  onSelect: (dateValue: string) => void;
  minDate?: string;
  maxDate?: string;
  minYear?: number;
  maxYear?: number;
  allowClear?: boolean;
  onClear?: () => void;
}

export function CalendarPanel({
  value,
  onSelect,
  minDate,
  maxDate,
  minYear,
  maxYear,
  allowClear = false,
  onClear,
}: CalendarPanelProps) {
  const today = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => formatLocalDateFromDate(today), [today]);
  const selectedParsed = useMemo(() => parseDateValue(value), [value]);

  const resolvedMinYear = minYear ?? Math.min(1970, (selectedParsed?.year ?? today.getFullYear()) - 5);
  const resolvedMaxYear = maxYear ?? Math.max(today.getFullYear() + 20, (selectedParsed?.year ?? today.getFullYear()) + 5);

  const [viewYear, setViewYear] = useState<number>(() => selectedParsed?.year ?? today.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => selectedParsed?.month ?? today.getMonth());

  useEffect(() => {
    if (selectedParsed) {
      setViewYear(selectedParsed.year);
      setViewMonth(selectedParsed.month);
    }
  }, [value]);

  const monthOptions = useMemo(
    () => MONTH_NAMES.map((name, idx) => ({ value: idx, label: name })),
    [],
  );

  const yearOptions = useMemo(() => {
    const arr: Array<{ value: number; label: string }> = [];
    for (let y = resolvedMinYear; y <= resolvedMaxYear; y++) {
      arr.push({ value: y, label: String(y) });
    }
    return arr;
  }, [resolvedMinYear, resolvedMaxYear]);

  const daysGrid = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells: Array<{
      year: number;
      month: number;
      day: number;
      inCurrentMonth: boolean;
      dateStr: string;
      disabled: boolean;
    }> = [];

    for (let i = firstDayOfMonth - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      const dt = new Date(viewYear, viewMonth - 1, d);
      const dateStr = formatLocalDateFromDate(dt);
      cells.push({
        year: dt.getFullYear(),
        month: dt.getMonth(),
        day: dt.getDate(),
        inCurrentMonth: false,
        dateStr,
        disabled: Boolean((minDate && dateStr < minDate) || (maxDate && dateStr > maxDate)),
      });
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = formatLocalDateValue(viewYear, viewMonth, d);
      cells.push({
        year: viewYear,
        month: viewMonth,
        day: d,
        inCurrentMonth: true,
        dateStr,
        disabled: Boolean((minDate && dateStr < minDate) || (maxDate && dateStr > maxDate)),
      });
    }

    const remaining = 42 - cells.length;
    for (let d = 1; d <= remaining; d++) {
      const dt = new Date(viewYear, viewMonth + 1, d);
      const dateStr = formatLocalDateFromDate(dt);
      cells.push({
        year: dt.getFullYear(),
        month: dt.getMonth(),
        day: dt.getDate(),
        inCurrentMonth: false,
        dateStr,
        disabled: Boolean((minDate && dateStr < minDate) || (maxDate && dateStr > maxDate)),
      });
    }

    return cells;
  }, [viewYear, viewMonth, minDate, maxDate]);

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    const y = next.getFullYear();
    if (y < resolvedMinYear || y > resolvedMaxYear) return;
    setViewYear(y);
    setViewMonth(next.getMonth());
  };

  const canGoPrev = !(viewYear === resolvedMinYear && viewMonth === 0);
  const canGoNext = !(viewYear === resolvedMaxYear && viewMonth === 11);

  return (
    <div className="w-[280px] select-none">
      {/* Header: Prev | Month Dropdown | Year Dropdown | Next */}
      <div className="flex items-center justify-between gap-1.5 mb-3">
        <button
          type="button"
          onClick={() => stepMonth(-1)}
          disabled={!canGoPrev}
          aria-label="Previous month"
          className="w-8 h-8 inline-flex items-center justify-center rounded-[8px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-highest hover:text-slate-900 dark:hover:text-on-surface disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1.5">
          <MiniDropdown
            label={MONTH_NAMES[viewMonth]}
            options={monthOptions}
            value={viewMonth}
            onChange={(m) => setViewMonth(m)}
            ariaLabel="Select month"
            widthClass="w-[126px]"
          />
          <MiniDropdown
            label={String(viewYear)}
            options={yearOptions}
            value={viewYear}
            onChange={(y) => setViewYear(y)}
            ariaLabel="Select year"
            widthClass="w-[88px]"
          />
        </div>

        <button
          type="button"
          onClick={() => stepMonth(1)}
          disabled={!canGoNext}
          aria-label="Next month"
          className="w-8 h-8 inline-flex items-center justify-center rounded-[8px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-highest hover:text-slate-900 dark:hover:text-on-surface disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Weekday Row */}
      <div className="grid grid-cols-7 mb-1">
        {WEEKDAYS.map((wd) => (
          <div
            key={wd}
            className="h-7 flex items-center justify-center text-[11px] font-semibold text-slate-400 dark:text-outline"
          >
            {wd}
          </div>
        ))}
      </div>

      {/* 6x7 Day Grid */}
      <div className="grid grid-cols-7 gap-0.5" role="grid" aria-label="Calendar days">
        {daysGrid.map((cell) => {
          const isSelected = cell.dateStr === value;
          const isToday = cell.dateStr === todayStr;
          return (
            <button
              key={cell.dateStr}
              type="button"
              disabled={cell.disabled}
              aria-label={`${cell.day} ${MONTH_NAMES[cell.month]} ${cell.year}`}
              aria-pressed={isSelected}
              onClick={() => {
                if (cell.disabled) return;
                if (!cell.inCurrentMonth) {
                  setViewYear(cell.year);
                  setViewMonth(cell.month);
                }
                onSelect(cell.dateStr);
              }}
              className={`h-9 w-full inline-flex items-center justify-center text-xs rounded-[8px] tabular-nums transition-colors cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed ${
                isSelected
                  ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] font-semibold'
                  : isToday
                    ? 'border border-[var(--brand-primary)] text-[var(--brand-text)] font-semibold bg-[var(--brand-soft)]/50 hover:bg-[var(--brand-soft)]'
                    : cell.inCurrentMonth
                      ? 'text-slate-800 dark:text-on-surface font-medium hover:bg-slate-100 dark:hover:bg-surface-high'
                      : 'text-slate-400 dark:text-outline/70 hover:bg-slate-100/70 dark:hover:bg-surface-high/60'
              }`}
            >
              {cell.day}
            </button>
          );
        })}
      </div>

      {/* Quick Footer */}
      <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-100 dark:border-outline-variant/80">
        <button
          type="button"
          onClick={() => {
            const disabled = Boolean((minDate && todayStr < minDate) || (maxDate && todayStr > maxDate));
            if (disabled) return;
            setViewYear(today.getFullYear());
            setViewMonth(today.getMonth());
            onSelect(todayStr);
          }}
          className="px-2.5 py-1.5 text-xs font-semibold rounded-[7px] text-[var(--brand-text)] hover:bg-[var(--brand-soft)] transition-colors cursor-pointer"
        >
          Today
        </button>
        {allowClear && onClear && value ? (
          <button
            type="button"
            onClick={onClear}
            className="px-2.5 py-1.5 text-xs font-medium rounded-[7px] text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high transition-colors cursor-pointer"
          >
            Clear
          </button>
        ) : (
          <span className="text-[11px] text-slate-400 dark:text-outline tabular-nums">
            {value ? formatDisplayDate(value) : 'No date selected'}
          </span>
        )}
      </div>
    </div>
  );
}

// ---- Reusable Time Picker Panel (12-Hour + Minute + AM/PM + Presets) ----
export interface TimePanelProps {
  value: string; // HH:mm (24h)
  onChange: (timeValue: string) => void;
  minuteStep?: number;
}

export function TimePanel({ value, onChange, minuteStep = 1 }: TimePanelProps) {
  const parsed = useMemo(() => parseTimeValue(value) || { hour24: 9, minute: 0 }, [value]);
  const { hour12, period } = to12Hour(parsed.hour24);

  const hourRef = useRef<HTMLButtonElement | null>(null);
  const minuteRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      hourRef.current?.scrollIntoView({ block: 'nearest' });
      minuteRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const hours = useMemo(() => Array.from({ length: 12 }, (_, i) => i + 1), []);
  const minutes = useMemo(() => {
    const step = Math.max(1, Math.min(30, Math.floor(minuteStep)));
    const arr: number[] = [];
    for (let m = 0; m < 60; m += step) {
      arr.push(m);
    }
    if (!arr.includes(parsed.minute)) {
      arr.push(parsed.minute);
      arr.sort((a, b) => a - b);
    }
    return arr;
  }, [minuteStep, parsed.minute]);

  const setHour = (nextHour12: number) => {
    onChange(`${pad2(to24Hour(nextHour12, period))}:${pad2(parsed.minute)}`);
  };

  const setMinute = (nextMin: number) => {
    onChange(`${pad2(parsed.hour24)}:${pad2(nextMin)}`);
  };

  const setPeriod = (nextPeriod: 'AM' | 'PM') => {
    onChange(`${pad2(to24Hour(hour12, nextPeriod))}:${pad2(parsed.minute)}`);
  };

  const presets = [
    { label: '09:00 AM', value: '09:00' },
    { label: '12:00 PM', value: '12:00' },
    { label: '06:00 PM', value: '18:00' },
    { label: '08:00 PM', value: '20:00' },
  ];

  return (
    <div className="w-[228px] select-none flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <span className="text-[11px] font-semibold text-slate-500 dark:text-outline">
          Select Time
        </span>
        <span className="text-xs font-semibold text-slate-900 dark:text-on-surface tabular-nums">
          {formatDisplayTime(`${pad2(parsed.hour24)}:${pad2(parsed.minute)}`)}
        </span>
      </div>

      {/* Column Labels */}
      <div className="grid grid-cols-[1fr_1fr_68px] gap-1.5 mb-1">
        <span className="text-center text-[10px] font-semibold text-slate-400 dark:text-outline">Hr</span>
        <span className="text-center text-[10px] font-semibold text-slate-400 dark:text-outline">Min</span>
        <span className="text-center text-[10px] font-semibold text-slate-400 dark:text-outline">Period</span>
      </div>

      {/* Three Selectable Columns */}
      <div className="grid grid-cols-[1fr_1fr_68px] gap-1.5">
        {/* Hours */}
        <div
          role="listbox"
          aria-label="Hours"
          className="h-[196px] overflow-y-auto overscroll-contain rounded-[9px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest p-1 space-y-0.5"
        >
          {hours.map((h) => {
            const active = h === hour12;
            return (
              <button
                key={h}
                ref={active ? hourRef : undefined}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => setHour(h)}
                className={`w-full h-8 inline-flex items-center justify-center rounded-[7px] text-xs tabular-nums transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] font-semibold'
                    : 'text-slate-700 dark:text-on-surface-variant hover:bg-slate-200/70 dark:hover:bg-surface-high font-medium'
                }`}
              >
                {pad2(h)}
              </button>
            );
          })}
        </div>

        {/* Minutes */}
        <div
          role="listbox"
          aria-label="Minutes"
          className="h-[196px] overflow-y-auto overscroll-contain rounded-[9px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest p-1 space-y-0.5"
        >
          {minutes.map((m) => {
            const active = m === parsed.minute;
            return (
              <button
                key={m}
                ref={active ? minuteRef : undefined}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => setMinute(m)}
                className={`w-full h-8 inline-flex items-center justify-center rounded-[7px] text-xs tabular-nums transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] font-semibold'
                    : 'text-slate-700 dark:text-on-surface-variant hover:bg-slate-200/70 dark:hover:bg-surface-high font-medium'
                }`}
              >
                {pad2(m)}
              </button>
            );
          })}
        </div>

        {/* AM / PM */}
        <div className="flex flex-col gap-1.5">
          {(['AM', 'PM'] as const).map((p) => {
            const active = period === p;
            return (
              <button
                key={p}
                type="button"
                aria-pressed={active}
                onClick={() => setPeriod(p)}
                className={`h-10 rounded-[9px] border text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                    : 'border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high'
                }`}
              >
                {p}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              const now = new Date();
              onChange(formatLocalTimeFromDate(now));
            }}
            className="mt-auto h-9 rounded-[9px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-high text-[11px] font-semibold text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-highest transition-colors cursor-pointer"
          >
            Now
          </button>
        </div>
      </div>

      {/* Quick Time Presets */}
      <div className="grid grid-cols-2 gap-1 mt-2.5 pt-2.5 border-t border-slate-100 dark:border-outline-variant/80">
        {presets.map((preset) => {
          const active = value === preset.value;
          return (
            <button
              key={preset.value}
              type="button"
              onClick={() => onChange(preset.value)}
              className={`h-7 px-2 rounded-[7px] text-[11px] tabular-nums font-medium transition-colors cursor-pointer border ${
                active
                  ? 'border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                  : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---- Public Component 1: CalendarPicker (YYYY-MM-DD) ----
export interface CalendarPickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  minDate?: string;
  maxDate?: string;
  minYear?: number;
  maxYear?: number;
  allowClear?: boolean;
  size?: 'sm' | 'md';
  ariaLabel?: string;
  className?: string;
  buttonClassName?: string;
}

const TRIGGER_SIZE: Record<'sm' | 'md', string> = {
  sm: 'h-9 px-3 text-xs rounded-[10px]',
  md: 'h-10 px-3 text-sm rounded-[12px]',
};

export function CalendarPicker({
  id,
  value,
  onChange,
  placeholder = 'Select date',
  disabled = false,
  required = false,
  minDate,
  maxDate,
  minYear,
  maxYear,
  allowClear = true,
  size = 'md',
  ariaLabel,
  className = '',
  buttonClassName = '',
}: CalendarPickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const coords = useFloatingPosition(
    open,
    triggerRef,
    panelRef,
    308,
    350,
    () => setOpen(false),
  );

  const display = formatDisplayDate(value);

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen((prev) => !prev);
    }
  };

  const popover =
    open && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={ariaLabel || placeholder}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              maxHeight: coords.maxHeight,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              zIndex: 160,
            }}
            className="max-w-[calc(100vw-20px)] p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-[#0D1014] shadow-[0_16px_40px_-10px_rgba(2,16,26,0.28)] dark:shadow-[0_20px_48px_-10px_rgba(0,0,0,0.82)] animate-surface-enter"
          >
            <CalendarPanel
              value={value}
              onSelect={(next) => {
                onChange(next);
                setOpen(false);
                triggerRef.current?.focus();
              }}
              minDate={minDate}
              maxDate={maxDate}
              minYear={minYear}
              maxYear={maxYear}
              allowClear={allowClear && !required}
              onClear={() => {
                onChange('');
                setOpen(false);
                triggerRef.current?.focus();
              }}
            />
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
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel || placeholder}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`w-full inline-flex items-center justify-between gap-2 border transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/45 ${
          TRIGGER_SIZE[size]
        } ${
          open
            ? 'border-[var(--brand-primary)] bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface'
            : 'border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest hover:bg-slate-50 dark:hover:bg-surface-high/50 text-slate-900 dark:text-on-surface'
        } ${buttonClassName}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0 flex-1 text-left">
          <Calendar className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-outline" />
          <span
            className={`truncate tabular-nums ${
              display ? 'font-medium' : 'text-slate-400 dark:text-outline font-normal'
            }`}
          >
            {display || placeholder}
          </span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0">
          {allowClear && !required && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear date"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 dark:text-outline transition-transform duration-150 ${
              open ? 'rotate-180 text-[var(--brand-text)]' : ''
            }`}
          />
        </span>
      </button>
      {popover}
    </div>
  );
}

// ---- Public Component 2: TimePicker (HH:mm) ----
export interface TimePickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  minuteStep?: number;
  allowClear?: boolean;
  size?: 'sm' | 'md';
  ariaLabel?: string;
  className?: string;
  buttonClassName?: string;
}

export function TimePicker({
  id,
  value,
  onChange,
  placeholder = 'Select time',
  disabled = false,
  minuteStep = 1,
  allowClear = false,
  size = 'md',
  ariaLabel,
  className = '',
  buttonClassName = '',
}: TimePickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const coords = useFloatingPosition(
    open,
    triggerRef,
    panelRef,
    256,
    330,
    () => setOpen(false),
  );

  const display = formatDisplayTime(value);

  const popover =
    open && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={ariaLabel || placeholder}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              maxHeight: coords.maxHeight,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              zIndex: 160,
            }}
            className="max-w-[calc(100vw-20px)] p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-[#0D1014] shadow-[0_16px_40px_-10px_rgba(2,16,26,0.28)] dark:shadow-[0_20px_48px_-10px_rgba(0,0,0,0.82)] animate-surface-enter"
          >
            <TimePanel value={value} onChange={onChange} minuteStep={minuteStep} />
            <div className="flex items-center justify-end gap-2 mt-2.5 pt-2.5 border-t border-slate-100 dark:border-outline-variant/80">
              {allowClear && value && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setOpen(false);
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-[7px] text-slate-500 hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className="px-3 py-1.5 text-xs font-semibold rounded-[7px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] transition-colors cursor-pointer"
              >
                Done
              </button>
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
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel || placeholder}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={`w-full inline-flex items-center justify-between gap-2 border transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/45 ${
          TRIGGER_SIZE[size]
        } ${
          open
            ? 'border-[var(--brand-primary)] bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface'
            : 'border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest hover:bg-slate-50 dark:hover:bg-surface-high/50 text-slate-900 dark:text-on-surface'
        } ${buttonClassName}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0 flex-1 text-left">
          <Clock className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-outline" />
          <span
            className={`truncate tabular-nums ${
              display ? 'font-medium' : 'text-slate-400 dark:text-outline font-normal'
            }`}
          >
            {display || placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 dark:text-outline transition-transform duration-150 shrink-0 ${
            open ? 'rotate-180 text-[var(--brand-text)]' : ''
          }`}
        />
      </button>
      {popover}
    </div>
  );
}

// ---- Public Component 3: DateTimePicker (YYYY-MM-DDTHH:mm) ----
export interface DateTimePickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  minDate?: string;
  maxDate?: string;
  minYear?: number;
  maxYear?: number;
  minuteStep?: number;
  size?: 'sm' | 'md';
  ariaLabel?: string;
  className?: string;
  buttonClassName?: string;
  showQuickPresets?: boolean;
}

export function DateTimePicker({
  id,
  value,
  onChange,
  placeholder = 'Select date & time',
  disabled = false,
  required = false,
  minDate,
  maxDate,
  minYear,
  maxYear,
  minuteStep = 1,
  size = 'md',
  ariaLabel,
  className = '',
  buttonClassName = '',
  showQuickPresets = true,
}: DateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'date' | 'time'>('date');
  const [draftDate, setDraftDate] = useState('');
  const [draftTime, setDraftTime] = useState('09:00');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const parsed = parseDateTimeValue(value);
    const fallbackNow = new Date(Date.now() + 3600_000);
    setDraftDate(parsed.date || formatLocalDateFromDate(fallbackNow));
    setDraftTime(parsed.time || formatLocalTimeFromDate(fallbackNow));
    setMobileTab('date');
  }, [open, value]);

  const coords = useFloatingPosition(
    open,
    triggerRef,
    panelRef,
    560,
    400,
    () => setOpen(false),
  );

  const commit = (d: string, t: string) => {
    if (!d) return;
    onChange(`${d}T${t || '09:00'}`);
  };

  const applyPreset = (dateObj: Date) => {
    const d = formatLocalDateFromDate(dateObj);
    const t = formatLocalTimeFromDate(dateObj);
    setDraftDate(d);
    setDraftTime(t);
    onChange(`${d}T${t}`);
  };

  const quickPresets = useMemo(() => {
    const in1h = () => new Date(Date.now() + 3600_000);
    const in3h = () => new Date(Date.now() + 3 * 3600_000);
    const tomorrow9 = () => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
      return d;
    };
    const nextWeek9 = () => {
      const d = new Date();
      d.setDate(d.getDate() + 7);
      d.setHours(9, 0, 0, 0);
      return d;
    };
    return [
      { label: 'In 1 hr', get: in1h },
      { label: 'In 3 hrs', get: in3h },
      { label: 'Tomorrow 9 AM', get: tomorrow9 },
      { label: 'Next week', get: nextWeek9 },
    ];
  }, []);

  const display = formatDisplayDateTime(value);

  const popover =
    open && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={ariaLabel || placeholder}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              maxHeight: coords.maxHeight,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              zIndex: 160,
            }}
            className="max-w-[calc(100vw-20px)] p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-[#0D1014] shadow-[0_18px_46px_-10px_rgba(2,16,26,0.3)] dark:shadow-[0_22px_52px_-10px_rgba(0,0,0,0.85)] animate-surface-enter"
          >
            {showQuickPresets && (
              <div className="flex flex-wrap items-center gap-1.5 pb-3 mb-3 border-b border-slate-100 dark:border-outline-variant/80">
                <span className="text-[11px] font-medium text-slate-400 dark:text-outline mr-1">
                  Quick set
                </span>
                {quickPresets.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => applyPreset(p.get())}
                    className="h-7 px-2.5 rounded-[7px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-[11px] font-medium text-slate-700 dark:text-on-surface-variant hover:border-[var(--brand-primary)] hover:text-[var(--brand-text)] hover:bg-[var(--brand-soft)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}

            {/* Mobile Segmented Tab Switch */}
            <div className="flex sm:hidden items-center gap-1 p-1 mb-3 rounded-[9px] bg-slate-100 dark:bg-surface-high">
              <button
                type="button"
                onClick={() => setMobileTab('date')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 h-8 rounded-[7px] text-xs font-semibold transition-colors cursor-pointer ${
                  mobileTab === 'date'
                    ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                    : 'text-slate-500 dark:text-outline'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" /> Date
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('time')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 h-8 rounded-[7px] text-xs font-semibold transition-colors cursor-pointer ${
                  mobileTab === 'time'
                    ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                    : 'text-slate-500 dark:text-outline'
                }`}
              >
                <Clock className="w-3.5 h-3.5" /> Time
              </button>
            </div>

            {/* Side-by-side on sm+, tabbed on mobile */}
            <div className="flex flex-col sm:flex-row sm:items-start gap-4">
              <div className={mobileTab === 'date' ? 'block' : 'hidden sm:block'}>
                <CalendarPanel
                  value={draftDate}
                  onSelect={(nextDate) => {
                    setDraftDate(nextDate);
                    commit(nextDate, draftTime);
                  }}
                  minDate={minDate}
                  maxDate={maxDate}
                  minYear={minYear}
                  maxYear={maxYear}
                  allowClear={false}
                />
              </div>

              <div className="hidden sm:block w-px self-stretch bg-slate-100 dark:bg-outline-variant/80" />

              <div className={mobileTab === 'time' ? 'block' : 'hidden sm:block'}>
                <TimePanel
                  value={draftTime}
                  onChange={(nextTime) => {
                    setDraftTime(nextTime);
                    commit(draftDate, nextTime);
                  }}
                  minuteStep={minuteStep}
                />
              </div>
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 mt-3.5 pt-3 border-t border-slate-100 dark:border-outline-variant/80">
              <p className="text-xs text-slate-600 dark:text-on-surface-variant tabular-nums font-medium">
                {draftDate ? `${formatDisplayDate(draftDate)} · ${formatDisplayTime(draftTime)}` : 'Pick a date & time'}
              </p>
              <div className="flex items-center gap-2">
                {!required && value && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange('');
                      setOpen(false);
                    }}
                    className="h-8 px-3 rounded-[8px] text-xs font-medium text-slate-500 dark:text-outline hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    commit(draftDate, draftTime);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className="h-8 px-4 rounded-[8px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold transition-colors cursor-pointer"
                >
                  Apply
                </button>
              </div>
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
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel || placeholder}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={`w-full inline-flex items-center justify-between gap-2 border transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/45 ${
          TRIGGER_SIZE[size]
        } ${
          open
            ? 'border-[var(--brand-primary)] bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface'
            : 'border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest hover:bg-slate-50 dark:hover:bg-surface-high/50 text-slate-900 dark:text-on-surface'
        } ${buttonClassName}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0 flex-1 text-left">
          <Calendar className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-outline" />
          <span
            className={`truncate tabular-nums ${
              display ? 'font-medium' : 'text-slate-400 dark:text-outline font-normal'
            }`}
          >
            {display || placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 dark:text-outline transition-transform duration-150 shrink-0 ${
            open ? 'rotate-180 text-[var(--brand-text)]' : ''
          }`}
        />
      </button>
      {popover}
    </div>
  );
}
