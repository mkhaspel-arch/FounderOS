export type VoiceCallState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'thinking'
  | 'reconnecting'
  | 'error';

export type TranscriptEntry = {
  id: string;
  source: 'user' | 'model';
  text: string;
  final: boolean;
  interrupted?: boolean;
  timestamp: number;
};

export type ToolActivity = {
  callId: string;
  name: string;
  status: 'running' | 'done' | 'error';
  summary?: string;
};

export type ParsedFunctionCall = {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
};

export type LiveEvent = {
  event_type?: string;
  transcript_id?: string;
  id?: string;
  source?: string;
  transcription_type?: string;
  text?: string;
  delta?: string;
  status?: string;
  call_id?: string;
  name?: string;
  arguments?: unknown;
  error?: { code?: string; message?: string };
  message?: string;
};

const MAX_TRANSCRIPTS = 60;

/**
 * Pure reducer for Gemini Live DataChannel `output.transcript.*` and
 * `output.interrupted` events. Handles both incremental delta chunks and
 * cumulative interim replacements keyed by `(transcript_id, source)`.
 */
export function applyTranscriptEvent(
  entries: TranscriptEntry[],
  event: LiveEvent,
  now: number = Date.now(),
): TranscriptEntry[] {
  const type = event.event_type;
  if (type === 'output.interrupted') {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i]!.source === 'model') {
        const next = entries.slice();
        next[i] = { ...entries[i]!, final: true, interrupted: true };
        return next;
      }
    }
    return entries;
  }

  if (
    type !== 'output.transcript.start' &&
    type !== 'output.transcript.delta' &&
    type !== 'output.transcript.stop'
  ) {
    return entries;
  }

  const source: 'user' | 'model' = event.source === 'user' ? 'user' : 'model';
  const rawId = (event.transcript_id ?? event.id ?? '').trim();
  const id = rawId || `${source}-latest`;
  const chunk = typeof event.text === 'string' ? event.text : typeof event.delta === 'string' ? event.delta : '';
  const isFinal = type === 'output.transcript.stop' || event.transcription_type === 'final';

  const idx = entries.findIndex((e) => e.id === id && e.source === source);
  if (idx === -1) {
    if (!chunk && type === 'output.transcript.start') {
      return [...entries, { id, source, text: '', final: false, timestamp: now }].slice(-MAX_TRANSCRIPTS);
    }
    if (!chunk && !isFinal) return entries;
    return [...entries, { id, source, text: chunk, final: isFinal, timestamp: now }].slice(-MAX_TRANSCRIPTS);
  }

  const cur = entries[idx]!;
  let nextText = cur.text;
  if (type === 'output.transcript.start') {
    nextText = chunk || cur.text;
  } else if (type === 'output.transcript.delta') {
    if (event.transcription_type === 'interim' && chunk.startsWith(cur.text)) {
      nextText = chunk;
    } else if (event.transcription_type === 'final' && chunk) {
      nextText = chunk;
    } else {
      nextText = cur.text + chunk;
    }
  } else if (type === 'output.transcript.stop') {
    nextText = chunk || cur.text;
  }

  const next = entries.slice();
  next[idx] = {
    ...cur,
    text: nextText,
    final: isFinal || cur.final,
  };
  return next;
}

/** Parses a `function_call` wire event, accepting object or JSON-string arguments. */
export function parseFunctionCallEvent(event: LiveEvent): ParsedFunctionCall | null {
  if (event.event_type !== 'function_call') return null;
  const callId = (event.call_id ?? '').trim();
  const name = (event.name ?? '').trim();
  if (!callId || !name) return null;

  let args: Record<string, unknown> = {};
  if (typeof event.arguments === 'string' && event.arguments.trim()) {
    try {
      const parsed: unknown = JSON.parse(event.arguments);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>;
      }
    } catch {
      args = {};
    }
  } else if (event.arguments && typeof event.arguments === 'object' && !Array.isArray(event.arguments)) {
    args = event.arguments as Record<string, unknown>;
  }
  return { callId, name, arguments: args };
}

export function buildFunctionResultEvent(
  callId: string,
  name: string,
  isError: boolean,
  result: unknown,
) {
  return {
    event_type: 'function_result' as const,
    call_id: callId,
    name,
    is_error: isError,
    result,
  };
}

export function buildTextBargeInEvent(text: string) {
  return {
    event_type: 'input' as const,
    content: [{ type: 'text' as const, text }],
    mode: 'immediate' as const,
  };
}

export function isCallActive(state: VoiceCallState): boolean {
  return (
    state === 'connecting' ||
    state === 'listening' ||
    state === 'speaking' ||
    state === 'thinking' ||
    state === 'reconnecting'
  );
}
