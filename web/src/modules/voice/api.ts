import { queryOptions } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { components } from '@/api/schema';
import { getWorkspaceId } from '@/api/workspace';
import { ApiError, errorBodyMessage, reach } from '@/lib/api-error';

type S = components['schemas'];
export type VoiceOption = S['VoiceOption'];
export type VoiceConfig = S['VoiceConfig'];
export type VoiceSessionRequest = S['VoiceSessionRequest'];
export type VoiceSessionResponse = S['VoiceSessionResponse'];
export type VoiceReconnectRequest = S['VoiceReconnectRequest'];
export type VoiceReconnectResponse = S['VoiceReconnectResponse'];
export type VoiceToolRequest = S['VoiceToolRequest'];
export type VoiceToolResponse = S['VoiceToolResponse'];

type Result<T> = { data?: T; error?: unknown; response: Response };

async function call<T>(what: string, run: () => Promise<Result<T>>): Promise<T> {
  const { data, error, response } = await reach(run);
  if (!response.ok) {
    const { message, code } = errorBodyMessage(error);
    throw new ApiError(message ?? `${what} failed (HTTP ${response.status}).`, response.status, code);
  }
  return data as T;
}

function ws() {
  return { 'X-Workspace-ID': getWorkspaceId() ?? '' };
}

export const voiceKeys = {
  config: ['voice', 'config'] as const,
};

export const voiceConfigQuery = queryOptions({
  queryKey: voiceKeys.config,
  staleTime: 60_000,
  queryFn: () =>
    call<VoiceConfig>('Load voice config', () =>
      api.GET('/api/v1/fos/voice/config', { params: { header: ws() } }),
    ),
});

export function createVoiceSession(body: VoiceSessionRequest): Promise<VoiceSessionResponse> {
  return call<VoiceSessionResponse>('Start voice session', () =>
    api.POST('/api/v1/fos/voice/sessions', { params: { header: ws() }, body }),
  );
}

export function reconnectVoiceSession(
  id: string,
  body: VoiceReconnectRequest,
): Promise<VoiceReconnectResponse> {
  return call<VoiceReconnectResponse>('Reconnect voice session', () =>
    api.POST('/api/v1/fos/voice/sessions/{id}/reconnect', {
      params: { header: ws(), path: { id } },
      body,
    }),
  );
}

export function executeVoiceTool(body: VoiceToolRequest): Promise<VoiceToolResponse> {
  return call<VoiceToolResponse>('Run voice tool', () =>
    api.POST('/api/v1/fos/voice/tool', { params: { header: ws() }, body }),
  );
}
