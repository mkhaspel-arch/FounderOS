import { describe, expect, it } from 'vitest';
import {
  applyTranscriptEvent,
  buildFunctionResultEvent,
  buildTextBargeInEvent,
  isCallActive,
  parseFunctionCallEvent,
  type TranscriptEntry,
} from './protocol';

describe('voice protocol helpers', () => {
  it('folds start, interim/delta, and stop transcripts for user and model', () => {
    let entries: TranscriptEntry[] = [];
    entries = applyTranscriptEvent(
      entries,
      { event_type: 'output.transcript.start', transcript_id: 'u1', source: 'user', text: 'Check ' },
      100,
    );
    entries = applyTranscriptEvent(
      entries,
      { event_type: 'output.transcript.delta', transcript_id: 'u1', source: 'user', transcription_type: 'interim', text: 'Check tasks' },
      101,
    );
    entries = applyTranscriptEvent(
      entries,
      { event_type: 'output.transcript.stop', transcript_id: 'u1', source: 'user', transcription_type: 'final', text: 'Check open tasks.' },
      102,
    );
    entries = applyTranscriptEvent(
      entries,
      { event_type: 'output.transcript.delta', transcript_id: 'm1', source: 'model', text: 'Checking ' },
      103,
    );
    entries = applyTranscriptEvent(
      entries,
      { event_type: 'output.transcript.delta', transcript_id: 'm1', source: 'model', text: 'now.' },
      104,
    );

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ id: 'u1', source: 'user', text: 'Check open tasks.', final: true });
    expect(entries[1]).toMatchObject({ id: 'm1', source: 'model', text: 'Checking now.', final: false });
  });

  it('marks the latest model entry interrupted on output.interrupted', () => {
    const start: TranscriptEntry[] = [
      { id: 'u1', source: 'user', text: 'Hello', final: true, timestamp: 1 },
      { id: 'm1', source: 'model', text: 'Hi, here is a long...', final: false, timestamp: 2 },
    ];
    const next = applyTranscriptEvent(start, { event_type: 'output.interrupted' }, 3);
    expect(next[0]?.interrupted).toBeUndefined();
    expect(next[1]).toMatchObject({ final: true, interrupted: true });
  });

  it('parses function_call arguments from object or JSON string', () => {
    expect(
      parseFunctionCallEvent({
        event_type: 'function_call',
        call_id: 'call-1',
        name: 'search_brain',
        arguments: '{"query":"Ross Sport"}',
      }),
    ).toEqual({
      callId: 'call-1',
      name: 'search_brain',
      arguments: { query: 'Ross Sport' },
    });

    expect(
      parseFunctionCallEvent({
        event_type: 'function_call',
        call_id: 'call-2',
        name: 'list_agents_and_tasks',
        arguments: { status: 'open' },
      }),
    ).toEqual({
      callId: 'call-2',
      name: 'list_agents_and_tasks',
      arguments: { status: 'open' },
    });

    expect(parseFunctionCallEvent({ event_type: 'error' })).toBeNull();
  });

  it('builds function_result and immediate text barge-in payloads', () => {
    expect(buildFunctionResultEvent('c1', 'ask_brain', false, { answer: 'ok' })).toEqual({
      event_type: 'function_result',
      call_id: 'c1',
      name: 'ask_brain',
      is_error: false,
      result: { answer: 'ok' },
    });

    expect(buildTextBargeInEvent('Stop and summarize.')).toEqual({
      event_type: 'input',
      content: [{ type: 'text', text: 'Stop and summarize.' }],
      mode: 'immediate',
    });

    expect(isCallActive('idle')).toBe(false);
    expect(isCallActive('error')).toBe(false);
    expect(isCallActive('listening')).toBe(true);
    expect(isCallActive('speaking')).toBe(true);
  });
});
