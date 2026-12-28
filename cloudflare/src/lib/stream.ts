import type { Env } from '../types.ts';

export function isCloudflareStreamConfigured(env: Env): boolean {
  return Boolean(env.CF_ACCOUNT_ID?.trim() && env.CF_STREAM_API_TOKEN?.trim());
}

export function isStreamSignedPlaybackConfigured(env: Env): boolean {
  return Boolean(isCloudflareStreamConfigured(env) && env.CF_STREAM_SIGNING_KEY_ID?.trim());
}

export interface CreatedLiveInput {
  uid: string;
  rtmpsUrl: string;
  streamKey: string;
  playbackUid: string;
}

/**
 * Provisions a Cloudflare Stream Live Input configured for one-way OBS Studio broadcasting
 * with automatic recording enabled. Never returns credentials to students.
 */
export async function createStreamLiveInput(
  env: Env,
  params: { title: string; classId: string; courseId: string; autoRecord: boolean; requireSignedUrls: boolean },
): Promise<CreatedLiveInput> {
  if (!isCloudflareStreamConfigured(env)) {
    throw new Error('Cloudflare Stream is not configured. Set CF_ACCOUNT_ID and CF_STREAM_API_TOKEN secrets.');
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID!.trim())}/stream/live_inputs`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.CF_STREAM_API_TOKEN!.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      meta: {
        name: params.title.slice(0, 120),
        classId: params.classId,
        courseId: params.courseId,
      },
      recording: {
        mode: params.autoRecord ? 'automatic' : 'off',
        timeoutSeconds: 60,
        requireSignedURLs: params.requireSignedUrls,
      },
      preferLowLatency: true,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Cloudflare Stream API error (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    success?: boolean;
    result?: {
      uid?: string;
      rtmps?: { url?: string; streamKey?: string };
    };
  };
  const uid = data.result?.uid;
  const rtmpsUrl = data.result?.rtmps?.url;
  const streamKey = data.result?.rtmps?.streamKey;
  if (!data.success || !uid || !rtmpsUrl || !streamKey) {
    throw new Error('Cloudflare Stream returned an incomplete live input response.');
  }
  return {
    uid,
    rtmpsUrl,
    streamKey,
    playbackUid: uid,
  };
}

/**
 * Generates a short-lived signed playback token for an authorized enrolled student
 * via Cloudflare Stream's token endpoint. Falls back to raw UID only when signed URLs are disabled.
 */
export async function issueStreamPlaybackToken(
  env: Env,
  videoOrInputUid: string,
  opts: { expSeconds?: number; studentId?: string } = {},
): Promise<{ token: string | null; hlsUrl: string; iframeUrl: string; signed: boolean }> {
  const safeUid = videoOrInputUid.trim();
  if (!isCloudflareStreamConfigured(env)) {
    throw new Error('Cloudflare Stream is not configured.');
  }
  const exp = Math.floor(Date.now() / 1000) + Math.max(300, Math.min(21600, opts.expSeconds ?? 7200));
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID!.trim())}/stream/${encodeURIComponent(safeUid)}/token`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.CF_STREAM_API_TOKEN!.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      exp,
      downloadable: false,
      accessRules: [{ type: 'any', action: 'allow' }],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stream playback token failed (${res.status}): ${errText.slice(0, 160)}`);
  }
  const payload = (await res.json()) as { success?: boolean; result?: { token?: string } };
  const token = payload.result?.token || null;
  if (!payload.success || !token) {
    throw new Error('Cloudflare Stream did not return a playback token.');
  }
  return {
    token,
    signed: true,
    hlsUrl: `https://videodelivery.net/${encodeURIComponent(token)}/manifest/video.m3u8`,
    iframeUrl: `https://iframe.videodelivery.net/${encodeURIComponent(token)}`,
  };
}
