import React from 'react';
import {
  DEFAULT_SUBJECT_ICON_PATH,
  findSubjectIconPreset,
  isSubjectPngPath,
  SUBJECT_PNG_ICONS,
  UNIFORM_SUBJECT_ICON_BG,
  UNIFORM_SUBJECT_ICON_BORDER,
} from '../utils/subjectIcons';

/**
 * Legacy icon names map cleanly to the matching uploaded PNG icon so no Lucide
 * placeholder icons ever appear for subjects.
 */
const LEGACY_ICON_NAME_MAP: Record<string, string> = {
  BookOpen: 'general',
  Globe: 'geography',
  Landmark: 'history',
  Scale: 'polity',
  TrendingUp: 'economics',
  Calculator: 'arithmetic',
  Atom: 'physics',
  FlaskConical: 'chemistry',
  Cpu: 'computer',
  Languages: 'english',
  Newspaper: 'current-affairs',
  Brain: 'reasoning',
  Compass: 'static-gk',
};

export function resolveSubjectPngPath(name?: string): string {
  const preset = findSubjectIconPreset(name);
  if (preset) return preset.path;
  if (name && LEGACY_ICON_NAME_MAP[name]) {
    const mapped = findSubjectIconPreset(LEGACY_ICON_NAME_MAP[name]);
    if (mapped) return mapped.path;
  }
  if (isSubjectPngPath(name)) return name!;
  return DEFAULT_SUBJECT_ICON_PATH;
}

export function SubjectIcon({
  name,
  className = 'w-6 h-6',
  alt = 'Subject icon',
}: {
  name?: string;
  className?: string;
  alt?: string;
}) {
  const src = resolveSubjectPngPath(name);
  const preset = findSubjectIconPreset(src);
  const isBundledAsset = src.startsWith('/assets/aistudio/');
  return (
    <img
      src={src}
      alt={alt || preset?.label || 'Subject icon'}
      className={`${className} object-contain select-none ${isBundledAsset ? 'scale-[1.24]' : ''}`}
      draggable={false}
    />
  );
}

/**
 * Uniform high-contrast square-with-rounded-corners tile shared by ALL 19 subject PNG icons.
 * Deep navy outlines stay crisp in both light and dark modes.
 */
export function SubjectIconTile({
  icon,
  size = 'md',
  className = '',
  alt = 'Subject',
}: {
  icon?: string;
  bgColor?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  alt?: string;
}) {
  const dims =
    size === 'sm'
      ? 'w-10 h-10 rounded-[10px] p-0.5'
      : size === 'lg'
        ? 'w-16 h-16 rounded-[14px] p-1'
        : 'w-[52px] h-[52px] rounded-[12px] p-0.5';

  return (
    <div
      className={`aspect-square shrink-0 inline-flex items-center justify-center border shadow-xs overflow-hidden ${dims} ${className}`}
      style={{
        backgroundColor: UNIFORM_SUBJECT_ICON_BG,
        borderColor: UNIFORM_SUBJECT_ICON_BORDER,
      }}
    >
      <SubjectIcon name={icon} className="w-full h-full" alt={alt} />
    </div>
  );
}

/**
 * Interactive picker for all 19 uploaded Adyansh subject PNG icons
 * using one uniform rounded-square background color across every icon.
 */
export function SubjectIconPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (iconPath: string, bgColor: string) => void;
}) {
  const resolvedValue = resolveSubjectPngPath(value);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Subject Icon ({SUBJECT_PNG_ICONS.length} icons)
        </span>
        <span className="text-[11px] text-slate-400 truncate max-w-[180px]">
          {findSubjectIconPreset(resolvedValue)?.label || 'Select an icon'}
        </span>
      </div>
      <div className="grid grid-cols-5 sm:grid-cols-6 gap-2 max-h-60 overflow-y-auto pr-1">
        {SUBJECT_PNG_ICONS.map((preset) => {
          const selected = resolvedValue === preset.path || value === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              title={preset.label}
              aria-label={preset.label}
              aria-pressed={selected}
              onClick={() => onChange(preset.path, UNIFORM_SUBJECT_ICON_BG)}
              className={`group relative aspect-square flex items-center justify-center rounded-[12px] p-1 border overflow-hidden transition-all cursor-pointer ${
                selected
                  ? 'border-amber-500 ring-2 ring-amber-500/40 shadow-sm scale-[1.03]'
                  : 'border-[#BBD9F8] hover:border-amber-400'
              }`}
              style={{
                backgroundColor: UNIFORM_SUBJECT_ICON_BG,
              }}
            >
              <img
                src={preset.path}
                alt={preset.label}
                className="w-full h-full object-contain scale-[1.2] select-none"
                draggable={false}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
