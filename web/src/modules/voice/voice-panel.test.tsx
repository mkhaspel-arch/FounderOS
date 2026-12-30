import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { VoicePanel } from './voice-panel';

afterEach(() => cleanup());

const net = vi.hoisted(() => {
  const h: { impl: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | null } = { impl: null };
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (!h.impl) return Promise.reject(new Error('no fake API in this test'));
    return h.impl(input, init);
  }) as typeof fetch;
  return h;
});

function mountPanel(configBody: Record<string, unknown>) {
  net.impl = async () =>
    new Response(JSON.stringify(configBody), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <VoicePanel open threadId={null} route="/work" title="Work" onOpenChange={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe('VoicePanel', () => {
  it('shows honest unconfigured state and disables Start call when GEMINI_API_KEY is unset', async () => {
    mountPanel({
      configured: false,
      fake: false,
      model: 'gemini-live-1',
      models: [{ id: 'gemini-live-1', label: 'Gemini Live 1 (Turn-based)' }],
      default_voice: 'Fola',
      voices: [{ id: 'Fola', label: 'Fola (Default)' }],
      detail: 'Set GEMINI_API_KEY on the FounderOS server to enable Gemini Live voice.',
    });

    await waitFor(() => expect(screen.getByTestId('voice-not-configured')).toBeTruthy());
    const startBtn = screen.getByTestId('voice-start') as HTMLButtonElement;
    expect(startBtn.getAttribute('aria-disabled')).toBe('true');
    expect(startBtn.getAttribute('title')).toContain('GEMINI_API_KEY');
    expect(screen.getByRole('log').getAttribute('aria-live')).toBe('polite');
  });

  it('enables Start call when Gemini Live is configured', async () => {
    mountPanel({
      configured: true,
      fake: false,
      model: 'gemini-live-1',
      models: [
        { id: 'gemini-live-1', label: 'Gemini Live 1 (Turn-based)' },
        { id: 'gemini-live-duplex-1', label: 'Gemini Live Duplex 1 (Preview)' },
      ],
      default_voice: 'Fola',
      voices: [
        { id: 'Fola', label: 'Fola (Default)' },
        { id: 'Kore', label: 'Kore' },
      ],
    });

    await waitFor(() => {
      const startBtn = screen.getByTestId('voice-start') as HTMLButtonElement;
      expect(startBtn.getAttribute('aria-disabled')).toBeNull();
      expect(startBtn.disabled).toBe(false);
    });
    expect(screen.getByRole('log')).toBeTruthy();
  });
});
