import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  Shield,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import { getTokenForRole } from '../../lib/api';

// Configure PDF.js worker using the bundled package URL so Vite serves it cleanly
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

interface InAppPdfViewerProps {
  materialId: string;
  title: string;
  role: 'admin' | 'teacher' | 'student';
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
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1.1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});
  const pageContainerRefs = useRef<Record<number, HTMLDivElement | null>>({});

  useEffect(() => {
    let cancelled = false;
    let activeDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoading(true);
    setError('');
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);

    const loadPdf = async () => {
      try {
        const token = getTokenForRole(role);
        const headers: Record<string, string> = {
          'X-Portal-Role': role,
          'X-Requested-With': 'XMLHttpRequest',
        };
        if (token) headers.Authorization = `Bearer ${token}`;

        const res = await fetch(`/api/classroom/materials/${encodeURIComponent(materialId)}/stream`, {
          credentials: 'same-origin',
          headers,
          cache: 'no-store',
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `Failed to load PDF (${res.status}).`);
        }
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(buf),
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy().catch(() => {});
          return;
        }
        activeDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to open PDF document.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadPdf();
    return () => {
      cancelled = true;
      if (activeDoc) {
        const d = activeDoc as pdfjsLib.PDFDocumentProxy & { destroy?: () => Promise<void> };
        void d.destroy?.();
      }
    };
  }, [materialId, role]);

  // Render pages cleanly into canvases whenever doc or zoom changes
  useEffect(() => {
    if (!pdfDoc || numPages === 0) return;
    let cancelled = false;

    const renderAllPages = async () => {
      const containerWidth = Math.max(280, (scrollContainerRef.current?.clientWidth || 600) - 24);
      for (let pageNum = 1; pageNum <= numPages; pageNum++) {
        if (cancelled) return;
        const canvas = canvasRefs.current[pageNum];
        if (!canvas) continue;
        try {
          const page = await pdfDoc.getPage(pageNum);
          if (cancelled) return;
          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = containerWidth / baseViewport.width;
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const scale = Math.max(0.5, Math.min(3, fitScale * zoom));
          const viewport = page.getViewport({ scale: scale * dpr });
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
          canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        } catch {
          // Ignore single-page race during rapid zoom changes
        }
      }
    };

    void renderAllPages();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, numPages, zoom]);

  // Track visible page number during vertical scroll
  const handleScroll = () => {
    const scroller = scrollContainerRef.current;
    if (!scroller || numPages === 0) return;
    const center = scroller.scrollTop + scroller.clientHeight * 0.35;
    let bestPage = 1;
    for (let i = 1; i <= numPages; i++) {
      const el = pageContainerRefs.current[i];
      if (!el) continue;
      if (el.offsetTop <= center) bestPage = i;
    }
    setCurrentPage(bestPage);
  };

  const jumpToPage = (pageNum: number) => {
    const target = Math.max(1, Math.min(numPages, pageNum));
    setCurrentPage(target);
    const el = pageContainerRefs.current[target];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const safeWatermark = (watermarkText || 'Adyansh Academy • Protected').trim();

  return (
    <div
      className="fixed inset-0 z-[90] flex flex-col bg-slate-950/95 text-slate-100 select-none"
      onContextMenu={(e) => e.preventDefault()}
      role="dialog"
      aria-modal="true"
      aria-label={`PDF Viewer: ${title}`}
    >
      {/* Top Toolbar — intentionally NO download or print buttons */}
      <header className="h-14 px-3 sm:px-4 border-b border-white/10 bg-slate-900/90 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-[10px] bg-[var(--brand-soft)] text-[var(--brand-primary-light)] flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white truncate">{title}</h2>
            <p className="text-[10.5px] text-slate-400 flex items-center gap-1 truncate">
              <Shield className="w-3 h-3 shrink-0" />
              Protected in-app reader
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {numPages > 0 && (
            <>
              <div className="hidden sm:flex items-center gap-1 rounded-[10px] bg-white/5 border border-white/10 px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => jumpToPage(currentPage - 1)}
                  disabled={currentPage <= 1}
                  aria-label="Previous page"
                  className="p-1 rounded-[7px] hover:bg-white/10 disabled:opacity-35 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-semibold tabular-nums px-1.5">
                  {currentPage} / {numPages}
                </span>
                <button
                  type="button"
                  onClick={() => jumpToPage(currentPage + 1)}
                  disabled={currentPage >= numPages}
                  aria-label="Next page"
                  className="p-1 rounded-[7px] hover:bg-white/10 disabled:opacity-35 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-0.5 rounded-[10px] bg-white/5 border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
                  aria-label="Zoom out"
                  className="p-1 rounded-[7px] hover:bg-white/10 cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="hidden xs:inline text-[11px] font-semibold tabular-nums px-1">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
                  aria-label="Zoom in"
                  className="p-1 rounded-[7px] hover:bg-white/10 cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PDF viewer"
            className="w-9 h-9 rounded-[10px] bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Scrollable Reader */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overflow-x-auto p-3 sm:p-5 flex flex-col items-center gap-4"
      >
        {loading && (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
            <Loader2 className="w-7 h-7 animate-spin text-[var(--brand-primary)]" />
            <p className="text-sm font-semibold text-white">Opening document securely…</p>
            <p className="text-xs text-slate-400">Verifying course access and loading pages</p>
          </div>
        )}

        {!loading && error && (
          <div className="max-w-md w-full my-16 rounded-[16px] border border-red-500/30 bg-red-950/30 p-5 text-center space-y-2">
            <AlertCircle className="w-7 h-7 text-red-400 mx-auto" />
            <h3 className="text-sm font-bold text-white">Unable to open PDF</h3>
            <p className="text-xs text-red-200/90 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 inline-flex items-center px-4 py-2 rounded-[10px] bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
            >
              Close Reader
            </button>
          </div>
        )}

        {!loading &&
          !error &&
          Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => (
            <div
              key={pageNum}
              ref={(el) => {
                pageContainerRefs.current[pageNum] = el;
              }}
              className="relative rounded-[12px] overflow-hidden shadow-2xl border border-white/10 bg-white shrink-0"
            >
              <canvas
                ref={(el) => {
                  canvasRefs.current[pageNum] = el;
                }}
                className="block max-w-none"
              />
              {/* Student-specific translucent diagonal watermark overlay */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden grid grid-cols-2 grid-rows-3 place-items-center opacity-[0.13]"
              >
                {Array.from({ length: 6 }).map((_, wIdx) => (
                  <span
                    key={wIdx}
                    className="text-[11px] sm:text-xs font-bold tracking-wider uppercase text-slate-900 -rotate-24 whitespace-nowrap px-2"
                  >
                    {safeWatermark}
                  </span>
                ))}
              </div>
              <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-[6px] bg-slate-900/75 text-[10px] font-semibold text-white tabular-nums">
                Page {pageNum} of {numPages}
              </div>
            </div>
          ))}
      </div>

      {/* Compact mobile page navigation bar */}
      {numPages > 0 && (
        <div className="sm:hidden h-12 px-3 border-t border-white/10 bg-slate-900/95 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => jumpToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            className="px-3 py-1.5 rounded-[8px] bg-white/10 disabled:opacity-35 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" /> Prev
          </button>
          <span className="text-xs font-semibold tabular-nums text-slate-200">
            Page {currentPage} / {numPages}
          </span>
          <button
            type="button"
            onClick={() => jumpToPage(currentPage + 1)}
            disabled={currentPage >= numPages}
            className="px-3 py-1.5 rounded-[8px] bg-white/10 disabled:opacity-35 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            Next <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
