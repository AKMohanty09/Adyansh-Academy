import { useCallback, useEffect, useRef, useState } from 'react';
import IVSBroadcastClient, {
  type AmazonIVSBroadcastClient,
  BroadcastClientEvents,
  ConnectionState,
} from 'amazon-ivs-web-broadcast';
import Hls from 'hls.js';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Maximize2,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  Radio,
  RefreshCw,
  Square,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { toast } from '../../utils/toastStore';

interface AwsLiveStageProps {
  actorRole: 'admin' | 'teacher' | 'student';
  isHost: boolean;
  liveStatus: 'scheduled' | 'live' | 'ended' | 'cancelled';
  playbackUrl: string;
  ingestEndpoint?: string;
  rtmpsUrl?: string;
  streamKey?: string;
  streamConnected?: boolean;
  endingClass: boolean;
  onEndClass: () => void;
  onStartClass?: () => void;
}

export function AwsLiveStage({
  isHost,
  liveStatus,
  playbackUrl,
  ingestEndpoint,
  rtmpsUrl,
  streamKey,
  streamConnected = false,
  endingClass,
  onEndClass,
  onStartClass,
}: AwsLiveStageProps) {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const studentVideoRef = useRef<HTMLVideoElement | null>(null);
  const broadcastClientRef = useRef<AmazonIVSBroadcastClient | null>(null);
  const activeVideoStreamRef = useRef<MediaStream | null>(null);
  const activeAudioStreamRef = useRef<MediaStream | null>(null);
  const screenShareStreamRef = useRef<MediaStream | null>(null);
  const hasScreenAudioRef = useRef(false);

  const [hostTab, setHostTab] = useState<'studio' | 'obs'>('studio');
  const [studioStatus, setStudioStatus] = useState<'idle' | 'ready' | 'connecting' | 'live' | 'error'>('idle');
  const [studioError, setStudioError] = useState('');
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [sharingScreen, setSharingScreen] = useState(false);

  const [showKey, setShowKey] = useState(false);
  const [copiedField, setCopiedField] = useState('');

  // Student HLS playback state
  const [hlsRetryNonce, setHlsRetryNonce] = useState(0);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerWaiting, setPlayerWaiting] = useState(true);
  const [mutedPlayback, setMutedPlayback] = useState(false);

  const stopTracks = (stream: MediaStream | null) => {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore track stop failure
      }
    }
  };

  const cleanupBroadcast = useCallback(() => {
    const client = broadcastClientRef.current;
    if (client) {
      try {
        client.stopBroadcast();
      } catch {
        // ignore stop when not active
      }
      try {
        client.detachPreview();
      } catch {
        // ignore detach errors
      }
      try {
        client.delete();
      } catch {
        // ignore cleanup errors
      }
      broadcastClientRef.current = null;
    }
    stopTracks(activeVideoStreamRef.current);
    stopTracks(activeAudioStreamRef.current);
    stopTracks(screenShareStreamRef.current);
    activeVideoStreamRef.current = null;
    activeAudioStreamRef.current = null;
    screenShareStreamRef.current = null;
    hasScreenAudioRef.current = false;
  }, []);

  // Initialize Host AWS IVS Web Broadcast Studio when hostTab === 'studio'
  useEffect(() => {
    if (!isHost || hostTab !== 'studio' || liveStatus === 'ended') {
      cleanupBroadcast();
      setStudioStatus('idle');
      return;
    }

    if (!IVSBroadcastClient.isSupported()) {
      setStudioStatus('error');
      setStudioError('Browser WebRTC broadcast is not supported here. Switch to the OBS Studio (RTMPS) tab.');
      return;
    }

    let cancelled = false;

    const initStudio = async () => {
      setStudioError('');
      setStudioStatus('idle');
      try {
        const client = IVSBroadcastClient.create({
          streamConfig: IVSBroadcastClient.STANDARD_LANDSCAPE,
        });
        broadcastClientRef.current = client;

        client.on(BroadcastClientEvents.CONNECTION_STATE_CHANGE, (state?: unknown) => {
          if (cancelled) return;
          const s = String(state || '');
          if (s === ConnectionState.CONNECTED) {
            setStudioStatus('live');
          } else if (s === ConnectionState.CONNECTING) {
            setStudioStatus('connecting');
          } else if (s === ConnectionState.FAILED) {
            setStudioStatus('error');
            setStudioError('Broadcast WebRTC connection failed. Check camera/network and retry.');
          } else if (s === ConnectionState.DISCONNECTED || s === ConnectionState.CLOSED) {
            setStudioStatus('ready');
          }
        });

        client.on(BroadcastClientEvents.ERROR, (err?: unknown) => {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : 'AWS IVS broadcast error occurred.';
          setStudioError(msg);
          setStudioStatus('error');
        });

        if (previewCanvasRef.current) {
          client.attachPreview(previewCanvasRef.current);
        }

        const media = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (cancelled) {
          stopTracks(media);
          return;
        }

        const videoStream = new MediaStream(media.getVideoTracks());
        const audioStream = new MediaStream(media.getAudioTracks());
        activeVideoStreamRef.current = videoStream;
        activeAudioStreamRef.current = audioStream;

        const { width, height } = client.getCanvasDimensions();
        if (videoStream.getVideoTracks().length > 0) {
          await client.addVideoInputDevice(videoStream, 'primary-video', {
            index: 0,
            width,
            height,
            x: 0,
            y: 0,
          });
        }
        if (audioStream.getAudioTracks().length > 0) {
          await client.addAudioInputDevice(audioStream, 'primary-mic');
        }

        setCameraOn(true);
        setMicOn(true);
        setSharingScreen(false);
        setStudioStatus('ready');
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Camera or microphone permission was denied. Allow access or use OBS Studio (RTMPS).';
        setStudioError(msg);
        setStudioStatus('error');
      }
    };

    void initStudio();

    return () => {
      cancelled = true;
      cleanupBroadcast();
    };
  }, [cleanupBroadcast, hostTab, isHost, liveStatus]);

  // Student HLS Playback via hls.js (with native Safari fallback + gentle retry while stream warms up)
  useEffect(() => {
    if (isHost || liveStatus === 'ended' || !playbackUrl) return;
    const videoEl = studentVideoRef.current;
    if (!videoEl) return;

    let hls: Hls | null = null;
    let retryTimer: number | null = null;
    let destroyed = false;

    setPlayerReady(false);
    setPlayerWaiting(true);

    const scheduleRetry = () => {
      if (destroyed || retryTimer !== null) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (!destroyed) {
          setHlsRetryNonce((n) => n + 1);
        }
      }, 5000);
    };

    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 60,
        liveSyncDurationCount: 2,
      });

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (destroyed) return;
        setPlayerReady(true);
        setPlayerWaiting(false);
        void videoEl.play().catch(() => {
          // Browser autoplay policy may require unmute interaction; keep player ready
        });
      });

      hls.on(Hls.Events.FRAG_LOADED, () => {
        if (!destroyed) {
          setPlayerReady(true);
          setPlayerWaiting(false);
        }
      });

      hls.on(Hls.Events.ERROR, (_evt, errData) => {
        if (destroyed || !errData.fatal) return;
        setPlayerWaiting(true);
        if (errData.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls?.recoverMediaError();
          return;
        }
        hls?.destroy();
        hls = null;
        scheduleRetry();
      });

      hls.loadSource(playbackUrl);
      hls.attachMedia(videoEl);
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = playbackUrl;
      const onLoaded = () => {
        if (destroyed) return;
        setPlayerReady(true);
        setPlayerWaiting(false);
        void videoEl.play().catch(() => {});
      };
      const onErr = () => {
        if (destroyed) return;
        setPlayerWaiting(true);
        scheduleRetry();
      };
      videoEl.addEventListener('loadedmetadata', onLoaded);
      videoEl.addEventListener('error', onErr);
      return () => {
        destroyed = true;
        if (retryTimer !== null) window.clearTimeout(retryTimer);
        videoEl.removeEventListener('loadedmetadata', onLoaded);
        videoEl.removeEventListener('error', onErr);
      };
    }

    return () => {
      destroyed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      hls?.destroy();
    };
  }, [hlsRetryNonce, isHost, liveStatus, playbackUrl]);

  const handleToggleCamera = () => {
    const client = broadcastClientRef.current;
    const videoStream = activeVideoStreamRef.current;
    if (!client || !videoStream) return;
    const next = !cameraOn;
    for (const track of videoStream.getVideoTracks()) {
      track.enabled = next;
    }
    try {
      if (next) client.enableVideo();
      else if (!sharingScreen) client.disableVideo();
    } catch {
      // ignore if stream paused
    }
    setCameraOn(next);
  };

  const handleToggleMic = () => {
    const client = broadcastClientRef.current;
    const audioStream = activeAudioStreamRef.current;
    if (!client || !audioStream) return;
    const next = !micOn;
    for (const track of audioStream.getAudioTracks()) {
      track.enabled = next;
    }
    try {
      if (next) client.enableAudio();
      else client.disableAudio();
    } catch {
      // ignore if stream paused
    }
    setMicOn(next);
  };

  const stopScreenShareAndRestoreCamera = useCallback(async () => {
    const client = broadcastClientRef.current;
    if (!client) return;
    try {
      client.removeVideoInputDevice('primary-video');
    } catch {
      // ignore missing device
    }
    if (hasScreenAudioRef.current) {
      try {
        client.removeAudioInputDevice('screen-audio');
      } catch {
        // ignore missing audio
      }
      hasScreenAudioRef.current = false;
    }
    stopTracks(screenShareStreamRef.current);
    screenShareStreamRef.current = null;

    if (activeVideoStreamRef.current && activeVideoStreamRef.current.getVideoTracks().length > 0) {
      const { width, height } = client.getCanvasDimensions();
      await client.addVideoInputDevice(activeVideoStreamRef.current, 'primary-video', {
        index: 0,
        width,
        height,
        x: 0,
        y: 0,
      });
      if (!cameraOn) {
        try {
          client.disableVideo();
        } catch {
          // ignore
        }
      } else {
        try {
          client.enableVideo();
        } catch {
          // ignore
        }
      }
    }
    setSharingScreen(false);
  }, [cameraOn]);

  const handleToggleScreenShare = async () => {
    const client = broadcastClientRef.current;
    if (!client) return;

    if (sharingScreen) {
      await stopScreenShareAndRestoreCamera();
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: true,
      });
      screenShareStreamRef.current = displayStream;

      const displayVideoTrack = displayStream.getVideoTracks()[0];
      if (!displayVideoTrack) {
        stopTracks(displayStream);
        screenShareStreamRef.current = null;
        return;
      }

      try {
        client.removeVideoInputDevice('primary-video');
      } catch {
        // ignore missing device
      }

      const { width, height } = client.getCanvasDimensions();
      await client.addVideoInputDevice(new MediaStream([displayVideoTrack]), 'primary-video', {
        index: 0,
        width,
        height,
        x: 0,
        y: 0,
      });
      try {
        client.enableVideo();
      } catch {
        // ignore
      }

      const displayAudioTracks = displayStream.getAudioTracks();
      if (displayAudioTracks.length > 0) {
        try {
          await client.addAudioInputDevice(new MediaStream(displayAudioTracks), 'screen-audio');
          hasScreenAudioRef.current = true;
        } catch {
          hasScreenAudioRef.current = false;
        }
      }

      displayVideoTrack.onended = () => {
        void stopScreenShareAndRestoreCamera();
      };

      setSharingScreen(true);
    } catch (err) {
      if (err instanceof Error && err.name !== 'AbortError' && err.name !== 'NotAllowedError') {
        toast.error(err.message);
      }
    }
  };

  const handleStartBroadcast = async () => {
    const client = broadcastClientRef.current;
    if (!client || !streamKey || !ingestEndpoint) {
      toast.error('AWS IVS ingest endpoint or stream key is missing for this class.');
      return;
    }
    try {
      setStudioError('');
      setStudioStatus('connecting');
      if (liveStatus === 'scheduled' && onStartClass) {
        onStartClass();
      }
      await client.startBroadcast(streamKey, ingestEndpoint);
      setStudioStatus('live');
      toast.success('Live video broadcast started on AWS IVS.');
    } catch (err) {
      setStudioStatus('error');
      const msg = err instanceof Error ? err.message : 'Unable to start AWS IVS broadcast.';
      setStudioError(msg);
      toast.error(msg);
    }
  };

  const handleStopBroadcast = () => {
    const client = broadcastClientRef.current;
    if (!client) return;
    try {
      client.stopBroadcast();
      setStudioStatus('ready');
      toast.info('Camera broadcast paused. Students stay in class until you click End Class.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not stop broadcast cleanly.');
    }
  };

  const copyField = async (key: string, value?: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      toast.success('Copied to clipboard.');
      window.setTimeout(() => setCopiedField(''), 1600);
    } catch {
      toast.error('Copy failed.');
    }
  };

  const handleFullscreen = () => {
    const target = stageContainerRef.current;
    if (!target) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void target.requestFullscreen?.().catch(() => {});
    }
  };

  const resolvedRtmpsUrl =
    rtmpsUrl || (ingestEndpoint ? `rtmps://${ingestEndpoint}:443/app/` : '');

  // ---- STUDENT LIVE VIDEO PLAYER (AWS IVS HLS) ----
  if (!isHost) {
    return (
      <div ref={stageContainerRef} className="flex-1 flex flex-col bg-slate-950 text-white">
        <div className="relative flex-1 min-h-[240px] sm:min-h-[380px] bg-black flex items-center justify-center">
          <video
            ref={studentVideoRef}
            controls
            playsInline
            muted={mutedPlayback}
            controlsList="nodownload"
            className="w-full h-full object-contain bg-black"
          />

          {(!playerReady || playerWaiting) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/85 p-5 text-center gap-3 pointer-events-auto">
              <div className="w-11 h-11 rounded-[14px] bg-white/10 flex items-center justify-center">
                <Radio className="w-5 h-5 text-[var(--brand-primary)] animate-pulse" />
              </div>
              <div className="space-y-1 max-w-sm">
                <p className="text-sm font-bold text-white">
                  {liveStatus === 'live'
                    ? 'Connecting to Instructor’s AWS IVS Live Stream…'
                    : 'Waiting for Live Video Feed'}
                </p>
                <p className="text-xs text-slate-400">
                  Class chat and live polls below are active. Video begins automatically once the instructor goes live.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHlsRetryNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh Video
              </button>
            </div>
          )}
        </div>

        <div className="px-3 py-2 bg-slate-900 border-t border-white/10 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <span
                className={`w-2 h-2 rounded-full ${
                  playerReady && !playerWaiting ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {playerReady && !playerWaiting ? 'LIVE · AWS IVS' : 'Standby · AWS IVS'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMutedPlayback((m) => !m)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              {mutedPlayback ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              {mutedPlayback ? 'Unmute' : 'Audio'}
            </button>
            <button
              type="button"
              onClick={handleFullscreen}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" /> Fullscreen
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---- HOST STUDIO & OBS (RTMPS) ----
  const isBroadcasting = studioStatus === 'live' || streamConnected;

  return (
    <div ref={stageContainerRef} className="flex-1 flex flex-col bg-slate-950 text-white">
      {/* Studio Mode Tabs + Live Status */}
      <div className="px-3 py-2 bg-slate-900 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {[
            { id: 'studio' as const, label: 'Browser Camera & Screen' },
            { id: 'obs' as const, label: 'OBS Studio (RTMPS)' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setHostTab(t.id)}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-bold transition-colors cursor-pointer ${
                hostTab === t.id
                  ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                  : 'bg-white/10 text-slate-300 hover:bg-white/15'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${
              isBroadcasting
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isBroadcasting ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
              }`}
            />
            {isBroadcasting ? 'Broadcasting to AWS IVS' : 'Studio Ready'}
          </span>

          {liveStatus === 'scheduled' && onStartClass && (
            <button
              type="button"
              onClick={onStartClass}
              className="px-3 py-1.5 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              Open Class for Students
            </button>
          )}

          {liveStatus === 'live' && (
            <button
              type="button"
              disabled={endingClass}
              onClick={onEndClass}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              {endingClass ? 'Ending…' : 'End Class'}
            </button>
          )}
        </div>
      </div>

      {/* Mode 1: Browser Web Broadcast Preview */}
      {hostTab === 'studio' && (
        <>
          <div className="relative flex-1 min-h-[260px] sm:min-h-[360px] bg-black flex items-center justify-center">
            <canvas ref={previewCanvasRef} className="w-full h-full object-contain bg-black" />

            {studioError && (
              <div className="absolute inset-0 bg-slate-950/90 p-6 flex flex-col items-center justify-center text-center gap-2">
                <p className="text-sm font-bold text-red-300">Camera / Broadcast Notice</p>
                <p className="text-xs text-slate-300 max-w-md leading-relaxed">{studioError}</p>
                <button
                  type="button"
                  onClick={() => setHostTab('obs')}
                  className="mt-1 px-3 py-1.5 rounded-[9px] bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                >
                  Open OBS RTMPS Credentials
                </button>
              </div>
            )}
          </div>

          <div className="px-3 py-2.5 bg-slate-900 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleCamera}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs font-bold cursor-pointer ${
                  cameraOn ? 'bg-white/10 hover:bg-white/20 text-white' : 'bg-red-500/25 text-red-200 border border-red-400/40'
                }`}
              >
                {cameraOn ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
                {cameraOn ? 'Camera ON' : 'Camera OFF'}
              </button>

              <button
                type="button"
                onClick={handleToggleMic}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs font-bold cursor-pointer ${
                  micOn ? 'bg-white/10 hover:bg-white/20 text-white' : 'bg-red-500/25 text-red-200 border border-red-400/40'
                }`}
              >
                {micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                {micOn ? 'Mic ON' : 'Mic OFF'}
              </button>

              <button
                type="button"
                onClick={() => void handleToggleScreenShare()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs font-bold cursor-pointer ${
                  sharingScreen
                    ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                    : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
              >
                {sharingScreen ? <MonitorOff className="w-3.5 h-3.5" /> : <MonitorUp className="w-3.5 h-3.5" />}
                {sharingScreen ? 'Stop Screen Share' : 'Share Screen'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              {studioStatus !== 'live' ? (
                <button
                  type="button"
                  disabled={studioStatus === 'connecting' || studioStatus === 'idle'}
                  onClick={() => void handleStartBroadcast()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[9px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  <Radio className="w-3.5 h-3.5" />
                  {studioStatus === 'connecting' ? 'Connecting…' : 'Go Live on AWS IVS'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopBroadcast}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[9px] bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                >
                  Pause Broadcast
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* Mode 2: OBS Studio (RTMPS) */}
      {hostTab === 'obs' && (
        <div className="flex-1 p-5 flex flex-col justify-center gap-4 max-w-2xl mx-auto w-full">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-white">OBS Studio / External Encoder (AWS IVS RTMPS)</h3>
            <p className="text-xs text-slate-400">
              In OBS Settings → Stream, choose Custom Server and paste the RTMPS Server URL &amp; Stream Key below. Recommended keyframe interval: 2 seconds.
            </p>
          </div>

          <div className="space-y-3">
            <div className="rounded-[12px] border border-white/10 bg-slate-900 p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">RTMPS Server URL</span>
                <button
                  type="button"
                  onClick={() => void copyField('rtmps', resolvedRtmpsUrl)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--brand-primary-light)] cursor-pointer"
                >
                  {copiedField === 'rtmps' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedField === 'rtmps' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="text-xs font-mono text-white break-all">{resolvedRtmpsUrl || 'Not provisioned'}</p>
            </div>

            <div className="rounded-[12px] border border-white/10 bg-slate-900 p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">AWS IVS Stream Key</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 cursor-pointer"
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {showKey ? 'Hide' : 'Reveal'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyField('key', streamKey)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--brand-primary-light)] cursor-pointer"
                  >
                    {copiedField === 'key' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedField === 'key' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
              <p className="text-xs font-mono text-white break-all">
                {streamKey ? (showKey ? streamKey : '••••••••••••••••••••••••••••••••') : 'Not provisioned'}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-400">
            Status: {streamConnected ? 'Encoder is LIVE on AWS IVS.' : 'Waiting for encoder to connect…'}
          </p>
        </div>
      )}
    </div>
  );
}
