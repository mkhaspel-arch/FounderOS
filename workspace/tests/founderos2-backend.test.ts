import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { CONTENT_URL, founderOS2Path, isLoopbackUrl, resolveWebEnvUrl, webAppUrl } from '../src/shared/urls';
import { HIDE_OS_SIDEBAR_CSS } from '../src/shared/guest-chrome';
import type { Fetcher, FetchResponse } from '../src/main/backend';
import { fetchCompanyOrg } from '../src/main/company-org';
import { createFounderOS2Client, createOrgFetcher, discoverWebTarget } from '../src/main/founderos2';
import { followGuestTheme } from '../src/renderer/apps/guest-theme';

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

function typedRes(status: number, contentType: string): FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({}),
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
  };
}

test('founderOS2Path and webAppUrl map legacy routes for FounderOS 2.0', () => {
  expect(founderOS2Path('/')).toBe('/home');
  expect(founderOS2Path('/org')).toBe('/agents?tab=map');
  expect(founderOS2Path('/agents')).toBe('/agents');
  expect(founderOS2Path('/skills')).toBe('/skills');
  expect(founderOS2Path('/brain')).toBe('/brain');
  expect(founderOS2Path('/blueprint')).toBe('/blueprint');
  expect(founderOS2Path('/funnel')).toBe('/funnel');
  expect(founderOS2Path('/integrations')).toBe('/connections');
  expect(founderOS2Path('/usage')).toBe('/usage');
  expect(founderOS2Path('/comms')).toBe('/chat');
  expect(founderOS2Path('/social')).toBe('/studio');
  expect(founderOS2Path('/workflows')).toBe('/lab');
  expect(founderOS2Path('/doctor')).toBe('/settings');
  expect(founderOS2Path('/analytics')).toBe('/usage');
  for (const r of ['/personas', '/brand-deals', '/finances', '/trading', '/clients', '/crm', '/adpilot']) {
    expect(founderOS2Path(r), r).toBe('/apps');
  }
  expect(founderOS2Path('/custom')).toBe('/custom');

  expect(webAppUrl('http://127.0.0.1:5300', '/org', 'founderos2')).toBe('http://127.0.0.1:5300/agents?tab=map');
  expect(webAppUrl('http://127.0.0.1:5300', '/', 'founderos2')).toBe('http://127.0.0.1:5300/home');
  expect(webAppUrl('http://127.0.0.1:5300', '/skills', 'founderos2')).toBe('http://127.0.0.1:5300/skills');
  expect(webAppUrl('http://127.0.0.1:5300', '/integrations', 'founderos2')).toBe('http://127.0.0.1:5300/connections');
  expect(webAppUrl('http://127.0.0.1:5300', '/content', 'founderos2')).toBe(CONTENT_URL);
  expect(webAppUrl('http://127.0.0.1:4100', '/org', 'legacy')).toBe('http://127.0.0.1:4100/org');
  expect(webAppUrl('http://127.0.0.1:4100', '/org')).toBe('http://127.0.0.1:4100/org');
  expect(() => webAppUrl('http://127.0.0.1:5300', 'org', 'founderos2')).toThrow();
  expect(() => webAppUrl('http://127.0.0.1:5300', '//evil.test/x', 'founderos2')).toThrow();
});

test('resolveWebEnvUrl accepts plain http(s) URLs and rejects invalid values', () => {
  expect(resolveWebEnvUrl({ FOUNDEROS_WEB_URL: '  http://127.0.0.1:5300/  ' })).toBe('http://127.0.0.1:5300');
  expect(resolveWebEnvUrl({ FOUNDEROS_WEB_URL: 'https://web.example/fos/' })).toBe('https://web.example/fos');
  expect(resolveWebEnvUrl({ FOUNDEROS_WEB_URL: '   ' })).toBeNull();
  expect(resolveWebEnvUrl({})).toBeNull();
  expect(resolveWebEnvUrl({ FOUNDEROS_WEB_URL: 'ftp://example.test' })).toBeNull();
  expect(resolveWebEnvUrl({ FOUNDEROS_WEB_URL: 'https://user:pass@example.test' })).toBeNull();
  expect(resolveWebEnvUrl({ FOUNDEROS_WEB_URL: 'http://127.0.0.1:5300?a=1' })).toBeNull();
  expect(resolveWebEnvUrl({ FOUNDEROS_WEB_URL: 'not-a-url' })).toBeNull();
});

test('discoverWebTarget chooses legacy, :5300 dev, :8801 build, and explicit env overrides accurately', async () => {
  // Legacy :4100 reachable -> stays legacy.
  expect(
    await discoverWebTarget({
      baseUrl: 'http://127.0.0.1:4100',
      baseUrlSource: 'default',
      fetcher: async (url) => {
        if (url === 'http://127.0.0.1:4100/api/departments') return typedRes(200, 'application/json');
        throw new Error('unexpected ' + url);
      },
    }),
  ).toEqual({ url: 'http://127.0.0.1:4100', mode: 'legacy' });

  // :4100 down, :5300 returns 200 HTML, :8801 returns 404 JSON (make fos-dev) -> :5300 founderos2.
  expect(
    await discoverWebTarget({
      baseUrl: 'http://127.0.0.1:4100',
      baseUrlSource: 'default',
      fetcher: async (url) => {
        if (url.startsWith('http://127.0.0.1:4100')) throw new Error('ECONNREFUSED');
        if (url === 'http://127.0.0.1:5300/') return typedRes(200, 'text/html; charset=utf-8');
        if (url === 'http://127.0.0.1:8801/') return typedRes(404, 'application/json');
        if (url === 'http://127.0.0.1:8801/api/v1/auth/csrf') return typedRes(200, 'application/json');
        throw new Error('unexpected ' + url);
      },
    }),
  ).toEqual({ url: 'http://127.0.0.1:5300', mode: 'founderos2' });

  // :4100 down, :5300 down, :8801 returns 200 HTML (make fos-app) -> :8801 founderos2.
  expect(
    await discoverWebTarget({
      baseUrl: 'http://127.0.0.1:4100',
      baseUrlSource: 'default',
      fetcher: async (url) => {
        if (url.startsWith('http://127.0.0.1:4100') || url.startsWith('http://127.0.0.1:5300')) {
          throw new Error('ECONNREFUSED');
        }
        if (url === 'http://127.0.0.1:8801/') return typedRes(200, 'text/html');
        if (url === 'http://127.0.0.1:8801/api/v1/auth/csrf') return typedRes(200, 'application/json');
        throw new Error('unexpected ' + url);
      },
    }),
  ).toEqual({ url: 'http://127.0.0.1:8801', mode: 'founderos2' });

  // :4100 down, :5300 down, :8801 returns 404 JSON on / and 200 on csrf -> :5300 founderos2.
  expect(
    await discoverWebTarget({
      baseUrl: 'http://127.0.0.1:4100',
      baseUrlSource: 'default',
      fetcher: async (url) => {
        if (url.startsWith('http://127.0.0.1:4100') || url.startsWith('http://127.0.0.1:5300')) {
          throw new Error('ECONNREFUSED');
        }
        if (url === 'http://127.0.0.1:8801/') return typedRes(404, 'application/json');
        if (url === 'http://127.0.0.1:8801/api/v1/auth/csrf') return typedRes(200, 'application/json');
        throw new Error('unexpected ' + url);
      },
    }),
  ).toEqual({ url: 'http://127.0.0.1:5300', mode: 'founderos2' });

  // Explicit FOUNDEROS_URL pointing at :8801 (API only) with :5300 serving HTML -> :5300 founderos2.
  expect(
    await discoverWebTarget({
      baseUrl: 'http://127.0.0.1:8801',
      baseUrlSource: 'env',
      fetcher: async (url) => {
        if (url === 'http://127.0.0.1:8801/api/v1/auth/csrf') return typedRes(200, 'application/json');
        if (url === 'http://127.0.0.1:8801/') return typedRes(404, 'application/json');
        if (url === 'http://127.0.0.1:5300/') return typedRes(200, 'text/html');
        throw new Error('unexpected ' + url);
      },
    }),
  ).toEqual({ url: 'http://127.0.0.1:5300', mode: 'founderos2' });

  // Explicit FOUNDEROS_WEB_URL pointing at :5300 -> :5300 founderos2 without probing.
  expect(
    await discoverWebTarget({
      baseUrl: 'http://127.0.0.1:4100',
      baseUrlSource: 'default',
      webEnvUrl: 'http://127.0.0.1:5300/',
      fetcher: async () => {
        throw new Error('should not probe');
      },
    }),
  ).toEqual({ url: 'http://127.0.0.1:5300', mode: 'founderos2' });
});

test('followGuestTheme in founderos2 mode inserts only HIDE_OS_SIDEBAR_CSS', async () => {
  const inserted: string[] = [];
  const guest = {
    insertCSS: async (css: string) => {
      inserted.push(css);
      return `k-${inserted.length}`;
    },
    removeInsertedCSS: async () => undefined,
  };
  const theme = followGuestTheme(guest, 'founderos2');
  await theme.apply();
  theme.dispose();
  expect(inserted).toEqual([HIDE_OS_SIDEBAR_CSS]);
  expect(inserted[0]).toContain('[data-slot="sidebar"] { display: none !important; }');
  expect(inserted[0]).not.toContain('html, body { background: transparent !important; }');
});

test('Go nil settings and items normalize cleanly', async () => {
  const client = createFounderOS2Client({
    baseUrl: 'http://127.0.0.1:8801',
    fetcher: async (url) => {
      if (url.endsWith('/workspaces')) return jsonRes(200, { workspaces: [{ id: 'ws-null', name: null, slug: null, settings: null }] });
      if (url.endsWith('/departments')) return jsonRes(200, { items: null });
      if (url.includes('/agents?limit=')) return jsonRes(200, { items: null, next_cursor: null });
      if (url.includes('/agents/activity')) return jsonRes(200, { items: null });
      return jsonRes(404, {});
    },
  });
  const res = await client.fetchOrg();
  expect(res).toMatchObject({ ok: true, departments: [], agents: [], activity: [] });
});

test('saveAvatar handles CSRF, Conductor UUID mapping, PUT/DELETE, 401 retry, and OrgFetcher delegation', async () => {
  const calls: Array<{ method: string; url: string; headers: Record<string, string>; body?: string }> = [];
  let authed = false;
  let force401Once = true;

  const fetcher: Fetcher = async (url, init) => {
    calls.push({ method: init.method, url, headers: init.headers, body: init.body });
    if (url.endsWith('/api/departments') || url.endsWith('/api/agents') || url.endsWith('/api/agents/activity')) {
      throw new Error('ECONNREFUSED');
    }
    if (url.endsWith('/api/v1/auth/csrf')) {
      return jsonRes(200, { csrf_token: 'csrf-tok-1' }, ['csrf_token=csrf-tok-1; Path=/']);
    }
    if (url.endsWith('/api/v1/auth/local')) {
      authed = true;
      return jsonRes(200, { ok: true }, ['session_token=sess-1; Path=/']);
    }
    if (url.endsWith('/api/v1/workspaces')) {
      if (!authed) return jsonRes(401, {});
      return jsonRes(200, { workspaces: [{ id: 'ws-1', slug: 'main', settings: null }] });
    }
    if (url.endsWith('/api/v1/fos/settings/departments')) {
      return jsonRes(200, { items: [] });
    }
    if (url.includes('/api/v1/fos/agents?limit=')) {
      return jsonRes(200, {
        items: [{
          id: 'cond-uuid-99',
          slug: 'conductor',
          name: 'Conductor',
          status: 'idle',
          avatar: { character: 'orbit', palette: 'cat-8', accessory: 'glasses', custom_image: null },
        }],
      });
    }
    if (url.includes('/api/v1/fos/agents/activity')) {
      return jsonRes(200, { items: [] });
    }
    if (url.endsWith('/api/v1/fos/agents/cond-uuid-99/avatar')) {
      if (init.method === 'PUT' && force401Once) {
        force401Once = false;
        return jsonRes(401, {});
      }
      return jsonRes(200, { ok: true });
    }
    return jsonRes(404, {});
  };

  const org = createOrgFetcher({
    fetcher,
    baseUrl: 'http://127.0.0.1:4100',
    fallbackUrl: 'http://127.0.0.1:8801',
  });
  expect((await org.fetch()).ok).toBe(true);

  const putRes = await org.saveAvatar({ agentId: 'conductor', customImage: SAMPLE_PNG });
  expect(putRes).toEqual({ ok: true });
  const putCalls = calls.filter(c => c.method === 'PUT' && c.url.endsWith('/api/v1/fos/agents/cond-uuid-99/avatar'));
  expect(putCalls).toHaveLength(2); // first 401, then retried after local session refresh
  expect(putCalls[1]!.headers['X-Workspace-ID']).toBe('ws-1');
  expect(putCalls[1]!.headers['X-CSRF-Token']).toBe('csrf-tok-1');
  expect(JSON.parse(putCalls[1]!.body!)).toEqual({
    character: 'orbit',
    palette: 'cat-8',
    accessory: 'glasses',
    custom_image: SAMPLE_PNG,
  });

  const delRes = await org.saveAvatar({ agentId: 'conductor', reset: true });
  expect(delRes).toEqual({ ok: true });
  const delCall = calls.find(c => c.method === 'DELETE' && c.url.endsWith('/api/v1/fos/agents/cond-uuid-99/avatar'));
  expect(delCall).toBeDefined();
  expect(delCall!.headers['X-CSRF-Token']).toBe('csrf-tok-1');
});
