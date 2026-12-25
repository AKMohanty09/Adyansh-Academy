import { useEffect, useState } from 'react';

/**
 * Delays updating a value until the user stops changing it for `delayMs`.
 * Prevents unnecessary API calls and heavy list re-filtering on every keystroke.
 */
export function useDebounce<T>(value: T, delayMs = 220): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), Math.max(0, delayMs));
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
