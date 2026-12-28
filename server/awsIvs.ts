import crypto from 'node:crypto';
import {
  CreateChannelCommand,
  CreateRecordingConfigurationCommand,
  DeleteChannelCommand,
  GetChannelCommand,
  GetRecordingConfigurationCommand,
  GetStreamCommand,
  IvsClient,
  ListRecordingConfigurationsCommand,
  UpdateChannelCommand,
} from '@aws-sdk/client-ivs';

function getAwsIvsEnv() {
  const region = (process.env.AWS_IVS_REGION || process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || '').trim();
  const accessKeyId = (process.env.AWS_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.AWS_SECRET_ACCESS_KEY || '').trim();
  const s3Bucket = (process.env.AWS_S3_BUCKET || '').trim();
  const recordingConfigurationArn = (process.env.AWS_IVS_RECORDING_CONFIG_ARN || '').trim();
  const playbackKeyArn = (process.env.AWS_IVS_PLAYBACK_KEY_ARN || '').trim();
  const playbackPrivateKeyRaw = (process.env.AWS_IVS_PLAYBACK_PRIVATE_KEY || '').trim();
  return {
    region,
    accessKeyId,
    secretAccessKey,
    s3Bucket,
    recordingConfigurationArn,
    playbackKeyArn,
    playbackPrivateKeyRaw,
  };
}

let cachedIvsClientKey = '';
let cachedIvsClient: IvsClient | null = null;
let cachedAutoRecordingBucket = '';
let cachedAutoRecordingArn = '';

function getIvsClient(): IvsClient | null {
  const env = getAwsIvsEnv();
  if (!env.region || !env.accessKeyId || !env.secretAccessKey) return null;
  const key = `${env.region}:${env.accessKeyId}:${env.secretAccessKey}`;
  if (!cachedIvsClient || cachedIvsClientKey !== key) {
    cachedIvsClient = new IvsClient({
      region: env.region,
      credentials: {
        accessKeyId: env.accessKeyId,
        secretAccessKey: env.secretAccessKey,
      },
    });
    cachedIvsClientKey = key;
    cachedAutoRecordingBucket = '';
    cachedAutoRecordingArn = '';
  }
  return cachedIvsClient;
}

export function isAwsIvsConfigured(): boolean {
  const env = getAwsIvsEnv();
  return Boolean(env.region && env.accessKeyId && env.secretAccessKey);
}

export function isAwsIvsPlaybackAuthConfigured(): boolean {
  const env = getAwsIvsEnv();
  return Boolean(env.playbackKeyArn && env.playbackPrivateKeyRaw);
}

export function getAwsIvsConfigStatus(): {
  configured: boolean;
  region: string | null;
  recordingConfigured: boolean;
  playbackAuthConfigured: boolean;
  detail: string;
} {
  const env = getAwsIvsEnv();
  if (!env.region || !env.accessKeyId || !env.secretAccessKey) {
    const missing: string[] = [];
    if (!env.region) missing.push('AWS_REGION / AWS_IVS_REGION');
    if (!env.accessKeyId) missing.push('AWS_ACCESS_KEY_ID');
    if (!env.secretAccessKey) missing.push('AWS_SECRET_ACCESS_KEY');
    return {
      configured: false,
      region: env.region || null,
      recordingConfigured: false,
      playbackAuthConfigured: false,
      detail: `AWS IVS live streaming not configured yet (missing: ${missing.join(', ')}).`,
    };
  }
  const hasAutoRecording = Boolean(env.recordingConfigurationArn || cachedAutoRecordingArn || env.s3Bucket);
  return {
    configured: true,
    region: env.region,
    recordingConfigured: hasAutoRecording,
    playbackAuthConfigured: isAwsIvsPlaybackAuthConfigured(),
    detail: `AWS IVS live streaming connected (${env.region})${
      hasAutoRecording
        ? ` — automatic AWS S3 live stream recording enabled${env.s3Bucket ? ` (${env.s3Bucket})` : ''}`
        : ''
    }.`,
  };
}

/**
 * Resolves the AWS IVS RecordingConfiguration ARN so live streams automatically record to AWS S3.
 * Uses AWS_IVS_RECORDING_CONFIG_ARN if set, or auto-discovers/creates one for AWS_S3_BUCKET.
 */
export async function ensureAwsIvsS3RecordingConfigArn(): Promise<string | null> {
  const env = getAwsIvsEnv();
  if (env.recordingConfigurationArn) return env.recordingConfigurationArn;
  if (!env.s3Bucket) return null;
  const cacheKey = `${env.region}:${env.s3Bucket}`;
  if (cachedAutoRecordingArn && cachedAutoRecordingBucket === cacheKey) {
    return cachedAutoRecordingArn;
  }
  const client = getIvsClient();
  if (!client) return null;

  try {
    const listed = await client.send(new ListRecordingConfigurationsCommand({ maxResults: 50 }));
    const matching = (listed.recordingConfigurations || []).find(
      (rc) =>
        rc.state === 'ACTIVE' &&
        rc.destinationConfiguration?.s3?.bucketName === env.s3Bucket &&
        rc.arn,
    );
    if (matching?.arn) {
      cachedAutoRecordingBucket = cacheKey;
      cachedAutoRecordingArn = matching.arn;
      return matching.arn;
    }

    const configName = `adyansh-s3-${env.s3Bucket}`
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 128);

    const created = await client.send(
      new CreateRecordingConfigurationCommand({
        name: configName,
        destinationConfiguration: {
          s3: { bucketName: env.s3Bucket },
        },
        recordingReconnectWindowSeconds: 60,
      }),
    );
    const createdArn = created.recordingConfiguration?.arn || '';
    if (!createdArn) return null;

    // Poll briefly while AWS IVS transitions the RecordingConfiguration from CREATING to ACTIVE
    let state = created.recordingConfiguration?.state;
    for (let i = 0; i < 6 && state !== 'ACTIVE'; i++) {
      await new Promise((r) => setTimeout(r, 650));
      const check = await client.send(new GetRecordingConfigurationCommand({ arn: createdArn }));
      state = check.recordingConfiguration?.state;
      if (state === 'CREATE_FAILED') return null;
    }

    if (state === 'ACTIVE') {
      cachedAutoRecordingBucket = cacheKey;
      cachedAutoRecordingArn = createdArn;
      return createdArn;
    }
    return null;
  } catch (err) {
    console.warn(
      '[AWS IVS] Auto recording configuration lookup/creation skipped:',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

export async function ensureAwsIvsChannelRecordingAttached(channelArn: string): Promise<boolean> {
  if (!channelArn) return false;
  const client = getIvsClient();
  if (!client) return false;
  try {
    const existing = await client.send(new GetChannelCommand({ arn: channelArn }));
    if (existing.channel?.recordingConfigurationArn) return true;
    const recArn = await ensureAwsIvsS3RecordingConfigArn();
    if (!recArn) return false;
    await client.send(
      new UpdateChannelCommand({
        arn: channelArn,
        recordingConfigurationArn: recArn,
      }),
    );
    return true;
  } catch (err) {
    console.warn(
      '[AWS IVS] Could not attach S3 recording config to channel:',
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function decodePrivateKeyPem(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('BEGIN ')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  try {
    return Buffer.from(trimmed, 'base64').toString('utf8');
  } catch {
    return trimmed;
  }
}

/**
 * Generates an ES384 Playback Authorization JWT for private AWS IVS channels
 * when AWS_IVS_PLAYBACK_KEY_ARN & AWS_IVS_PLAYBACK_PRIVATE_KEY are configured.
 */
export function generateAwsIvsPlaybackToken(
  channelArn: string,
  expiresInSeconds = 7200,
): string | null {
  const env = getAwsIvsEnv();
  if (!env.playbackKeyArn || !env.playbackPrivateKeyRaw || !channelArn) return null;
  try {
    const pem = decodePrivateKeyPem(env.playbackPrivateKeyRaw);
    const privateKey = crypto.createPrivateKey(pem);
    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = nowSec + Math.max(60, Math.min(12 * 3600, Math.round(expiresInSeconds)));
    const header = base64Url(JSON.stringify({ alg: 'ES384', typ: 'JWT' }));
    const payload = base64Url(
      JSON.stringify({
        'aws:channel-arn': channelArn,
        'aws:access-control-allow-origin': '*',
        exp: expSec,
      }),
    );
    const signingInput = `${header}.${payload}`;
    const sig = crypto.sign('sha384', Buffer.from(signingInput, 'utf8'), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    return `${signingInput}.${base64Url(sig)}`;
  } catch (err) {
    console.warn('[AWS IVS] Playback token signing failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

export function buildAwsIvsPlaybackUrl(playbackUrl: string, playbackToken?: string | null): string {
  if (!playbackUrl) return '';
  if (!playbackToken) return playbackUrl;
  const sep = playbackUrl.includes('?') ? '&' : '?';
  return `${playbackUrl}${sep}token=${encodeURIComponent(playbackToken)}`;
}

export interface ProvisionedAwsIvsChannel {
  channelArn: string;
  ingestEndpoint: string;
  rtmpsUrl: string;
  streamKey: string;
  playbackUrl: string;
}

export async function createAwsIvsChannel(title: string): Promise<{
  ok: boolean;
  channel?: ProvisionedAwsIvsChannel;
  error?: string;
}> {
  const client = getIvsClient();
  if (!client) {
    return { ok: false, error: getAwsIvsConfigStatus().detail };
  }
  try {
    const safeName = title
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 120) || 'adyansh-live-class';

    const recConfigArn = await ensureAwsIvsS3RecordingConfigArn();

    const out = await client.send(
      new CreateChannelCommand({
        name: safeName,
        latencyMode: 'LOW',
        type: 'STANDARD',
        authorized: isAwsIvsPlaybackAuthConfigured(),
        ...(recConfigArn ? { recordingConfigurationArn: recConfigArn } : {}),
      }),
    );

    const arn = out.channel?.arn || '';
    const ingestEndpoint = out.channel?.ingestEndpoint || '';
    const playbackUrl = out.channel?.playbackUrl || '';
    const streamKey = out.streamKey?.value || '';

    if (!arn || !ingestEndpoint || !playbackUrl || !streamKey) {
      return { ok: false, error: 'AWS IVS did not return complete channel credentials.' };
    }

    return {
      ok: true,
      channel: {
        channelArn: arn,
        ingestEndpoint,
        rtmpsUrl: `rtmps://${ingestEndpoint}:443/app/`,
        streamKey,
        playbackUrl,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to create AWS IVS live channel.',
    };
  }
}

export async function getAwsIvsStreamStatus(channelArn: string): Promise<{
  connected: boolean;
  state: string;
}> {
  const client = getIvsClient();
  if (!client || !channelArn) {
    return { connected: false, state: 'unconfigured' };
  }
  try {
    const out = await client.send(
      new GetStreamCommand({
        channelArn,
      }),
    );
    const state = out.stream?.state || 'OFFLINE';
    return {
      connected: state === 'LIVE',
      state,
    };
  } catch (err) {
    // ChannelNotBroadcasting is the normal IVS response when offline
    const msg = err instanceof Error ? err.message : '';
    if (/ChannelNotBroadcasting|ResourceNotFound/i.test(msg)) {
      return { connected: false, state: 'OFFLINE' };
    }
    return { connected: false, state: 'UNKNOWN' };
  }
}

export async function deleteAwsIvsChannelSafely(channelArn: string | undefined): Promise<void> {
  if (!channelArn) return;
  const client = getIvsClient();
  if (!client) return;
  try {
    await client.send(new DeleteChannelCommand({ arn: channelArn }));
  } catch {
    // Non-fatal cleanup
  }
}
