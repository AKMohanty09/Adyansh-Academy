import { useEffect, useState } from 'react';

interface StudentAvatarProps {
  name: string;
  avatarUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<StudentAvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[10px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-18 h-18 sm:w-20 sm:h-20 text-xl',
};

export function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ST';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

export function StudentAvatar({
  name,
  avatarUrl,
  size = 'md',
  className = '',
}: StudentAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [avatarUrl]);

  const initials = getInitials(name);
  const sizeClass = SIZE_CLASSES[size];

  return (
    <div
      className={`${sizeClass} rounded-full overflow-hidden shrink-0 inline-flex items-center justify-center bg-gradient-to-br from-[#324B67] via-[#1D2C37] to-[#0E1D28] text-primary font-display font-bold select-none border border-outline-variant/60 ${className}`}
    >
      {avatarUrl && !failed ? (
        <img
          src={avatarUrl}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span aria-hidden="true">{initials}</span>
      )}
    </div>
  );
}
