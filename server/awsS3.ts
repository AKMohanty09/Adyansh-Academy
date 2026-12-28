import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { extractAwsIvsChannelIdFromArn, sanitizeS3ObjectKey } from '../src/utils/liveClassroom.ts';

function getAwsS3Env() {
  const region = (process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || '').trim();
  const accessKeyId = (process.env.AWS_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.AWS_SECRET_ACCESS_KEY || '').trim();
  const bucket = (process.env.AWS_S3_BUCKET || '').trim();
  const cloudfrontDomain = (process.env.AWS_CLOUDFRONT_DOMAIN || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  return { region, accessKeyId, secretAccessKey, bucket, cloudfrontDomain };
}

let cachedClientKey = '';
let cachedS3Client: S3Client | null = null;

function getS3Client(): { client: S3Client; bucket: string } | null {
  const env = getAwsS3Env();
  if (!env.region || !env.accessKeyId || !env.secretAccessKey || !env.bucket) return null;
  const key = `${env.region}:${env.accessKeyId}:${env.secretAccessKey}:${env.bucket}`;
  if (!cachedS3Client || cachedClientKey !== key) {
    cachedS3Client = new S3Client({
      region: env.region,
      credentials: {
        accessKeyId: env.accessKeyId,
        secretAccessKey: env.secretAccessKey,
      },
    });
    cachedClientKey = key;
  }
  return { client: cachedS3Client, bucket: env.bucket };
}

export function isAwsS3Configured(): boolean {
  const env = getAwsS3Env();
  return Boolean(env.region && env.accessKeyId && env.secretAccessKey && env.bucket);
}

export function getAwsS3ConfigStatus(): {
  configured: boolean;
  bucket: string | null;
  region: string | null;
  detail: string;
} {
  const env = getAwsS3Env();
  if (!env.region || !env.accessKeyId || !env.secretAccessKey || !env.bucket) {
    const missing: string[] = [];
    if (!env.region) missing.push('AWS_REGION');
    if (!env.bucket) missing.push('AWS_S3_BUCKET');
    if (!env.accessKeyId) missing.push('AWS_ACCESS_KEY_ID');
    if (!env.secretAccessKey) missing.push('AWS_SECRET_ACCESS_KEY');
    return {
      configured: false,
      bucket: null,
      region: env.region || null,
      detail: `AWS S3 private storage not configured yet (missing: ${missing.join(', ')}).`,
    };
  }
  return {
    configured: true,
    bucket: env.bucket,
    region: env.region,
    detail: `AWS S3 bucket "${env.bucket}" (${env.region}) connected.`,
  };
}

export async function createAwsS3PresignedUrl(params: {
  method: 'GET' | 'PUT';
  key: string;
  contentType?: string;
  expiresInSeconds?: number;
}): Promise<string> {
  const safeKey = sanitizeS3ObjectKey(params.key);
  if (!safeKey) {
    throw new Error('Invalid AWS S3 object key.');
  }
  const conn = getS3Client();
  if (!conn) {
    throw new Error(getAwsS3ConfigStatus().detail);
  }
  const expiresIn = Math.max(60, Math.min(7 * 24 * 3600, Math.round(params.expiresInSeconds || 3600)));
  const command =
    params.method === 'PUT'
      ? new PutObjectCommand({
          Bucket: conn.bucket,
          Key: safeKey,
          ...(params.contentType ? { ContentType: params.contentType } : {}),
        })
      : new GetObjectCommand({
          Bucket: conn.bucket,
          Key: safeKey,
        });
  return getSignedUrl(conn.client, command, { expiresIn });
}

export async function putAwsS3Object(params: {
  key: string;
  body: Buffer;
  contentType: string;
}): Promise<{ ok: boolean; error?: string }> {
  const safeKey = sanitizeS3ObjectKey(params.key);
  if (!safeKey) return { ok: false, error: 'Invalid AWS S3 object key.' };
  const conn = getS3Client();
  if (!conn) return { ok: false, error: getAwsS3ConfigStatus().detail };
  try {
    await conn.client.send(
      new PutObjectCommand({
        Bucket: conn.bucket,
        Key: safeKey,
        Body: params.body,
        ContentType: params.contentType,
      }),
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'AWS S3 upload failed.' };
  }
}

const MAX_PROXY_BYTES = 50 * 1024 * 1024;

export async function getAwsS3ObjectBuffer(
  key: string,
  maxBytes = MAX_PROXY_BYTES,
): Promise<{
  ok: boolean;
  buffer?: Buffer;
  contentType?: string;
  error?: string;
}> {
  const safeKey = sanitizeS3ObjectKey(key);
  if (!safeKey) return { ok: false, error: 'Invalid AWS S3 object key.' };
  const conn = getS3Client();
  if (!conn) return { ok: false, error: getAwsS3ConfigStatus().detail };
  try {
    const out = await conn.client.send(
      new GetObjectCommand({
        Bucket: conn.bucket,
        Key: safeKey,
      }),
    );
    if (out.ContentLength && out.ContentLength > maxBytes) {
      return { ok: false, error: 'Object exceeds maximum proxy transfer size.' };
    }
    const bytes = await out.Body?.transformToByteArray();
    if (!bytes) return { ok: false, error: 'Empty object returned from AWS S3.' };
    const buf = Buffer.from(bytes);
    if (buf.length > maxBytes) {
      return { ok: false, error: 'Object exceeds maximum proxy transfer size.' };
    }
    return {
      ok: true,
      buffer: buf,
      contentType: out.ContentType || 'application/octet-stream',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not fetch object from AWS S3.';
    const notFound = /NoSuchKey|NotFound|404/i.test(msg);
    return {
      ok: false,
      error: notFound ? 'File not found in AWS S3 storage.' : msg,
    };
  }
}

export async function headAwsS3Object(key: string): Promise<{
  ok: boolean;
  sizeBytes?: number;
  contentType?: string;
}> {
  const safeKey = sanitizeS3ObjectKey(key);
  if (!safeKey) return { ok: false };
  const conn = getS3Client();
  if (!conn) return { ok: false };
  try {
    const out = await conn.client.send(
      new HeadObjectCommand({
        Bucket: conn.bucket,
        Key: safeKey,
      }),
    );
    return {
      ok: true,
      sizeBytes: typeof out.ContentLength === 'number' && out.ContentLength > 0 ? out.ContentLength : undefined,
      contentType: out.ContentType || undefined,
    };
  } catch {
    return { ok: false };
  }
}

export async function deleteAwsS3ObjectSafely(key: string | undefined): Promise<void> {
  if (!key) return;
  const safeKey = sanitizeS3ObjectKey(key);
  if (!safeKey) return;
  const conn = getS3Client();
  if (!conn) return;
  try {
    await conn.client.send(
      new DeleteObjectCommand({
        Bucket: conn.bucket,
        Key: safeKey,
      }),
    );
  } catch (err) {
    console.warn('[AWS S3] Delete object warning:', err instanceof Error ? err.message : err);
  }
}

export interface AwsIvsS3RecordingItem {
  s3Key: string;
  sizeBytes: number;
  lastModified: string;
  label: string;
}

/**
 * Lists automatic AWS IVS HLS master playlists recorded into this bucket under `ivs/v1/...`.
 */
export async function listAwsIvsS3Recordings(channelArn: string): Promise<{
  ok: boolean;
  videos: AwsIvsS3RecordingItem[];
  error?: string;
}> {
  const conn = getS3Client();
  if (!conn) {
    return { ok: false, videos: [], error: getAwsS3ConfigStatus().detail };
  }
  const channelId = extractAwsIvsChannelIdFromArn(channelArn);
  if (!channelId) {
    return { ok: true, videos: [] };
  }
  try {
    const out = await conn.client.send(
      new ListObjectsV2Command({
        Bucket: conn.bucket,
        Prefix: 'ivs/',
        MaxKeys: 500,
      }),
    );
    const items: AwsIvsS3RecordingItem[] = (out.Contents || [])
      .filter((obj) => {
        const key = obj.Key || '';
        return (
          key.includes(`/${channelId}/`) &&
          (key.endsWith('/media/hls/master.m3u8') || key.endsWith('/master.m3u8'))
        );
      })
      .map((obj) => {
        const key = String(obj.Key);
        const modIso = obj.LastModified ? obj.LastModified.toISOString() : '';
        return {
          s3Key: key,
          sizeBytes: Number(obj.Size || 0),
          lastModified: modIso,
          label: modIso
            ? `IVS Recording (${new Date(modIso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })})`
            : key.split('/').slice(-4).join('/'),
        };
      })
      .sort((a, b) => b.lastModified.localeCompare(a.lastModified));

    return { ok: true, videos: items };
  } catch (err) {
    return {
      ok: false,
      videos: [],
      error: err instanceof Error ? err.message : 'Could not scan AWS S3 for IVS recordings.',
    };
  }
}
