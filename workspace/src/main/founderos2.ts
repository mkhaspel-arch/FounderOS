/**
 * FounderOS 2.0 Go backend adapter for the glass desktop workspace.
 *
 * Keeps the legacy operator server client (backend.ts) untouched while allowing
 * workspace/ to fall back to (or explicitly target) a FounderOS 2.0 server
 * (default http://127.0.0.1:8801) with loopback local-owner auth, cached
 * workspace discovery, pagination, and full avatar/Conductor/activity mapping.
 */
import { z } from 'zod';
import { ActivityEventSchema, type ActivityEvent } from '../shared/activity';
import type { AgentAvatarSaveRequest, OrgResult } from '../shared/channels';
import { AgentSchema, CONDUCTOR_ID, DepartmentSchema, type Agent, type Department } from '../shared/org';
import {
  isLoopbackUrl,
  LOCAL_FOUNDEROS_2_URL,
  LOCAL_FOUNDEROS_2_WEB_URL,
  type WebMode,
} from '../shared/urls';
import type { ActionResult } from '../shared/workspace-data';
import { fetchOrg, type Fetcher, type FetchResponse } from './backend';

type Reason = 'unreachable' | 'http' | 'invalid';

class Failure extends Error {
  readonly reason: Reason;
  constructor(reason: Reason, message: string) {
    super(message);
    this.reason = reason;
  }
}

function describe(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const code = (err.cause as { code?: string } | undefined)?.code;
  return code && !err.message.includes(code) ? `${err.message} (${code})` : err.message;
}

function firstIssue(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}` : 'unexpected shape';
}

const CsrfSchema = z.object({ csrf_token: z.string().min(1) });

const WorkspaceRowSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullish().transform((v) => v ?? ''),
  slug: z.string().nullish().transform((v) => v ?? ''),
  settings: z.record(z.string(), z.unknown()).nullish(),
});
const WorkspacesListSchema = z.object({ workspaces: z.array(WorkspaceRowSchema) });

const FosDepartmentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().nullish(),
  tagline: z.string().nullish(),
  colour_token: z.string().nullish(),
  position: z.number().nullish(),
});
const FosDepartmentsListSchema = z.object({
  items: z.array(FosDepartmentSchema).nullish().transform((v) => v ?? []),
});

const FosAvatarSchema = z.object({
  character: z.string().nullish(),
  palette: z.string().nullish(),
  accessory: z.string().nullish(),
  custom_image: z.string().nullish(),
});

const FosAgentSchema = z.object({
  id: z.string().min(1),
  slug: z.string().nullish(),
  name: z.string().min(1),
  role: z.string().nullish(),
  department_id: z.string().nullish(),
  tier: z.string().nullish(),
  status: z.string().nullish(),
  builtin: z.boolean().nullish(),
  builtin_key: z.string().nullish(),
  runner: z.string().nullish(),
  avatar: FosAvatarSchema.nullish(),
});
const FosAgentsListSchema = z.object({
  items: z.array(FosAgentSchema).nullish().transform((v) => v ?? []),
  next_cursor: z.string().nullish(),
});

const FosActivityItemSchema = z.object({
  kind: z.string().nullish(),
  agent_id: z.string().nullish(),
  at: z.string().nullish(),
  summary: z.string().nullish(),
  ok: z.boolean().nullish(),
});
const FosActivityListSchema = z.object({
  items: z.array(FosActivityItemSchema).nullish().transform((v) => v ?? []),
});

const FosToolsListSchema = z.object({
  items: z.array(z.object({ name: z.string().min(1) })).nullish().transform((v) => v ?? []),
});

export type DirectorySnapshot = {
  departments: Department[];
  agents: Agent[];
  tools: Array<{ id: string; name: string }>;
};

export type FounderOS2Client = {
  readonly baseUrl: string;
  fetchOrg(): Promise<OrgResult>;
  readDirectory(): Promise<DirectorySnapshot | null>;
  saveAvatar(req: AgentAvatarSaveRequest): Promise<ActionResult>;
};

const MAX_AGENT_PAGES = 5;
const MAX_PROBE_WORKSPACES = 5;

function mapAgentStatus(raw: string | null | undefined): string {
  const status = (raw ?? '').trim().toLowerCase();
  if (!status) return 'unknown';
  if (status === 'idle') return 'active';
  if (status === 'archived') return 'disabled';
  return raw!.trim();
}

function mapDepartment(d: z.infer<typeof FosDepartmentSchema>): Department {
  return DepartmentSchema.parse({
    id: d.id,
    name: d.name,
    slug: d.slug ?? '',
    tagline: d.tagline ?? '',
    color: d.colour_token ?? '',
    order: d.position ?? 0,
  });
}

function mapAgent(a: z.infer<typeof FosAgentSchema>): { agent: Agent; isConductor: boolean } {
  const isConductor = a.slug === CONDUCTOR_ID || a.builtin_key === CONDUCTOR_ID;
  const avatar = a.avatar
    ? {
        ...(a.avatar.character ? { character: a.avatar.character } : {}),
        ...(a.avatar.palette ? { palette: a.avatar.palette } : {}),
        accessory: a.avatar.accessory ?? null,
        custom_image: a.avatar.custom_image ?? null,
      }
    : undefined;
  const agent = AgentSchema.parse({
    id: isConductor ? CONDUCTOR_ID : a.id,
    departmentId: a.department_id ?? null,
    name: a.name,
    role: a.role ?? '',
    status: mapAgentStatus(a.status),
    tier: a.tier || 'worker',
    description: a.role ?? '',
    model: a.runner || '',
    tools: [],
    parentId: null,
    instance: a.runner || (a.builtin ? 'builtin' : 'native'),
    avatar,
  });
  return { agent, isConductor };
}

export function createFounderOS2Client(options: {
  fetcher: Fetcher;
  baseUrl: string;
  workspaceId?: string;
  timeoutMs?: number;
}): FounderOS2Client {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 8000;
  const loopback = isLoopbackUrl(baseUrl);
  const cookies = new Map<string, string>();
  let cachedWorkspaceId: string | null = null;
  let pendingSession: Promise<void> | null = null;
  let csrfToken: string | null = null;
  const agentMeta = new Map<string, { rawId: string; character: string; palette: string; accessory: string | null }>();

  function recordCookies(res: FetchResponse): void {
    const raw =
      res.headers?.getSetCookie?.() ??
      (() => {
        const single = res.headers?.get('set-cookie');
        return single ? [single] : [];
      })();
    for (const header of raw) {
      const pair = header.split(';')[0]?.trim();
      if (!pair) continue;
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (name) cookies.set(name, value);
    }
  }

  function cookieHeader(): string {
    return [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  async function requestJson(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    route: string,
    extraHeaders: Record<string, string> = {},
    limitMs = timeoutMs,
    body?: string,
  ): Promise<{ ok: boolean; status: number; body: unknown }> {
    const url = baseUrl + route;
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, limitMs);
    const tooSlow = () => new Failure('unreachable', `${url} timed out after ${limitMs} ms`);
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...extraHeaders,
    };
    const cookie = cookieHeader();
    if (cookie) headers.cookie = cookie;
    try {
      let res: FetchResponse;
      try {
        res = await options.fetcher(url, {
          method,
          signal: ctl.signal,
          headers,
          ...(body !== undefined ? { body } : {}),
          credentials: loopback ? 'include' : 'omit',
        });
      } catch (err) {
        throw timedOut ? tooSlow() : new Failure('unreachable', `${url}: ${describe(err)}`);
      }
      recordCookies(res);
      if (!res.ok) return { ok: false, status: res.status, body: null };
      try {
        const parsedBody = await res.json();
        return { ok: true, status: res.status, body: parsedBody };
      } catch {
        throw timedOut ? tooSlow() : new Failure('invalid', `${url} did not return JSON`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async function ensureCsrfToken(force = false): Promise<string> {
    if (!force && csrfToken) return csrfToken;
    const csrfRes = await requestJson('GET', '/api/v1/auth/csrf');
    if (!csrfRes.ok) {
      throw new Failure('http', `${baseUrl}/api/v1/auth/csrf answered HTTP ${csrfRes.status}`);
    }
    const csrf = CsrfSchema.safeParse(csrfRes.body);
    if (!csrf.success) {
      throw new Failure('invalid', `/api/v1/auth/csrf ${firstIssue(csrf.error)}`);
    }
    csrfToken = csrf.data.csrf_token;
    return csrfToken;
  }

  async function ensureLocalSession(): Promise<void> {
    if (!loopback) {
      throw new Failure('http', `${baseUrl}/api/v1/workspaces answered HTTP 401`);
    }
    if (pendingSession) return pendingSession;
    pendingSession = (async () => {
      const token = await ensureCsrfToken(true);
      const localRes = await requestJson('POST', '/api/v1/auth/local', {
        'X-CSRF-Token': token,
      });
      if (!localRes.ok) {
        throw new Failure('http', `${baseUrl}/api/v1/auth/local answered HTTP ${localRes.status}`);
      }
    })().finally(() => {
      pendingSession = null;
    });
    return pendingSession;
  }

  async function resolveWorkspaceId(allowAuthRetry = true): Promise<string> {
    if (cachedWorkspaceId) return cachedWorkspaceId;
    let res = await requestJson('GET', '/api/v1/workspaces');
    if (res.status === 401 && allowAuthRetry && loopback) {
      await ensureLocalSession();
      res = await requestJson('GET', '/api/v1/workspaces');
    }
    if (!res.ok) {
      throw new Failure('http', `${baseUrl}/api/v1/workspaces answered HTTP ${res.status}`);
    }
    const parsed = WorkspacesListSchema.safeParse(res.body);
    if (!parsed.success) {
      throw new Failure('invalid', `/api/v1/workspaces ${firstIssue(parsed.error)}`);
    }
    const list = parsed.data.workspaces;
    if (list.length === 0) {
      throw new Failure('invalid', `${baseUrl}/api/v1/workspaces returned no workspaces`);
    }
    if (options.workspaceId && list.some((w) => w.id === options.workspaceId)) {
      cachedWorkspaceId = options.workspaceId;
      return cachedWorkspaceId;
    }
    if (list.length === 1) {
      cachedWorkspaceId = list[0]!.id;
      return cachedWorkspaceId;
    }
    const nonDemo = list.filter((w) => w.slug !== 'demo' && w.settings?.demo !== true);
    const candidates = nonDemo.length > 0 ? nonDemo : list;
    if (candidates.length === 1) {
      cachedWorkspaceId = candidates[0]!.id;
      return cachedWorkspaceId;
    }
    for (const candidate of candidates.slice(0, MAX_PROBE_WORKSPACES)) {
      const headers = { 'X-Workspace-ID': candidate.id };
      const [depsRes, agentsRes] = await Promise.all([
        requestJson('GET', '/api/v1/fos/settings/departments', headers).catch(() => null),
        requestJson('GET', '/api/v1/fos/agents?limit=5', headers).catch(() => null),
      ]);
      const depsCount = depsRes?.ok ? (FosDepartmentsListSchema.safeParse(depsRes.body).data?.items.length ?? 0) : 0;
      const agentsCount = agentsRes?.ok ? (FosAgentsListSchema.safeParse(agentsRes.body).data?.items.length ?? 0) : 0;
      if (depsCount > 0 || agentsCount > 1) {
        cachedWorkspaceId = candidate.id;
        return cachedWorkspaceId;
      }
    }
    cachedWorkspaceId = candidates[0]!.id;
    return cachedWorkspaceId;
  }

  async function getWorkspaceJson(
    route: string,
    workspaceId: string,
  ): Promise<{ ok: boolean; status: number; body: unknown }> {
    return requestJson('GET', route, { 'X-Workspace-ID': workspaceId });
  }

  async function fetchDepartments(workspaceId: string): Promise<{ status: number; departments: Department[] }> {
    const res = await getWorkspaceJson('/api/v1/fos/settings/departments', workspaceId);
    if (!res.ok) return { status: res.status, departments: [] };
    const parsed = FosDepartmentsListSchema.safeParse(res.body);
    if (!parsed.success) {
      throw new Failure('invalid', `/api/v1/fos/settings/departments ${firstIssue(parsed.error)}`);
    }
    return { status: res.status, departments: parsed.data.items.map(mapDepartment) };
  }

  async function fetchAgents(
    workspaceId: string,
  ): Promise<{ status: number; agents: Agent[]; conductorRawId: string | null }> {
    const agents: Agent[] = [];
    const seenCursors = new Set<string>();
    let conductorRawId: string | null = null;
    let cursor = '';
    for (let page = 0; page < MAX_AGENT_PAGES; page++) {
      const suffix = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const res = await getWorkspaceJson(`/api/v1/fos/agents?limit=200${suffix}`, workspaceId);
      if (!res.ok) return { status: res.status, agents: [], conductorRawId: null };
      const parsed = FosAgentsListSchema.safeParse(res.body);
      if (!parsed.success) {
        throw new Failure('invalid', `/api/v1/fos/agents ${firstIssue(parsed.error)}`);
      }
      for (const row of parsed.data.items) {
        const mapped = mapAgent(row);
        if (mapped.isConductor) conductorRawId = row.id;
        agentMeta.set(mapped.agent.id, {
          rawId: row.id,
          character: row.avatar?.character || (mapped.isConductor ? 'orbit' : 'pip'),
          palette: row.avatar?.palette || 'cat-8',
          accessory: row.avatar?.accessory ?? null,
        });
        agents.push(mapped.agent);
      }
      const next = parsed.data.next_cursor?.trim() ?? '';
      if (!next || seenCursors.has(next)) break;
      seenCursors.add(next);
      cursor = next;
    }
    return { status: 200, agents, conductorRawId };
  }

  async function fetchActivity(
    workspaceId: string,
    conductorRawId: string | null,
  ): Promise<{ activity: ActivityEvent[] | null; activityError: string | null }> {
    try {
      const res = await getWorkspaceJson('/api/v1/fos/agents/activity?limit=100', workspaceId);
      if (!res.ok) {
        return { activity: null, activityError: `${baseUrl}/api/v1/fos/agents/activity answered HTTP ${res.status}` };
      }
      const parsed = FosActivityListSchema.safeParse(res.body);
      if (!parsed.success) {
        return { activity: null, activityError: `/api/v1/fos/agents/activity ${firstIssue(parsed.error)}` };
      }
      const events: ActivityEvent[] = [];
      for (const item of parsed.data.items) {
        const rawAgentId = item.agent_id?.trim() ?? '';
        if (!rawAgentId) continue;
        events.push(
          ActivityEventSchema.parse({
            kind: item.kind || 'run',
            agentId: conductorRawId && rawAgentId === conductorRawId ? CONDUCTOR_ID : rawAgentId,
            at: item.at ?? '',
            summary: item.summary ?? '',
            ...(typeof item.ok === 'boolean' ? { ok: item.ok } : {}),
          }),
        );
      }
      return { activity: events, activityError: null };
    } catch (err) {
      return { activity: null, activityError: err instanceof Error ? err.message : String(err) };
    }
  }

  async function runFetchOrg(retried: boolean): Promise<OrgResult> {
    const started = Date.now();
    const fetchedAt = new Date(started).toISOString();
    const fail = (reason: Reason, message: string): OrgResult => ({ ok: false, reason, message, url: baseUrl, fetchedAt });
    try {
      const wsId = await resolveWorkspaceId(!retried);
      const [depsRes, agentsRes] = await Promise.all([fetchDepartments(wsId), fetchAgents(wsId)]);
      const badStatus = [depsRes.status, agentsRes.status].find((s) => s < 200 || s >= 300);
      if (badStatus !== undefined) {
        if ((badStatus === 401 || badStatus === 404) && !retried) {
          cachedWorkspaceId = null;
          if (badStatus === 401 && loopback) await ensureLocalSession();
          return runFetchOrg(true);
        }
        const path = depsRes.status !== 200 ? '/api/v1/fos/settings/departments' : '/api/v1/fos/agents';
        return fail('http', `${baseUrl}${path} answered HTTP ${badStatus}`);
      }
      const { activity, activityError } = await fetchActivity(wsId, agentsRes.conductorRawId);
      return {
        ok: true,
        departments: depsRes.departments,
        agents: agentsRes.agents,
        activity,
        activityError,
        url: baseUrl,
        fetchedAt,
        ms: Date.now() - started,
      };
    } catch (err) {
      return err instanceof Failure ? fail(err.reason, err.message) : fail('unreachable', describe(err));
    }
  }

  async function readDirectory(): Promise<DirectorySnapshot | null> {
    try {
      const wsId = await resolveWorkspaceId(true);
      const [depsRes, agentsRes, toolsRes] = await Promise.all([
        fetchDepartments(wsId),
        fetchAgents(wsId),
        getWorkspaceJson('/api/v1/fos/agents/tools', wsId).catch(() => null),
      ]);
      if (depsRes.status < 200 || depsRes.status >= 300 || agentsRes.status < 200 || agentsRes.status >= 300) {
        return null;
      }
      const tools =
        toolsRes?.ok
          ? (FosToolsListSchema.safeParse(toolsRes.body).data?.items.map((t) => ({ id: t.name, name: t.name })) ?? [])
          : [];
      return { departments: depsRes.departments, agents: agentsRes.agents, tools };
    } catch {
      return null;
    }
  }

  async function saveAvatar(req: AgentAvatarSaveRequest): Promise<ActionResult> {
    try {
      const wsId = await resolveWorkspaceId(true);
      let meta = agentMeta.get(req.agentId);
      if (!meta) {
        await fetchAgents(wsId);
        meta = agentMeta.get(req.agentId);
      }
      if (req.agentId === CONDUCTOR_ID && !meta) {
        return { ok: false, error: 'Conductor agent was not found on FounderOS.' };
      }
      const rawId = meta?.rawId ?? req.agentId;
      const route = `/api/v1/fos/agents/${encodeURIComponent(rawId)}/avatar`;
      const payload = req.reset
        ? undefined
        : JSON.stringify({
            character: req.character || meta?.character || (req.agentId === CONDUCTOR_ID ? 'orbit' : 'pip'),
            palette: req.palette || meta?.palette || 'cat-8',
            accessory: req.accessory !== undefined ? req.accessory : (meta?.accessory ?? null),
            custom_image: req.customImage ?? '',
          });

      const sendOnce = async (forceCsrf: boolean) => {
        const token = await ensureCsrfToken(forceCsrf);
        return requestJson(
          req.reset ? 'DELETE' : 'PUT',
          route,
          { 'X-Workspace-ID': wsId, 'X-CSRF-Token': token },
          timeoutMs,
          payload,
        );
      };

      let res = await sendOnce(false);
      if ((res.status === 401 || res.status === 403) && loopback) {
        await ensureLocalSession();
        res = await sendOnce(true);
      }
      if (!res.ok) {
        return { ok: false, error: `${baseUrl}${route} answered HTTP ${res.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return {
    baseUrl,
    fetchOrg: () => runFetchOrg(false),
    readDirectory,
    saveAvatar,
  };
}

export type OrgFetcher = {
  fetch(): Promise<OrgResult>;
  readDirectory(): Promise<DirectorySnapshot | null>;
  saveAvatar(req: AgentAvatarSaveRequest): Promise<ActionResult>;
};

export function createOrgFetcher(options: {
  fetcher: Fetcher;
  baseUrl: string;
  fallbackUrl?: string;
  workspaceId?: string;
  timeoutMs?: number;
}): OrgFetcher {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fallbackUrl = options.fallbackUrl?.replace(/\/+$/, '');
  const baseClient = createFounderOS2Client({
    fetcher: options.fetcher,
    baseUrl,
    workspaceId: options.workspaceId,
    timeoutMs: options.timeoutMs,
  });
  const fallbackClient =
    fallbackUrl && fallbackUrl !== baseUrl
      ? createFounderOS2Client({
          fetcher: options.fetcher,
          baseUrl: fallbackUrl,
          workspaceId: options.workspaceId,
          timeoutMs: options.timeoutMs,
        })
      : null;

  let latch: 'legacy' | 'founderos2-base' | 'founderos2-fallback' | null = null;

  async function fetch(): Promise<OrgResult> {
    if (latch === 'founderos2-base') {
      const res = await baseClient.fetchOrg();
      if (!res.ok && res.reason === 'unreachable') latch = null;
      return res;
    }
    if (latch === 'founderos2-fallback' && fallbackClient) {
      const res = await fallbackClient.fetchOrg();
      if (!res.ok && res.reason === 'unreachable') latch = null;
      return res;
    }

    const primary = await fetchOrg(options.fetcher, baseUrl, options.timeoutMs);
    if (primary.ok) {
      latch = 'legacy';
      return primary;
    }
    if (primary.reason === 'http' && /\bHTTP 404\b/.test(primary.message)) {
      const v2 = await baseClient.fetchOrg();
      if (v2.ok) {
        latch = 'founderos2-base';
        return v2;
      }
      return v2;
    }
    if (primary.reason === 'unreachable' && fallbackClient) {
      const fb = await fallbackClient.fetchOrg();
      if (fb.ok) {
        latch = 'founderos2-fallback';
        return fb;
      }
      if (fb.reason === 'http' || fb.reason === 'invalid') {
        return fb;
      }
      return {
        ...fb,
        url: baseUrl,
        message: `${primary.message} (fallback ${fallbackUrl}: ${fb.message})`,
      };
    }
    return primary;
  }

  async function readDirectory(): Promise<DirectorySnapshot | null> {
    if (latch === 'founderos2-base') return baseClient.readDirectory();
    if (latch === 'founderos2-fallback' && fallbackClient) return fallbackClient.readDirectory();
    if (latch === null && fallbackClient) return fallbackClient.readDirectory();
    return null;
  }

  async function saveAvatar(req: AgentAvatarSaveRequest): Promise<ActionResult> {
    if (latch === 'founderos2-base') return baseClient.saveAvatar(req);
    if (latch === 'founderos2-fallback' && fallbackClient) return fallbackClient.saveAvatar(req);
    if (latch === null && fallbackClient) return fallbackClient.saveAvatar(req);
    return { ok: false, error: 'FounderOS 2.0 backend is not active.' };
  }

  return { fetch, readDirectory, saveAvatar };
}

export type WebTarget = { url: string; mode: WebMode };

type ProbeResult =
  | { reachable: true; ok: boolean; status: number; contentType: string }
  | { reachable: false };

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function isHtml(p: ProbeResult): boolean {
  return p.reachable && p.ok && (p.contentType === '' || p.contentType.toLowerCase().includes('text/html'));
}

export async function discoverWebTarget(options: {
  fetcher: Fetcher;
  baseUrl: string;
  baseUrlSource: 'env' | 'default';
  webEnvUrl?: string | null;
  devWebUrl?: string;
  v2ApiUrl?: string;
  timeoutMs?: number;
}): Promise<WebTarget> {
  const baseUrl = trimSlash(options.baseUrl);
  const webEnvUrl = options.webEnvUrl ? trimSlash(options.webEnvUrl) : null;
  const devWebUrl = trimSlash(options.devWebUrl ?? LOCAL_FOUNDEROS_2_WEB_URL);
  const v2ApiUrl = trimSlash(options.v2ApiUrl ?? LOCAL_FOUNDEROS_2_URL);
  const timeoutMs = options.timeoutMs ?? 1500;

  async function probe(url: string, accept: string): Promise<ProbeResult> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await options.fetcher(url, {
        method: 'GET',
        signal: ctl.signal,
        headers: { accept },
        credentials: 'omit',
      });
      return {
        reachable: true,
        ok: res.ok,
        status: res.status,
        contentType: res.headers?.get('content-type') ?? '',
      };
    } catch {
      return { reachable: false };
    } finally {
      clearTimeout(timer);
    }
  }

  if (webEnvUrl) {
    if (webEnvUrl === devWebUrl || webEnvUrl === v2ApiUrl) {
      return { url: webEnvUrl, mode: 'founderos2' };
    }
    const csrf = await probe(`${webEnvUrl}/api/v1/auth/csrf`, 'application/json');
    return { url: webEnvUrl, mode: csrf.reachable && csrf.ok ? 'founderos2' : 'legacy' };
  }

  if (options.baseUrlSource === 'env') {
    const csrf = await probe(`${baseUrl}/api/v1/auth/csrf`, 'application/json');
    if (csrf.reachable && csrf.ok) {
      const baseWeb = await probe(`${baseUrl}/`, 'text/html');
      if (isHtml(baseWeb)) return { url: baseUrl, mode: 'founderos2' };
      if (isLoopbackUrl(baseUrl) && devWebUrl) {
        const devWeb = await probe(`${devWebUrl}/`, 'text/html');
        if (isHtml(devWeb)) return { url: devWebUrl, mode: 'founderos2' };
      }
      return { url: baseUrl, mode: 'founderos2' };
    }
    return { url: baseUrl, mode: 'legacy' };
  }

  const legacy = await probe(`${baseUrl}/api/departments`, 'application/json');
  if (legacy.reachable) return { url: baseUrl, mode: 'legacy' };

  const [devProbe, v2WebProbe, v2ApiProbe] = await Promise.all([
    probe(`${devWebUrl}/`, 'text/html'),
    probe(`${v2ApiUrl}/`, 'text/html'),
    probe(`${v2ApiUrl}/api/v1/auth/csrf`, 'application/json'),
  ]);
  if (isHtml(devProbe)) return { url: devWebUrl, mode: 'founderos2' };
  if (isHtml(v2WebProbe)) return { url: v2ApiUrl, mode: 'founderos2' };
  if (v2ApiProbe.reachable) return { url: devWebUrl, mode: 'founderos2' };
  return { url: baseUrl, mode: 'legacy' };
}
