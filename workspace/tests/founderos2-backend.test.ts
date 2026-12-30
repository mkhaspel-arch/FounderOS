import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { isLoopbackUrl } from '../src/shared/urls';
import type { Fetcher, FetchResponse } from '../src/main/backend';
import { fetchCompanyOrg } from '../src/main/company-org';
import { createFounderOS2Client, createOrgFetcher } from '../src/main/founderos2';

const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function makeHeaders(setCookies: string[] = []) {
  return {
    get: (name: string) => (name.toLowerCase() === 'set-cookie' ? (setCookies[0] ?? null) : null),
    getSetCookie: () => setCookies,
  };
}

function jsonRes(status: number, body: unknown, setCookies: string[] = []): FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: makeHeaders(setCookies),
  };
}

type Call = { url: string; method: string; headers: Record<string, string>; credentials?: string };

test('isLoopbackUrl accepts only loopback http(s) addresses', () => {
  expect(isLoopbackUrl('http://127.0.0.1:8801')).toBe(true);
  expect(isLoopbackUrl('http://localhost:8801')).toBe(true);
  expect(isLoopbackUrl('http://[::1]:8801')).toBe(true);
  expect(isLoopbackUrl('https://127.0.0.1:8443/path')).toBe(true);
  expect(isLoopbackUrl('https://remote.example')).toBe(false);
  expect(isLoopbackUrl('http://127.0.0.1.evil.test:8801')).toBe(false);
  expect(isLoopbackUrl('ftp://127.0.0.1:8801')).toBe(false);
  expect(isLoopbackUrl('not-a-url')).toBe(false);
});

test('local loopback handshake authenticates once, caches session + workspace, and maps FounderOS 2.0 shapes', async () => {
  const base = 'http://127.0.0.1:8801';
  const calls: Call[] = [];
  let authed = false;
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, credentials: init.credentials });
    if (url === `${base}/api/v1/auth/csrf`) {
      return jsonRes(200, { csrf_token: 'tok-123' }, ['csrf_token=tok-123; Path=/; SameSite=Strict']);
    }
    if (url === `${base}/api/v1/auth/local`) {
      if (init.headers['X-CSRF-Token'] !== 'tok-123' || !init.headers.cookie?.includes('csrf_token=tok-123')) {
        return jsonRes(403, { code: 'csrf_token_invalid' });
      }
      authed = true;
      return jsonRes(200, { user: { id: 'owner' } }, ['session_token=sess-abc; Path=/; HttpOnly']);
    }
    if (!authed && !init.headers.cookie?.includes('session_token=sess-abc')) {
      return jsonRes(401, { error: 'unauthenticated' });
    }
    if (url === `${base}/api/v1/workspaces`) {
      return jsonRes(200, { workspaces: [{ id: 'ws-1', name: 'Main', slug: 'main' }] });
    }
    if (init.headers['X-Workspace-ID'] !== 'ws-1') {
      return jsonRes(400, { error: 'workspace_required' });
    }
    if (url === `${base}/api/v1/fos/settings/departments`) {
      return jsonRes(200, {
        items: [{ id: 'dept-1', name: 'Land & Curative', slug: 'land', tagline: 'Title work', colour_token: 'chart-1', position: 2 }],
      });
    }
    if (url === `${base}/api/v1/fos/agents?limit=200`) {
      return jsonRes(200, {
        items: [
          {
            id: 'uuid-cond',
            slug: 'conductor',
            name: 'Conductor',
            role: 'Routes the team thread',
            department_id: null,
            tier: 'lead',
            status: 'idle',
            builtin: true,
            builtin_key: 'conductor',
            runner: 'native',
            avatar: { character: 'orbit', palette: 'cat-8', accessory: null, custom_image: SAMPLE_PNG },
          },
          {
            id: 'uuid-land',
            slug: 'land-lead',
            name: 'Land Lead',
            role: 'Title curative',
            department_id: 'dept-1',
            tier: 'lead',
            status: 'running',
            builtin: false,
            runner: 'harness',
          },
        ],
        next_cursor: 'page-2',
      });
    }
    if (url === `${base}/api/v1/fos/agents?limit=200&cursor=page-2`) {
      return jsonRes(200, {
        items: [{ id: 'uuid-old', name: 'Archived Bot', status: 'archived', tier: 'worker' }],
        next_cursor: null,
      });
    }
    if (url === `${base}/api/v1/fos/agents/activity?limit=100`) {
      return jsonRes(200, {
        items: [
          { kind: 'message', agent_id: 'uuid-cond', at: '2026-12-29T00:00:00Z', summary: 'Routed prompt' },
          { kind: 'run', agent_id: 'uuid-land', at: '2026-12-29T00:05:00Z', summary: 'Checked title', ok: true },
          { kind: 'run', agent_id: null, at: '2026-12-29T00:06:00Z', summary: 'Ignored system event' },
        ],
      });
    }
    return jsonRes(404, {});
  };

  const client = createFounderOS2Client({ fetcher, baseUrl: base });
  const first = await client.fetchOrg();
  expect(first.ok).toBe(true);
  if (first.ok) {
    expect(first.url).toBe(base);
    expect(first.departments).toEqual([
      { id: 'dept-1', name: 'Land & Curative', slug: 'land', tagline: 'Title work', color: 'chart-1', order: 2 },
    ]);
    expect(first.agents.map(a => [a.id, a.status, a.departmentId])).toEqual([
      ['conductor', 'active', null],
      ['uuid-land', 'running', 'dept-1'],
      ['uuid-old', 'disabled', null],
    ]);
    expect(first.agents[0]?.avatar?.custom_image).toBe(SAMPLE_PNG);
    expect(first.activity).toEqual([
      { kind: 'message', agentId: 'conductor', at: '2026-12-29T00:00:00Z', summary: 'Routed prompt' },
      { kind: 'run', agentId: 'uuid-land', at: '2026-12-29T00:05:00Z', summary: 'Checked title', ok: true },
    ]);
    expect(first.activityError).toBeNull();
  }

  const callCountAfterFirst = calls.length;
  const second = await client.fetchOrg();
  expect(second.ok).toBe(true);
  const secondCalls = calls.slice(callCountAfterFirst).map(c => c.url);
  expect(secondCalls.some(u => u.includes('/auth/'))).toBe(false);
  expect(secondCalls.some(u => u.endsWith('/api/v1/workspaces'))).toBe(false);
});

test('non-loopback hosts never attempt POST /api/v1/auth/local on 401', async () => {
  const calls: string[] = [];
  const client = createFounderOS2Client({
    baseUrl: 'https://remote.example',
    fetcher: async (url) => {
      calls.push(url);
      return jsonRes(401, { error: 'unauthenticated' });
    },
  });
  const res = await client.fetchOrg();
  expect(res).toMatchObject({ ok: false, reason: 'http' });
  expect(calls).toEqual(['https://remote.example/api/v1/workspaces']);
});

test('activity errors do not fail the org read', async () => {
  const base = 'http://127.0.0.1:8801';
  const client = createFounderOS2Client({
    baseUrl: base,
    fetcher: async (url) => {
      if (url.endsWith('/workspaces')) return jsonRes(200, { workspaces: [{ id: 'w1' }] });
      if (url.endsWith('/departments')) return jsonRes(200, { items: [] });
      if (url.includes('/agents?limit=')) return jsonRes(200, { items: [] });
      if (url.includes('/agents/activity')) return jsonRes(500, { error: 'boom' });
      return jsonRes(404, {});
    },
  });
  const res = await client.fetchOrg();
  expect(res).toMatchObject({ ok: true, activity: null });
  if (res.ok) expect(res.activityError).toContain('500');
});

test('multi-workspace selection ignores demo, prefers populated workspace, and honors explicit workspaceId', async () => {
  const base = 'http://127.0.0.1:8801';
  const workspaces = [
    { id: 'ws-demo', name: 'Demo', slug: 'demo', settings: { demo: true } },
    { id: 'ws-empty', name: 'Empty', slug: 'empty' },
    { id: 'ws-real', name: 'FounderOS', slug: 'founderos' },
  ];
  const makeFetcher = (): Fetcher => async (url, init) => {
    if (url.endsWith('/workspaces')) return jsonRes(200, { workspaces });
    const ws = init.headers['X-Workspace-ID'];
    if (url.endsWith('/departments')) {
      return jsonRes(200, { items: ws === 'ws-real' ? [{ id: 'd1', name: 'Ops' }] : [] });
    }
    if (url.includes('/agents?limit=5')) {
      return jsonRes(200, { items: ws === 'ws-real' ? [{ id: 'a1', name: 'A1' }, { id: 'a2', name: 'A2' }] : [{ id: 'c', name: 'Conductor' }] });
    }
    if (url.includes('/agents?limit=200')) {
      return jsonRes(200, { items: [{ id: `agent-${ws}`, name: `Agent ${ws}` }] });
    }
    if (url.includes('/agents/activity')) return jsonRes(200, { items: [] });
    return jsonRes(404, {});
  };

  const auto = await createFounderOS2Client({ baseUrl: base, fetcher: makeFetcher() }).fetchOrg();
  expect(auto.ok).toBe(true);
  if (auto.ok) expect(auto.agents[0]?.id).toBe('agent-ws-real');

  const pinned = await createFounderOS2Client({ baseUrl: base, workspaceId: 'ws-empty', fetcher: makeFetcher() }).fetchOrg();
  expect(pinned.ok).toBe(true);
  if (pinned.ok) expect(pinned.agents[0]?.id).toBe('agent-ws-empty');
});

test('createOrgFetcher falls back from refused :4100 to :8801 and latches, handles 404 on explicit :8801, and leaves live :4100 alone', async () => {
  const seenFallback: string[] = [];
  const fbFetcher: Fetcher = async (url) => {
    seenFallback.push(url);
    if (url.startsWith('http://127.0.0.1:4100')) throw new Error('ECONNREFUSED');
    if (url.endsWith('/workspaces')) return jsonRes(200, { workspaces: [{ id: 'ws-1' }] });
    if (url.endsWith('/departments')) return jsonRes(200, { items: [{ id: 'd1', name: 'Sales' }] });
    if (url.includes('/agents?limit=')) return jsonRes(200, { items: [{ id: 'c1', slug: 'conductor', name: 'Conductor', status: 'idle' }] });
    if (url.includes('/agents/activity')) return jsonRes(200, { items: [] });
    return jsonRes(404, {});
  };
  const org = createOrgFetcher({ fetcher: fbFetcher, baseUrl: 'http://127.0.0.1:4100', fallbackUrl: 'http://127.0.0.1:8801' });
  const r1 = await org.fetch();
  expect(r1.ok).toBe(true);
  if (r1.ok) expect(r1.url).toBe('http://127.0.0.1:8801');
  const mark = seenFallback.length;
  const r2 = await org.fetch();
  expect(r2.ok).toBe(true);
  expect(seenFallback.slice(mark).some(u => u.includes(':4100'))).toBe(false);

  // Explicit FOUNDEROS_URL pointing at :8801 answers 404 on legacy routes -> switches to v2 on :8801.
  const explicit = createOrgFetcher({
    baseUrl: 'http://127.0.0.1:8801',
    fetcher: async (url) => {
      if (url.endsWith('/api/departments') || url.endsWith('/api/agents') || url.endsWith('/api/agents/activity')) {
        return jsonRes(404, {});
      }
      if (url.endsWith('/workspaces')) return jsonRes(200, { workspaces: [{ id: 'ws-1' }] });
      if (url.endsWith('/departments')) return jsonRes(200, { items: [{ id: 'd1', name: 'Ops' }] });
      if (url.includes('/agents?limit=')) return jsonRes(200, { items: [] });
      if (url.includes('/agents/activity')) return jsonRes(200, { items: [] });
      return jsonRes(404, {});
    },
  });
  expect(await explicit.fetch()).toMatchObject({ ok: true, url: 'http://127.0.0.1:8801' });

  // Live legacy :4100 never touches :8801.
  const legacyCalls: string[] = [];
  const legacy = createOrgFetcher({
    baseUrl: 'http://127.0.0.1:4100',
    fallbackUrl: 'http://127.0.0.1:8801',
    fetcher: async (url) => {
      legacyCalls.push(url);
      if (url.endsWith('/api/departments')) return jsonRes(200, { departments: [] });
      if (url.endsWith('/api/agents')) return jsonRes(200, { agents: [] });
      if (url.endsWith('/api/agents/activity')) return jsonRes(200, { events: [] });
      return jsonRes(500, {});
    },
  });
  expect(await legacy.fetch()).toMatchObject({ ok: true, url: 'http://127.0.0.1:4100' });
  expect(legacyCalls.some(u => u.includes(':8801'))).toBe(false);

  // Both unreachable reports failure honestly mentioning both URLs.
  const bothDown = createOrgFetcher({
    baseUrl: 'http://127.0.0.1:4100',
    fallbackUrl: 'http://127.0.0.1:8801',
    fetcher: async () => { throw new Error('ECONNREFUSED'); },
  });
  const downRes = await bothDown.fetch();
  expect(downRes).toMatchObject({ ok: false, reason: 'unreachable', url: 'http://127.0.0.1:4100' });
  if (!downRes.ok) {
    expect(downRes.message).toContain('127.0.0.1:4100');
    expect(downRes.message).toContain('127.0.0.1:8801');
  }
});

test('fetchCompanyOrg uses fallbackDirectory when legacy /api routes are offline', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'fos2-org-'));
  try {
    const res = await fetchCompanyOrg(
      async () => { throw new Error('offline'); },
      'http://127.0.0.1:4100',
      home,
      '',
      async () => ({
        departments: [{ id: 'dept-1', name: 'Operations', slug: 'ops', tagline: '', color: '', order: 0 }],
        agents: [{ id: 'a-1', departmentId: 'dept-1', name: 'Ops Lead', role: 'Lead', status: 'active', tier: 'lead', description: '', model: '', tools: ['calendar'], parentId: null, instance: 'native' }],
        tools: [{ id: 'calendar', name: 'Calendar' }],
      }),
    );
    expect(res.workspaces).toHaveLength(1);
    const titles = res.workspaces[0]!.nodes.map(n => n.title);
    expect(titles).toEqual(expect.arrayContaining(['Operations', 'Ops Lead', 'Calendar']));
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
