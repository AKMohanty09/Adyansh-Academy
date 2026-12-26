export interface BrandLogoInput {
  logoUrl?: string;
  logoUrlLight?: string;
  logoUrlDark?: string;
}

export interface ResolvedBrandLogos {
  lightSrc: string;
  darkSrc: string;
  primarySrc: string;
}

function cleanLogo(value?: string): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveBrandLogos(input?: BrandLogoInput | null): ResolvedBrandLogos {
  const light = cleanLogo(input?.logoUrlLight);
  const dark = cleanLogo(input?.logoUrlDark);
  const legacy = cleanLogo(input?.logoUrl);

  const lightSrc = light || legacy || dark;
  const darkSrc = dark || legacy || light;
  const primarySrc = light || legacy || dark;

  return {
    lightSrc,
    darkSrc,
    primarySrc,
  };
}

export function resolveThemeLogo(input: BrandLogoInput | null | undefined, isDark: boolean): string {
  const { lightSrc, darkSrc } = resolveBrandLogos(input);
  return isDark ? darkSrc : lightSrc;
}
