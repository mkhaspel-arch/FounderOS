import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createVoiceSession, executeVoiceTool, reconnectVoiceSession } from './api';
import {
  applyTranscriptEvent,
  buildFunctionResultEvent,
  buildTextBargeInEvent,
  isCallActive,
  parseFunctionCallEvent,
  type LiveEvent,
  type ToolActivity,
  type TranscriptEntry,
  type VoiceCallState,
} from './protocol';
import { setVoiceCallState } from './store';

export type AudioDeviceOption = {
  deviceId: string;
  label: string;
};

export type VoicePrefs = {
  model: string;
  voice: string;
  micId: string;
  speakerId: string;
};

const PREFS_KEY = 'fos-voice-prefs';
const DEFAULT_PREFS: VoicePrefs = {
  model: 'gemini-live-1',
  voice: 'Fola',
  micId: '',
  speakerId: '',
};

const MUTATING_TOOLS = new Set(['ask_conductor', 'create_task']);

function readPrefs(): VoicePrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<VoicePrefs>;
    return {
      model: typeof parsed.model === 'string' && parsed.model ? parsed.model : DEFAULT_PREFS.model,
      voice: typeof parsed.voice === 'string' && parsed.voice ? parsed.voice : DEFAULT_PREFS.voice,
      micId: typeof parsed.micId === 'string' ? parsed.micId : '',
      speakerId: typeof parsed.speakerId === 'string' ? parsed.speakerId : '',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: VoicePrefs) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore storage quota failures */
  }
}

const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

function decodeDataChannelMessage(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (!textDecoder) return null;
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return textDecoder.decode(data);
  }
  return null;
}

type SinkAudioElement = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };

function friendlyMediaError(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name: unknown }).name);
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone access was denied. Allow microphone access in your browser or macOS System Settings.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone was found on this device.';
    }
    if (name === 'NotReadableError') {
      return 'Your microphone is in use by another app.';
    }
  }
  return err instanceof Error ? err.message : String(err);
}

export function useGeminiLiveVoice(
  opts: {
    threadId: string | null;
    route: string;
    title: string;
    defaultModel?: string;
    defaultVoice?: string;
  },
  audioRef: React.RefObject<HTMLAudioElement | null>,
) {
  const qc = useQueryClient();
  const [prefs, setPrefsState] = React.useState<VoicePrefs>(readPrefs);
  const [callState, setCallStateLocal] = React.useState<VoiceCallState>('idle');
  const [error, setError] = React.useState<string | null>(null);
  const [muted, setMuted] = React.useState(false);
  const [transcripts, setTranscripts] = React.useState<TranscriptEntry[]>([]);
  const [tools, setTools] = React.useState<ToolActivity[]>([]);
  const [inputLevel, setInputLevel] = React.useState(0);
  const [outputLevel, setOutputLevel] = React.useState(0);
  const [mics, setMics] = React.useState<AudioDeviceOption[]>([]);
  const [speakers, setSpeakers] = React.useState<AudioDeviceOption[]>([]);

  const pcRef = React.useRef<RTCPeerConnection | null>(null);
  const dcRef = React.useRef<RTCDataChannel | null>(null);
  const localStreamRef = React.useRef<MediaStream | null>(null);
  const interactionIdRef = React.useRef<string | null>(null);
  const audioCtxRef = React.useRef<AudioContext | null>(null);
  const rafRef = React.useRef<number | null>(null);
  const reconnectingRef = React.useRef(false);
  const reconnectRef = React.useRef<() => void>(() => {});
  const activeRef = React.useRef(false);
  const threadIdRef = React.useRef(opts.threadId);
  const routeRef = React.useRef(opts.route);
  const titleRef = React.useRef(opts.title);

  React.useEffect(() => {
    threadIdRef.current = opts.threadId;
    routeRef.current = opts.route;
    titleRef.current = opts.title;
  }, [opts.threadId, opts.route, opts.title]);

  const setCallState = React.useCallback((next: VoiceCallState) => {
    setCallStateLocal(next);
    setVoiceCallState(next);
  }, []);

  const updatePrefs = React.useCallback((patch: Partial<VoicePrefs>) => {
    setPrefsState((cur) => {
      const next = { ...cur, ...patch };
      savePrefs(next);
      const el = audioRef.current as SinkAudioElement | null;
      if (patch.speakerId !== undefined && el?.setSinkId) {
        void el.setSinkId(patch.speakerId).catch(() => {
          /* speaker sink switching is best effort */
        });
      }
      return next;
    });
  }, [audioRef]);

  const refreshDevices = React.useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setMics(
        list
          .filter((d) => d.kind === 'audioinput')
          .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` })),
      );
      setSpeakers(
        list
          .filter((d) => d.kind === 'audiooutput')
          .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Speaker ${i + 1}` })),
      );
    } catch {
      /* ignore device enumeration failures */
    }
  }, []);

  React.useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    let cancelled = false;
    const load = () => {
      navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          if (cancelled) return;
          setMics(
            list
              .filter((d) => d.kind === 'audioinput')
              .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` })),
          );
          setSpeakers(
            list
              .filter((d) => d.kind === 'audiooutput')
              .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Speaker ${i + 1}` })),
          );
        })
        .catch(() => {
          /* ignore device enumeration failures */
        });
    };
    load();
    if (!navigator.mediaDevices.addEventListener) return;
    navigator.mediaDevices.addEventListener('devicechange', load);
    return () => {
      cancelled = true;
      navigator.mediaDevices.removeEventListener('devicechange', load);
    };
  }, []);

  const stopMeters = React.useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setInputLevel(0);
    setOutputLevel(0);
  }, []);

  const startMeters = React.useCallback(
    (local: MediaStream, remote?: MediaStream) => {
      stopMeters();
      const Ctor =
        typeof window !== 'undefined'
          ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          : undefined;
      if (!Ctor) return;
      try {
        const ctx = new Ctor();
        audioCtxRef.current = ctx;
        const localAnalyser = ctx.createAnalyser();
        localAnalyser.fftSize = 128;
        ctx.createMediaStreamSource(local).connect(localAnalyser);
        let remoteAnalyser: AnalyserNode | null = null;
        if (remote) {
          remoteAnalyser = ctx.createAnalyser();
          remoteAnalyser.fftSize = 128;
          ctx.createMediaStreamSource(remote).connect(remoteAnalyser);
        }
        const localBuf = new Uint8Array(localAnalyser.frequencyBinCount);
        const remoteBuf = remoteAnalyser ? new Uint8Array(remoteAnalyser.frequencyBinCount) : null;
        const avg = (arr: Uint8Array) => {
          let sum = 0;
          for (let i = 0; i < arr.length; i++) sum += arr[i]!;
          return Math.min(1, sum / (arr.length * 140));
        };
        const tick = () => {
          if (!activeRef.current) return;
          localAnalyser.getByteFrequencyData(localBuf);
          setInputLevel(avg(localBuf));
          if (remoteAnalyser && remoteBuf) {
            remoteAnalyser.getByteFrequencyData(remoteBuf);
            setOutputLevel(avg(remoteBuf));
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        /* meters are decorative; never fail a call if AudioContext is blocked */
      }
    },
    [stopMeters],
  );

  const sendEvent = React.useCallback((payload: unknown) => {
    const dc = dcRef.current;
    if (dc && dc.readyState === 'open') {
      dc.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const closePeerOnly = React.useCallback(() => {
    if (dcRef.current) {
      try {
        dcRef.current.close();
      } catch {
        /* ignore */
      }
      dcRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {
        /* ignore */
      }
      pcRef.current = null;
    }
  }, []);

  const stop = React.useCallback(() => {
    activeRef.current = false;
    reconnectingRef.current = false;
    if (dcRef.current && dcRef.current.readyState === 'open') {
      try {
        dcRef.current.send(JSON.stringify({ event_type: 'interaction.complete' }));
      } catch {
        /* ignore */
      }
    }
    closePeerOnly();
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) track.stop();
      localStreamRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
    stopMeters();
    interactionIdRef.current = null;
    setMuted(false);
    setCallState('idle');
  }, [audioRef, closePeerOnly, setCallState, stopMeters]);

  React.useEffect(() => () => stop(), [stop]);

  const handleFunctionCall = React.useCallback(
    async (event: LiveEvent) => {
      const parsed = parseFunctionCallEvent(event);
      if (!parsed) return;
      setTools((cur) => [...cur.slice(-19), { callId: parsed.callId, name: parsed.name, status: 'running' }]);
      setCallState('thinking');
      try {
        const res = await executeVoiceTool({
          call_id: parsed.callId,
          name: parsed.name,
          arguments: parsed.arguments,
          thread_id: threadIdRef.current ?? undefined,
          route: routeRef.current,
          title: titleRef.current,
        });
        setTools((cur) =>
          cur.map((t) =>
            t.callId === parsed.callId
              ? { ...t, status: res.is_error ? 'error' : 'done', summary: res.summary ?? undefined }
              : t,
          ),
        );
        if (!res.is_error && MUTATING_TOOLS.has(parsed.name)) {
          void qc.invalidateQueries({ queryKey: ['threads'] });
          void qc.invalidateQueries({ queryKey: ['agents'] });
          void qc.invalidateQueries({ queryKey: ['tasks'] });
        }
        sendEvent(buildFunctionResultEvent(parsed.callId, parsed.name, res.is_error, res.result));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setTools((cur) =>
          cur.map((t) => (t.callId === parsed.callId ? { ...t, status: 'error', summary: message } : t)),
        );
        sendEvent(buildFunctionResultEvent(parsed.callId, parsed.name, true, { error: message }));
      } finally {
        if (activeRef.current && !reconnectingRef.current) {
          setCallState('listening');
        }
      }
    },
    [qc, sendEvent, setCallState],
  );

  const wirePeer = React.useCallback(
    (stream: MediaStream, onReconnect: () => void) => {
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      pcRef.current = pc;
      for (const track of stream.getTracks()) pc.addTrack(track, stream);

      const bindDataChannel = (channel: RTCDataChannel) => {
        channel.binaryType = 'arraybuffer';
        if (!dcRef.current || dcRef.current.readyState !== 'open') {
          dcRef.current = channel;
        }

        channel.onopen = () => {
          if (!activeRef.current) return;
          dcRef.current = channel;
          setCallState('listening');
        };

        channel.onmessage = (msg) => {
          if (!activeRef.current) return;
          const raw = decodeDataChannelMessage(msg.data);
          if (!raw) return;
          let event: LiveEvent;
          try {
            event = JSON.parse(raw) as LiveEvent;
          } catch {
            return;
          }
          const type = event.event_type;
          if (
            type === 'output.transcript.start' ||
            type === 'output.transcript.delta' ||
            type === 'output.transcript.stop' ||
            type === 'output.interrupted'
          ) {
            if (type === 'output.transcript.delta' && event.source === 'model') {
              setCallState('speaking');
            } else if (type === 'output.interrupted') {
              setCallState('listening');
            }
            setTranscripts((cur) => applyTranscriptEvent(cur, event));
            return;
          }
          if (type === 'interaction.status_update') {
            if (event.status === 'idle') setCallState('listening');
            else if (event.status === 'in_progress') setCallState('thinking');
            else if (event.status === 'failed') {
              setError(event.error?.message ?? event.message ?? 'The voice session failed.');
              setCallState('error');
            }
            return;
          }
          if (type === 'function_call') {
            void handleFunctionCall(event);
            return;
          }
          if (type === 'interaction.requires_reconnection') {
            onReconnect();
            return;
          }
          if (type === 'error') {
            setError(event.error?.message ?? event.message ?? 'Gemini Live reported an error.');
            return;
          }
        };

        if (channel.readyState === 'open' && activeRef.current) {
          dcRef.current = channel;
          setCallState('listening');
        }
      };

      const dc = pc.createDataChannel('events', { ordered: true });
      bindDataChannel(dc);

      pc.ondatachannel = (ev) => {
        const incoming = ev.channel;
        if (!incoming) return;
        if (incoming.label && incoming.label !== 'events') return;
        bindDataChannel(incoming);
      };

      pc.ontrack = (ev) => {
        const remote = ev.streams[0] ?? new MediaStream([ev.track]);
        const el = audioRef.current as SinkAudioElement | null;
        if (el) {
          el.srcObject = remote;
          if (prefs.speakerId && el.setSinkId) {
            void el.setSinkId(prefs.speakerId).catch(() => {});
          }
          void el.play().catch(() => {});
        }
        startMeters(stream, remote);
      };

      pc.onconnectionstatechange = () => {
        if (!activeRef.current || reconnectingRef.current) return;
        if (pc.connectionState === 'failed') {
          setError('The voice connection dropped.');
          setCallState('error');
        }
      };

      return pc;
    },
    [audioRef, handleFunctionCall, prefs.speakerId, setCallState, startMeters],
  );

  const reconnect = React.useCallback(async () => {
    const id = interactionIdRef.current;
    const stream = localStreamRef.current;
    if (!id || !stream || !activeRef.current || reconnectingRef.current) return;
    reconnectingRef.current = true;
    setCallState('reconnecting');
    try {
      sendEvent({ event_type: 'interaction.disconnect' });
      closePeerOnly();
      const pc = wirePeer(stream, () => reconnectRef.current());
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const offerSDP = pc.localDescription?.sdp ?? offer.sdp ?? '';
      const res = await reconnectVoiceSession(id, { offer_sdp: offerSDP });
      await pc.setRemoteDescription({ type: 'answer', sdp: res.answer_sdp });
      if (activeRef.current) setCallState('listening');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setCallState('error');
    } finally {
      reconnectingRef.current = false;
    }
  }, [closePeerOnly, sendEvent, setCallState, wirePeer]);

  React.useEffect(() => {
    reconnectRef.current = () => {
      void reconnect();
    };
  }, [reconnect]);

  const start = React.useCallback(async () => {
    if (activeRef.current) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('This browser does not support microphone capture.');
      setCallState('error');
      return;
    }
    setError(null);
    setTranscripts([]);
    setTools([]);
    setMuted(false);
    activeRef.current = true;
    setCallState('connecting');

    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(prefs.micId ? { deviceId: { exact: prefs.micId } } : {}),
      };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
      if (!activeRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      localStreamRef.current = stream;
      void refreshDevices();
      startMeters(stream);

      const pc = wirePeer(stream, () => reconnectRef.current());
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const offerSDP = pc.localDescription?.sdp ?? offer.sdp ?? '';

      const res = await createVoiceSession({
        offer_sdp: offerSDP,
        model: prefs.model || opts.defaultModel || 'gemini-live-1',
        voice: prefs.voice || opts.defaultVoice || 'Fola',
        thread_id: threadIdRef.current ?? undefined,
        route: routeRef.current,
        title: titleRef.current,
      });
      if (!activeRef.current) {
        closePeerOnly();
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      interactionIdRef.current = res.interaction_id;
      await pc.setRemoteDescription({ type: 'answer', sdp: res.answer_sdp });
    } catch (err) {
      activeRef.current = false;
      closePeerOnly();
      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getTracks()) t.stop();
        localStreamRef.current = null;
      }
      stopMeters();
      setError(friendlyMediaError(err));
      setCallState('error');
    }
  }, [
    closePeerOnly,
    opts.defaultModel,
    opts.defaultVoice,
    prefs.micId,
    prefs.model,
    prefs.voice,
    refreshDevices,
    setCallState,
    startMeters,
    stopMeters,
    wirePeer,
  ]);

  const toggleMute = React.useCallback(() => {
    setMuted((cur) => {
      const next = !cur;
      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getAudioTracks()) {
          track.enabled = !next;
        }
      }
      return next;
    });
  }, []);

  const sendTextBargeIn = React.useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return false;
      const ok = sendEvent(buildTextBargeInEvent(clean));
      if (ok) {
        setTranscripts((cur) => [
          ...cur,
          { id: `user-text-${Date.now()}`, source: 'user', text: clean, final: true, timestamp: Date.now() },
        ]);
      }
      return ok;
    },
    [sendEvent],
  );

  return {
    callState,
    isActive: isCallActive(callState),
    error,
    muted,
    transcripts,
    tools,
    inputLevel,
    outputLevel,
    mics,
    speakers,
    prefs,
    updatePrefs,
    start,
    stop,
    toggleMute,
    sendTextBargeIn,
  };
}
