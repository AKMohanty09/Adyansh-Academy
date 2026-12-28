export interface FormattedClassDateTime {
  dateLabel: string;
  timeLabel: string;
}

export function formatClassDateAndTime(isoOrDate?: string): FormattedClassDateTime {
  if (!isoOrDate) {
    return { dateLabel: 'TBA', timeLabel: 'Scheduled' };
  }
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) {
    return { dateLabel: String(isoOrDate), timeLabel: 'Scheduled' };
  }

  const dateLabel = dt.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timeLabel = dt.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return { dateLabel, timeLabel };
}

export interface RecordedVideoMeta {
  dateLabel: string;
  timeLabel?: string;
  durationLabel?: string;
}

export function formatRecordedVideoMeta(rv: {
  classStartedAt?: string;
  classEndedAt?: string;
  createdAt?: string;
  videoProvider?: string;
}): RecordedVideoMeta {
  const startIso = rv.classStartedAt || rv.createdAt;
  const { dateLabel, timeLabel } = formatClassDateAndTime(startIso);

  let durationLabel: string | undefined;
  if (rv.classStartedAt && rv.classEndedAt) {
    const startMs = new Date(rv.classStartedAt).getTime();
    const endMs = new Date(rv.classEndedAt).getTime();
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const totalMins = Math.max(1, Math.round((endMs - startMs) / 60_000));
      const hours = Math.floor(totalMins / 60);
      const mins = totalMins % 60;
      durationLabel = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
    }
  }

  return {
    dateLabel,
    timeLabel: startIso ? timeLabel : undefined,
    ...(durationLabel ? { durationLabel } : {}),
  };
}

/**
 * Extracts the bare RTMPS ingest hostname regardless of whether a stored value
 * already includes `rtmps://` or `:443/app/`.
 */
export function normalizeIvsIngestHost(raw?: string | null): string {
  if (!raw) return '';
  let host = String(raw).trim();
  host = host.replace(/^(?:rtmps?:\/\/)+/i, '');
  host = host.replace(/\/.*$/, '');
  host = host.replace(/:\d+$/, '');
  return host.trim();
}

/**
 * Produces a canonical OBS Studio RTMPS ingest endpoint (`rtmps://<host>:443/app/`)
 * without double-wrapping existing `rtmps://` values.
 */
export function formatIvsRtmpsUrl(raw?: string | null): string {
  const host = normalizeIvsIngestHost(raw);
  if (!host) return '';
  return `rtmps://${host}:443/app/`;
}

/**
 * Converts a Google Drive share/view/open URL into a safe `/preview` iframe URL.
 */
export function toGoogleDrivePreviewUrl(rawUrl?: string | null): string | null {
  const url = String(rawUrl || '').trim();
  if (!url) return null;
  const fileMatch = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})/i);
  if (fileMatch?.[1]) {
    return `https://drive.google.com/file/d/${fileMatch[1]}/preview`;
  }
  const openMatch = url.match(/drive\.google\.com\/(?:open|uc)\?[^#]*\bid=([A-Za-z0-9_-]{10,})/i);
  if (openMatch?.[1]) {
    return `https://drive.google.com/file/d/${openMatch[1]}/preview`;
  }
  return null;
}

/**
 * Resolves an iframe embed URL for third-party video providers while blocking non-HTTP(S) schemes.
 */
export function resolveVideoEmbedUrl(provider: string, rawUrl: string): string | null {
  const url = String(rawUrl || '').trim();
  if (!url) return null;

  if (provider === 'google_drive' || /drive\.google\.com/i.test(url)) {
    const drivePreview = toGoogleDrivePreviewUrl(url);
    if (drivePreview) return drivePreview;
  }

  if (provider === 'youtube' || /youtube\.com|youtu\.be/i.test(url)) {
    const shortMatch = url.match(/youtu\.be\/([A-Za-z0-9_-]{6,})/);
    const watchMatch = url.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
    const embedMatch = url.match(/youtube\.com\/embed\/([A-Za-z0-9_-]{6,})/);
    const vid = embedMatch?.[1] || watchMatch?.[1] || shortMatch?.[1];
    if (vid) return `https://www.youtube-nocookie.com/embed/${vid}?rel=0&modestbranding=1`;
  }

  if (provider === 'vimeo' || /vimeo\.com/i.test(url)) {
    const match = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (match?.[1]) return `https://player.vimeo.com/video/${match[1]}`;
  }

  if (provider === 'custom_embed' || provider === 'bunny') {
    if (/^https?:\/\//i.test(url)) return url;
  }

  return null;
}

