import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AlertCircle, Calendar, Clock, Loader2, Video, X } from 'lucide-react';
import { createClassroomApi, getTokenForRole } from '../../lib/api';
import { formatRecordedVideoMeta } from '../../utils/liveClassroom';

interface InAppVideoPlayerProps {
  recordingId: string;
  liveClassId?: string | null;
  title: string;
  classStartedAt: string;
  classEndedAt?: string;
  role: 'admin' | 'teacher' | 'student';
  onClose: () => void;
}

interface PlaybackPayload {
  recording: {
    id: string;
    liveClassId?: string | null;
    title: string;
    classStartedAt: string;
    classEndedAt?: string;
    videoProvider: string;
  };
  playback: {
    provider: string;
    embedUrl: string;
    isDirectVideo: boolean;
    isHls: boolean;
  };
}

export function InAppVideoPlayer({
  recordingId,
  liveClassId,
  title,
  classStartedAt,
  classEndedAt,
  role,
  onClose,
}: InAppVideoPlayerProps) {
  const [data, setData] = useState<PlaybackPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const api = createClassroomApi(role);
    api
      .get<PlaybackPayload>(`/api/classroom/recordings/${encodeURIComponent(recordingId)}/playback`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load recorded lecture.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [recordingId, role]);

  // Attach Hls.js for private AWS IVS / HLS playlists with same-origin auth header scoping
  useEffect(() => {
    if (!data?.playback.isDirectVideo || !data.playback.isHls) return;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    const embedUrl = data.playback.embedUrl;
    const token = getTokenForRole(role);

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        xhrSetup(xhr, requestUrl) {
          try {
            const target = new URL(requestUrl, window.location.origin);
            // Attach portal auth ONLY to same-origin classroom HLS proxy routes — never to external URLs
            if (target.origin === window.location.origin && target.pathname.startsWith('/api/classroom/')) {
              if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
              xhr.setRequestHeader('X-Portal-Role', role);
              xhr.withCredentials = true;
            }
          } catch {
            // ignore URL parse error
          }
        },
      });
      hls.loadSource(embedUrl);
      hls.attachMedia(videoEl);
      return () => {
        hls.destroy();
      };
    }

    if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      const isInternalProxy = embedUrl.startsWith('/api/classroom/recordings/');
      if (isInternalProxy && token && role === 'student' && !embedUrl.includes('token=')) {
        const sep = embedUrl.includes('?') ? '&' : '?';
        videoEl.src = `${embedUrl}${sep}token=${encodeURIComponent(token)}`;
      } else {
        videoEl.src = embedUrl;
      }
    }
  }, [data, role]);

  const meta = formatRecordedVideoMeta({
    liveClassId: data?.recording?.liveClassId ?? liveClassId,
    classStartedAt: data?.recording?.classStartedAt || classStartedAt,
    classEndedAt: data?.recording?.classEndedAt ?? classEndedAt,
  });

  return (
    <div
      className="fixed inset-0 z-[90] flex flex-col bg-slate-950/95 text-slate-100"
      role="dialog"
      aria-modal="true"
      aria-label={`Recorded Video: ${title}`}
    >
      <header className="h-14 px-3 sm:px-5 border-b border-white/10 bg-slate-900/90 backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-[10px] bg-[var(--brand-soft)] text-[var(--brand-primary-light)] flex items-center justify-center shrink-0">
            <Video className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white truncate">{title}</h2>
            <p className="text-[11px] text-slate-400 flex items-center gap-2 truncate">
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3 h-3" /> {meta.dateLabel}
              </span>
              {meta.timeLabel && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {meta.timeLabel}
                </span>
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close video player"
          className="w-9 h-9 rounded-[10px] bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </header>

      <div className="flex-1 flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
        {loading && (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <Loader2 className="w-7 h-7 animate-spin text-[var(--brand-primary)]" />
            <p className="text-sm font-semibold text-white">Verifying course access &amp; loading player…</p>
          </div>
        )}

        {!loading && error && (
          <div className="max-w-md w-full rounded-[16px] border border-red-500/30 bg-red-950/30 p-5 text-center space-y-2">
            <AlertCircle className="w-7 h-7 text-red-400 mx-auto" />
            <h3 className="text-sm font-bold text-white">Playback Unavailable</h3>
            <p className="text-xs text-red-200/90 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 inline-flex items-center px-4 py-2 rounded-[10px] bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
            >
              Close Player
            </button>
          </div>
        )}

        {!loading && !error && data && (
          <div className="w-full max-w-5xl space-y-3">
            <div className="relative w-full aspect-video rounded-[16px] overflow-hidden bg-black border border-white/10 shadow-2xl">
              {data.playback.isDirectVideo ? (
                <video
                  ref={videoRef}
                  src={data.playback.isHls ? undefined : data.playback.embedUrl}
                  controls
                  playsInline
                  controlsList="nodownload"
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <iframe
                  src={data.playback.embedUrl}
                  title={title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  className="w-full h-full border-0"
                />
              )}
            </div>
            <p className="text-[11.5px] text-slate-400 text-center">
              {meta.isLiveRecording
                ? `Original live session date & time: ${meta.dateLabel} · ${meta.timeLabel}`
                : `Recorded lecture uploaded on ${meta.dateLabel}`}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
