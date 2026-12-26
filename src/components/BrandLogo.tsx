import { useEffect, useState } from 'react';
import { resolveBrandLogos } from '../utils/brandLogo';

interface BrandLogoProps {
  name: string;
  logoUrl?: string;
  logoUrlLight?: string;
  logoUrlDark?: string;
  forceTheme?: 'light' | 'dark';
  size?: 'sm' | 'md' | 'lg';
}

export function BrandLogo({
  name,
  logoUrl,
  logoUrlLight,
  logoUrlDark,
  forceTheme,
  size = 'sm',
}: BrandLogoProps) {
  const { lightSrc, darkSrc } = resolveBrandLogos({ logoUrl, logoUrlLight, logoUrlDark });
  const [lightFailed, setLightFailed] = useState(false);
  const [darkFailed, setDarkFailed] = useState(false);

  useEffect(() => {
    setLightFailed(false);
  }, [lightSrc]);

  useEffect(() => {
    setDarkFailed(false);
  }, [darkSrc]);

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

  const usableLight = lightSrc && !lightFailed ? lightSrc : darkSrc && !darkFailed ? darkSrc : '';
  const usableDark = darkSrc && !darkFailed ? darkSrc : lightSrc && !lightFailed ? lightSrc : '';

  if (forceTheme === 'light') {
    if (usableLight) {
      return (
        <div
          className={`${boxClass} shrink-0 overflow-hidden bg-white border border-slate-200 flex items-center justify-center p-0.5`}
        >
          <img
            src={usableLight}
            alt={cleanName}
            referrerPolicy="no-referrer"
            onError={() => setLightFailed(true)}
            className="w-full h-full object-contain rounded-[8px]"
          />
        </div>
      );
    }
  } else if (forceTheme === 'dark') {
    if (usableDark) {
      return (
        <div
          className={`${boxClass} shrink-0 overflow-hidden bg-[#0D1014] border border-slate-700/80 flex items-center justify-center p-0.5`}
        >
          <img
            src={usableDark}
            alt={cleanName}
            referrerPolicy="no-referrer"
            onError={() => setDarkFailed(true)}
            className="w-full h-full object-contain rounded-[8px]"
          />
        </div>
      );
    }
  } else if (usableLight || usableDark) {
    const sameSrc = usableLight === usableDark;
    return (
      <div
        className={`${boxClass} shrink-0 overflow-hidden bg-white dark:bg-surface-high border border-slate-200 dark:border-outline-variant flex items-center justify-center p-0.5`}
      >
        {sameSrc ? (
          <img
            src={usableLight || usableDark}
            alt={cleanName}
            referrerPolicy="no-referrer"
            onError={() => {
              setLightFailed(true);
              setDarkFailed(true);
            }}
            className="w-full h-full object-contain rounded-[8px]"
          />
        ) : (
          <>
            {usableLight && (
              <img
                src={usableLight}
                alt={cleanName}
                referrerPolicy="no-referrer"
                onError={() => setLightFailed(true)}
                className="block dark:hidden w-full h-full object-contain rounded-[8px]"
              />
            )}
            {usableDark && (
              <img
                src={usableDark}
                alt={cleanName}
                referrerPolicy="no-referrer"
                onError={() => setDarkFailed(true)}
                className="hidden dark:block w-full h-full object-contain rounded-[8px]"
              />
            )}
          </>
        )}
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
