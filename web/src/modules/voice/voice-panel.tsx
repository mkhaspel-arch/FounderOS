import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import {
  LoaderCircle,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Radio,
  Send,
  Settings2,
  Volume2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorLine } from '@/components/ui/error-line';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Orb } from '@/components/ui/orb';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tool } from '@/components/ui/tool';
import { cn } from '@/lib/utils';
import { voiceConfigQuery } from './api';
import { closeVoice, openVoice, useVoicePanel } from './store';
import { useGeminiLiveVoice } from './use-voice-session';
import type { VoiceCallState } from './protocol';

function statusBadge(
  callState: VoiceCallState,
  configured: boolean,
  fake: boolean,
  loading: boolean,
): { label: string; tone: 'neutral' | 'accent' | 'ok' | 'warn' | 'err'; live: boolean } {
  if (callState === 'connecting') return { label: 'Connecting', tone: 'warn', live: true };
  if (callState === 'reconnecting') return { label: 'Reconnecting', tone: 'warn', live: true };
  if (callState === 'listening') return { label: 'Listening', tone: 'ok', live: true };
  if (callState === 'speaking') return { label: 'Speaking', tone: 'accent', live: true };
  if (callState === 'thinking') return { label: 'Working', tone: 'warn', live: true };
  if (callState === 'error') return { label: 'Error', tone: 'err', live: false };
  if (loading) return { label: 'Checking', tone: 'neutral', live: false };
  if (fake) return { label: 'Demo mode', tone: 'warn', live: false };
  if (!configured) return { label: 'Not set up', tone: 'neutral', live: false };
  return { label: 'Ready', tone: 'ok', live: false };
}

function LevelBar({ label, level, active, muted }: { label: string; level: number; active: boolean; muted?: boolean }) {
  const pct = active && !muted ? Math.max(4, Math.round(level * 100)) : 4;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-center justify-between text-[11px] text-g-muted">
        <span>{label}</span>
        <span>{muted ? 'Muted' : `${active ? Math.round(level * 100) : 0}%`}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-pill bg-g-card-2 shadow-[inset_0_0_0_1px_var(--g-line)]">
        <div
          aria-hidden
          className={cn(
            'h-full rounded-pill transition-[width] duration-75',
            active && !muted ? 'bg-g-accent' : 'bg-g-muted/40',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Persistent host mounted inside AppFrame so an active WebRTC call continues
 * uninterrupted while navigating across screens.
 */
export function VoiceHost() {
  const panel = useVoicePanel();
  const location = useLocation();
  return (
    <VoicePanel
      open={panel.open}
      threadId={panel.threadId}
      route={location.pathname}
      title={typeof document !== 'undefined' ? document.title || location.pathname : location.pathname}
      onOpenChange={(next) => (next ? openVoice(panel.threadId) : closeVoice())}
    />
  );
}

export type VoicePanelProps = {
  open: boolean;
  threadId: string | null;
  route: string;
  title: string;
  onOpenChange: (open: boolean) => void;
};

export function VoicePanel({ open, threadId, route, title, onOpenChange }: VoicePanelProps) {
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [bargeText, setBargeText] = React.useState('');
  const transcriptEndRef = React.useRef<HTMLDivElement | null>(null);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);

  const cfg = useQuery({ ...voiceConfigQuery, enabled: open });
  const voice = useGeminiLiveVoice(
    {
      threadId,
      route,
      title,
      defaultModel: cfg.data?.model,
      defaultVoice: cfg.data?.default_voice,
    },
    audioRef,
  );

  const configured = Boolean(cfg.data?.configured);
  const fake = Boolean(cfg.data?.fake);
  const badge = statusBadge(voice.callState, configured, fake, cfg.isPending && open);
  const models = cfg.data?.models ?? [{ id: 'gemini-live-1', label: 'Gemini Live 1 (Turn-based)' }];
  const voices = cfg.data?.voices ?? [{ id: 'Fola', label: 'Fola (Default)' }];

  React.useEffect(() => {
    transcriptEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [voice.transcripts.length, voice.tools.length]);

  const handleBargeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bargeText.trim()) return;
    if (voice.sendTextBargeIn(bargeText)) {
      setBargeText('');
    }
  };

  const orbIcon =
    voice.callState === 'connecting' || voice.callState === 'reconnecting' ? (
      <LoaderCircle aria-hidden className="size-8 animate-spin text-g-ink" />
    ) : voice.callState === 'speaking' ? (
      <Volume2 aria-hidden className="size-8 text-g-accent-ink" />
    ) : voice.muted ? (
      <MicOff aria-hidden className="size-8 text-g-muted" />
    ) : (
      <Mic aria-hidden className={cn('size-8', voice.isActive ? 'text-g-ok' : 'text-g-ink')} />
    );

  return (
    <>
      {/* Hidden audio element stays mounted even when the sheet closes during an active call. */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      {!open && voice.isActive ? (
        <div
          data-testid="voice-mini-pill"
          className="glass-float fixed bottom-20 end-4 z-40 flex items-center gap-2 rounded-pill px-3 py-1.5 shadow-[inset_0_0_0_1px_var(--g-line)]"
        >
          <Radio aria-hidden className="size-3.5 text-g-accent-ink" />
          <span className="text-cap font-medium text-g-ink">{badge.label}</span>
          <Button size="sm" variant="ghost" onClick={() => onOpenChange(true)}>
            Open
          </Button>
          <Button size="icon-sm" variant="danger" aria-label="End voice call" onClick={voice.stop}>
            <PhoneOff />
          </Button>
        </div>
      ) : null}

      <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
        <SheetContent
          side="right"
          size={400}
          scrim={false}
          closeLabel="Close voice panel"
          aria-label="Voice"
          data-testid="voice-panel"
        >
          <SheetHeader className="pb-3">
            <div className="flex items-center gap-2">
              <SheetTitle>Voice</SheetTitle>
              <Badge size="xs" tone={badge.tone} dot live={badge.live}>
                {badge.label}
              </Badge>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Audio settings"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen((v) => !v)}
                className="ms-auto"
                data-testid="voice-settings-toggle"
              >
                <Settings2 />
              </Button>
            </div>
            <SheetDescription>
              Two-way Gemini Live conversation connected to your FounderOS agents and Brain.
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="flex flex-col gap-4">
            {settingsOpen ? (
              <section
                aria-label="Audio and model settings"
                className="flex flex-col gap-3 rounded-nested bg-g-card-2 p-3 shadow-[inset_0_0_0_1px_var(--g-line)]"
                data-testid="voice-settings-drawer"
              >
                <label className="flex flex-col gap-1 text-cap text-g-muted">
                  <span>Model</span>
                  <NativeSelect
                    size="sm"
                    value={voice.prefs.model}
                    disabled={voice.isActive}
                    onChange={(e) => voice.updatePrefs({ model: e.target.value })}
                  >
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>

                <label className="flex flex-col gap-1 text-cap text-g-muted">
                  <span>Voice</span>
                  <NativeSelect
                    size="sm"
                    value={voice.prefs.voice}
                    disabled={voice.isActive}
                    onChange={(e) => voice.updatePrefs({ voice: e.target.value })}
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>

                <label className="flex flex-col gap-1 text-cap text-g-muted">
                  <span>Microphone</span>
                  <NativeSelect
                    size="sm"
                    value={voice.prefs.micId}
                    disabled={voice.isActive}
                    onChange={(e) => voice.updatePrefs({ micId: e.target.value })}
                  >
                    <option value="">System default microphone</option>
                    {voice.mics.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>

                {voice.speakers.length > 0 ? (
                  <label className="flex flex-col gap-1 text-cap text-g-muted">
                    <span>Speaker</span>
                    <NativeSelect
                      size="sm"
                      value={voice.prefs.speakerId}
                      onChange={(e) => voice.updatePrefs({ speakerId: e.target.value })}
                    >
                      <option value="">System default speaker</option>
                      {voice.speakers.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                ) : null}

                {voice.prefs.model === 'gemini-live-duplex-1' ? (
                  <p className="m-0 text-[11px] text-g-muted">
                    Full-duplex mode listens continuously while connected. Avoid leaving it active unattended.
                  </p>
                ) : null}
              </section>
            ) : null}

            <div className="flex flex-col items-center gap-4 py-2">
              <Orb
                size={120}
                breathe={voice.isActive ? 'loop' : false}
                caption={
                  <span className="text-cap text-g-muted" data-testid="voice-status-text">
                    {voice.isActive
                      ? voice.callState === 'speaking'
                        ? 'FounderOS is speaking. Interrupt anytime.'
                        : voice.callState === 'thinking'
                          ? 'Checking FounderOS...'
                          : voice.callState === 'connecting'
                            ? 'Connecting to Gemini Live...'
                            : voice.callState === 'reconnecting'
                              ? 'Reconnecting session...'
                              : voice.muted
                                ? 'Microphone muted'
                                : 'Listening...'
                      : configured
                        ? 'Press Start call to talk hands-free'
                        : fake
                          ? 'Voice is turned off while fakes or demo mode are active'
                          : 'Gemini Live voice is not set up on this server'}
                  </span>
                }
              >
                {orbIcon}
              </Orb>

              <div className="flex w-full items-center gap-3">
                <LevelBar label="You" level={voice.inputLevel} active={voice.isActive} muted={voice.muted} />
                <LevelBar label="FounderOS" level={voice.outputLevel} active={voice.isActive} />
              </div>

              <div className="flex items-center gap-2">
                {voice.isActive ? (
                  <>
                    <Button
                      variant={voice.muted ? 'secondary' : 'outline'}
                      aria-pressed={voice.muted}
                      onClick={voice.toggleMute}
                      data-testid="voice-mute"
                    >
                      {voice.muted ? <MicOff /> : <Mic />}
                      {voice.muted ? 'Unmute' : 'Mute'}
                    </Button>
                    <Button variant="danger" onClick={voice.stop} data-testid="voice-end">
                      <PhoneOff />
                      End call
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="primary"
                    disabled={!configured}
                    disabledReason={
                      fake
                        ? 'Voice is disabled while fakes or demo mode are active.'
                        : !configured
                          ? 'Set GEMINI_API_KEY on the FounderOS server first.'
                          : undefined
                    }
                    onClick={() => void voice.start()}
                    data-testid="voice-start"
                  >
                    <Phone />
                    Start call
                  </Button>
                )}
              </div>
            </div>

            {voice.error ? <ErrorLine live>{voice.error}</ErrorLine> : null}

            {!configured && !cfg.isPending && !voice.isActive ? (
              <div
                className="rounded-nested bg-g-card-2 p-3 text-cap text-g-muted shadow-[inset_0_0_0_1px_var(--g-line)]"
                data-testid="voice-not-configured"
              >
                {cfg.data?.detail ??
                  'Set GEMINI_API_KEY on the FounderOS server and restart it to enable Gemini Live voice.'}
              </div>
            ) : null}

            {voice.tools.length > 0 ? (
              <section aria-label="FounderOS tool activity" className="flex flex-col gap-2">
                <h3 className="m-0 text-faint font-medium uppercase tracking-wide text-g-muted">Tool activity</h3>
                {voice.tools.map((t) => (
                  <Tool key={t.callId} name={t.name} status={t.status} summary={t.summary} />
                ))}
              </section>
            ) : null}

            <section aria-label="Live transcript" className="flex flex-1 flex-col gap-2">
              <h3 className="m-0 text-faint font-medium uppercase tracking-wide text-g-muted">Transcript</h3>
              <div
                role="log"
                aria-live="polite"
                aria-relevant="additions text"
                data-testid="voice-transcript"
                className="flex min-h-[140px] flex-col gap-2 rounded-nested bg-g-card-2 p-3 shadow-[inset_0_0_0_1px_var(--g-line)]"
              >
                {voice.transcripts.length === 0 ? (
                  <p className="m-0 text-cap text-g-muted">
                    {voice.isActive
                      ? 'Spoken captions appear here in real time.'
                      : 'Start a call to speak with FounderOS and view live captions.'}
                  </p>
                ) : (
                  voice.transcripts.map((entry) => (
                    <div
                      key={`${entry.source}:${entry.id}`}
                      className={cn(
                        'flex flex-col gap-0.5 rounded-input px-2.5 py-1.5 text-cap',
                        entry.source === 'user'
                          ? 'self-end bg-g-accent-soft text-g-ink'
                          : 'self-start bg-g-card text-g-ink shadow-[inset_0_0_0_1px_var(--g-line)]',
                      )}
                    >
                      <span className="text-[10px] font-medium uppercase tracking-wide text-g-muted">
                        {entry.source === 'user' ? 'You' : 'FounderOS'}
                        {entry.interrupted ? ' (interrupted)' : ''}
                      </span>
                      <span className={cn(!entry.final && 'opacity-80')}>{entry.text}</span>
                    </div>
                  ))
                )}
                <div ref={transcriptEndRef} />
              </div>
            </section>
          </SheetBody>

          {voice.isActive && voice.prefs.model === 'gemini-live-1' ? (
            <SheetFooter className="flex-col gap-1.5">
              <form onSubmit={handleBargeSubmit} className="flex w-full items-center gap-2">
                <Input
                  aria-label="Send an immediate text note"
                  placeholder="Type to interrupt or send exact details..."
                  value={bargeText}
                  onChange={(e) => setBargeText(e.target.value)}
                  className="min-w-0 flex-1"
                />
                <Button size="icon" variant="secondary" type="submit" aria-label="Send text note" disabled={!bargeText.trim()}>
                  <Send />
                </Button>
              </form>
            </SheetFooter>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
