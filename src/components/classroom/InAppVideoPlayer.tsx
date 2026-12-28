import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import { AlertCircle, Calendar, Clock, RefreshCw, Video, X } from 'lucide-react';
import { createClassroomApi } from '../../lib/api';
import { formatRecordedVideoMeta, resolveVideoEmbedUrl } from '../../utils/liveClassroom';
import type { RecordedVideoProvider } from '../../shared/types';

interface InAppVideoPlayerProps {
  recordingId: string;
  liveClassId?: string | null;
  title: string;
  classStartedAt?: string;
  classEndedAt?: string;
  role: 'student' | 'admin' | 'teacher';
  onClose: () => void;
}

interface PlaybackPayload {
  id: string;
  title: string;
  videoProvider: RecordedVideoProvider;
  playbackUrl: string;
  thumbnailUrl?: string;
  classStartedAt?: string;
  classEndedAt?: string;
}

export function InAppVideoPlayer({
  recordingId,
  title,
  classStartedAt,
  classEndedAt,
  role,
  onClose,
}: InAppVideoPlayerProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [playback, setPlayback] = useState<PlaybackPayload | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const api = createClassroomApi(role);

    api
      .get<PlaybackPayload>(`/api/classroom/recordings/${encodeURIComponent(recordingId)}/playback`)
      .then((res) => {
        if (!active) return;
        setPlayback(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load lecture playback.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [recordingId, role, reloadSeq]);

  const playbackUrl = playback?.playbackUrl || '';
  const embedUrl = playback ? resolveVideoEmbedUrl(playback.videoProvider, playbackUrl) : null;
  const isHls =
    Boolean(playbackUrl) &&
    !embedUrl &&
    (playback?.videoProvider === 'aws_ivs' ||
      playback?.videoProvider === 'direct_hls' ||
      /\.m3u8(\?|$)/i.test(playbackUrl));

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !playbackUrl || embedUrl) return;

    let hls: Hls | null = null;
    let mediaRecoveryAttempts = 0;
    let networkRecoveryAttempts = 0;

    if (isHls) {
      if (el.canPlayType('application/vnd.apple.mpegurl')) {
        el.src = playbackUrl;
      } else if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          manifestLoadingMaxRetry: 4,
          levelLoadingMaxRetry: 4,
          fragLoadingMaxRetry: 5,
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (!data.fatal || !hls) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveryAttempts < 3) {
            networkRecoveryAttempts += 1;
            window.setTimeout(() => hls?.startLoad(), 1000 * networkRecoveryAttempts);
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryAttempts < 2) {
            mediaRecoveryAttempts += 1;
            hls.recoverMediaError();
          } else {
            setError('Video stream interrupted. Tap Retry to refresh your playback link.');
          }
        });
        hls.loadSource(playbackUrl);
        hls.attachMedia(el);
      } else {
        setError('Your browser does not support HLS video streaming.');
      }
    } else {
      el.src = playbackUrl;
    }

    return () => {
      hls?.destroy();
    };
  }, [playbackUrl, embedUrl, isHls]);

  const meta = formatRecordedVideoMeta({
    classStartedAt: playback?.classStartedAt || classStartedAt,
    classEndedAt: playback?.classEndedAt || classEndedAt,
    videoProvider: playback?.videoProvider,
  });

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-3 sm:p-6"
    >
      <div className="w-full max-w-4xl rounded-[20px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden shadow-2xl">
        <header className="px-4 py-3 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-on-surface truncate">
              {playback?.title || title}
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-outline tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3 h-3" /> {meta.dateLabel}
              </span>
              {meta.timeLabel && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {meta.timeLabel}
                </span>
              )}
              {meta.durationLabel && <span>Duration: {meta.durationLabel}</span>}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close video player"
            onClick={onClose}
            className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant flex items-center justify-center text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="aspect-video w-full bg-slate-950 relative flex items-center justify-center">
          {loading ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-slate-300 animate-pulse">
              <Video className="w-9 h-9 opacity-60" />
              <span className="text-xs font-medium">Loading lecture video...</span>
            </div>
          ) : error || !playbackUrl ? (
            <div className="max-w-sm px-6 text-center space-y-3 text-white">
              <div className="w-11 h-11 mx-auto rounded-full bg-red-500/20 text-red-300 flex items-center justify-center">
                <AlertCircle className="w-5 h-5" />
              </div>
              <p className="font-display text-sm font-bold">
                {error || 'Video stream URL is not available yet.'}
              </p>
              <button
                type="button"
                onClick={() => setReloadSeq((n) => n + 1)}
                className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry
              </button>
            </div>
          ) : embedUrl ? (
            <iframe
              title={playback?.title || title}
              src={embedUrl}
              allow="autoplay; fullscreen; picture-in-picture"
              allowFullScreen
              className="w-full h-full border-0"
            />
          ) : (
            <video
              ref={videoRef}
              controls
              playsInline
              poster={playback?.thumbnailUrl || undefined}
              className="w-full h-full bg-black"
            />
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
