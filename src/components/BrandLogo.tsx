import { useState } from 'react';

interface BrandLogoProps {
  name: string;
  logoUrl?: string;
  size?: 'sm' | 'md' | 'lg';
}

export function BrandLogo({ name, logoUrl, size = 'sm' }: BrandLogoProps) {
  const [failed, setFailed] = useState(false);
  const cleanName = name.trim() || 'App';
  const initials =
    cleanName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'AP';

  const boxClass =
    size === 'lg'
      ? 'w-12 h-12 rounded-[16px] text-base'
      : size === 'md'
        ? 'w-9 h-9 rounded-[12px] text-xs'
        : 'w-8 h-8 rounded-[10px] text-xs';

  if (logoUrl && !failed) {
    return (
      <div
        className={`${boxClass} shrink-0 overflow-hidden bg-white dark:bg-surface-high border border-slate-200 dark:border-outline-variant flex items-center justify-center p-0.5`}
      >
        <img
          src={logoUrl}
          alt={cleanName}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-contain rounded-[8px]"
        />
      </div>
    );
  }

  return (
    <div
      className={`${boxClass} shrink-0 bg-[var(--brand-primary)] text-[var(--brand-on-primary)] font-display font-bold flex items-center justify-center select-none`}
    >
      {initials}
    </div>
  );
}
