import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, FileText, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { getTokenForRole } from '../../lib/api';

interface InAppPdfViewerProps {
  materialId: string;
  title: string;
  role: 'student' | 'admin' | 'teacher';
  watermarkText?: string;
  onClose: () => void;
}

export function InAppPdfViewer({
  materialId,
  title,
  role,
  watermarkText,
  onClose,
}: InAppPdfViewerProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [blobUrl, setBlobUrl] = useState('');
  const [mimeType, setMimeType] = useState('application/pdf');
  const [zoom, setZoom] = useState(100);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    let active = true;
    let objectUrl = '';

    async function loadDocument() {
      setLoading(true);
      setError('');
      try {
        const token = getTokenForRole(role);
        const headers: Record<string, string> = {
          'X-Portal-Role': role,
          'X-Requested-With': 'XMLHttpRequest',
        };
        if (token) headers.Authorization = `Bearer ${token}`;

        const res = await fetch(
          `/api/classroom/materials/${encodeURIComponent(materialId)}/view`,
          {
            credentials: 'same-origin',
            headers,
          },
        );
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(
            (payload as { error?: string }).error || `Unable to open document (${res.status})`,
          );
        }

        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setMimeType(blob.type || 'application/pdf');
        setBlobUrl(objectUrl);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load document.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadDocument();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [materialId, role, reloadSeq]);

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[120] flex flex-col bg-slate-950/85 backdrop-blur-sm text-slate-900 dark:text-on-surface"
    >
      {/* Top Toolbar */}
      <header className="shrink-0 h-14 px-4 bg-white dark:bg-surface-container border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-[10px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate">
            {title}
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {mimeType.startsWith('image/') && (
            <>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(50, z - 25))}
                className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant flex items-center justify-center text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-semibold tabular-nums px-1.5 text-slate-600 dark:text-on-surface-variant">
                {zoom}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(200, z + 25))}
                className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant flex items-center justify-center text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </>
          )}
          <button
            type="button"
            aria-label="Close document viewer"
            onClick={onClose}
            className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant flex items-center justify-center text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="relative flex-1 overflow-auto bg-slate-100 dark:bg-surface-lowest flex items-center justify-center p-2 sm:p-4">
        {loading ? (
          <div className="w-full max-w-3xl h-[75vh] rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-6 space-y-4 animate-pulse">
            <div className="h-5 w-1/3 rounded bg-slate-200 dark:bg-surface-high" />
            <div className="h-4 w-2/3 rounded bg-slate-200 dark:bg-surface-high" />
            <div className="h-[58vh] w-full rounded-[12px] bg-slate-100 dark:bg-surface-high" />
          </div>
        ) : error ? (
          <div className="max-w-md w-full p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
            <div className="w-11 h-11 mx-auto rounded-full bg-red-100 dark:bg-error-container text-red-600 dark:text-error flex items-center justify-center">
              <AlertCircle className="w-5 h-5" />
            </div>
            <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
              Could not open document
            </p>
            <p className="text-xs text-slate-600 dark:text-on-surface-variant">{error}</p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReloadSeq((n) => n + 1)}
                className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry
              </button>
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : mimeType.startsWith('image/') ? (
          <div className="max-w-full max-h-full overflow-auto rounded-[12px] bg-white dark:bg-surface-container p-2">
            <img
              src={blobUrl}
              alt={title}
              style={{ width: `${zoom}%`, maxWidth: 'none' }}
              className="mx-auto rounded-[8px]"
            />
          </div>
        ) : (
          <iframe
            title={title}
            src={`${blobUrl}#toolbar=0&navpanes=0`}
            className="w-full h-full max-w-5xl rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white"
          />
        )}

        {watermarkText && !loading && !error && (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none absolute inset-0 flex items-center justify-center overflow-hidden opacity-15"
          >
            <span className="-rotate-24 text-xs sm:text-sm font-bold tracking-[0.14em] uppercase text-slate-700 dark:text-white whitespace-nowrap">
              {watermarkText}
            </span>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
