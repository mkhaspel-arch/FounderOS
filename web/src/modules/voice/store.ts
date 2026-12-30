import * as React from 'react';
import type { VoiceCallState } from './protocol';

type VoicePanelState = {
  open: boolean;
  threadId: string | null;
  callState: VoiceCallState;
};

let state: VoicePanelState = {
  open: false,
  threadId: null,
  callState: 'idle',
};

const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function openVoice(threadId?: string | null) {
  state = {
    ...state,
    open: true,
    threadId: threadId !== undefined ? threadId : state.threadId,
  };
  emit();
}

export function closeVoice() {
  state = { ...state, open: false };
  emit();
}

export function toggleVoice(threadId?: string | null) {
  if (state.open && (threadId === undefined || threadId === state.threadId)) {
    closeVoice();
    return;
  }
  openVoice(threadId);
}

export function setVoiceCallState(callState: VoiceCallState) {
  if (state.callState === callState) return;
  state = { ...state, callState };
  emit();
}

export function useVoicePanel(): VoicePanelState {
  return React.useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
