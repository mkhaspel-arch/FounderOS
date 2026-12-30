import { createStore } from 'zustand/vanilla';
import {
  ALL_GALLERY_ITEMS,
  findGalleryItem,
  type GalleryItem,
  type ResolvedPalette,
} from '../../../../web/src/lib/avatar-gallery-data';
import type { AgentAvatar } from '../../shared/org';
import { browserStorage, type PrefsStorage } from '../terminal/panel/panel-prefs';

export const DESKTOP_AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml';
export const MAX_DESKTOP_AVATAR_BYTES = 131_072;
export const MAX_DESKTOP_AVATAR_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_AVATAR_ENTRIES = 256;
const STORAGE_KEY = 'founderos.agent.avatars';
const DATA_URL_RE = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const ALLOWED_EXT_RE = /\.(png|jpe?g|webp|svg)$/i;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);

export type DesktopAvatarAccent = { key: string; name: string; hex: string };

export const DESKTOP_AVATAR_ACCENTS: DesktopAvatarAccent[] = [
  { key: 'cat-7', name: 'Amber Gold', hex: '#eab308' },
  { key: 'cat-8', name: 'Teal Cyan', hex: '#22d3ee' },
  { key: 'cat-9', name: 'Rose Crimson', hex: '#fb7185' },
  { key: 'cat-10', name: 'Olive Jade', hex: '#4ade80' },
  { key: 'cat-11', name: 'Clay Copper', hex: '#fb923c' },
  { key: 'accent', name: 'Ice Silver', hex: '#9fc6ff' },
];

const DEFAULT_ACCENT_HEX = '#22d3ee';
const VALID_GALLERY_IDS = new Set(ALL_GALLERY_ITEMS.map((item) => item.id));
const ACCENT_HEX_BY_KEY = new Map(DESKTOP_AVATAR_ACCENTS.map((item) => [item.key, item.hex]));

export function isSafeAvatarDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_DESKTOP_AVATAR_BYTES && DATA_URL_RE.test(value);
}

function mixHex(hexA: string, hexB: string, weightA: number): string {
  const a = hexA.replace('#', '');
  const b = hexB.replace('#', '');
  if (a.length !== 6 || b.length !== 6) return hexA;
  const w = Math.max(0, Math.min(1, weightA));
  const mix = (offset: number) => {
    const va = parseInt(a.slice(offset, offset + 2), 16);
    const vb = parseInt(b.slice(offset, offset + 2), 16);
    return Math.round(va * w + vb * (1 - w)).toString(16).padStart(2, '0');
  };
  return `#${mix(0)}${mix(2)}${mix(4)}`;
}

export function resolveDesktopPalette(accentKeyOrHex?: string): ResolvedPalette {
  const accent =
    (accentKeyOrHex && ACCENT_HEX_BY_KEY.get(accentKeyOrHex)) ||
    (accentKeyOrHex && HEX_COLOR_RE.test(accentKeyOrHex) ? accentKeyOrHex : DEFAULT_ACCENT_HEX);
  return {
    core: '#090b12',
    core2: '#131722',
    core3: '#1e2433',
    hi: '#eef3fb',
    muted: '#94a3b8',
    rim: '#334155',
    accent,
    accentSoft: mixHex(accent, '#090b12', 0.2),
    accentMid: mixHex(accent, '#eef3fb', 0.65),
    accentDeep: mixHex(accent, '#090b12', 0.4),
    midShade: '#64748b',
  };
}

export type DesktopAgentAvatar =
  | { kind: 'gallery'; id: string; accent?: string }
  | { kind: 'image'; src: string };

function isValidAccent(value: unknown): value is string {
  return typeof value === 'string' && (ACCENT_HEX_BY_KEY.has(value) || HEX_COLOR_RE.test(value));
}

function validateChoice(value: unknown): DesktopAgentAvatar | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.kind === 'image') {
    return isSafeAvatarDataUrl(candidate.src) ? { kind: 'image', src: candidate.src } : null;
  }
  if (candidate.kind === 'gallery') {
    if (typeof candidate.id !== 'string' || !VALID_GALLERY_IDS.has(candidate.id) || !findGalleryItem(candidate.id)) {
      return null;
    }
    if (candidate.accent === undefined) return { kind: 'gallery', id: candidate.id };
    return isValidAccent(candidate.accent)
      ? { kind: 'gallery', id: candidate.id, accent: candidate.accent }
      : { kind: 'gallery', id: candidate.id };
  }
  return null;
}

function sameServerAvatar(a: AgentAvatar | undefined, b: AgentAvatar | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.character === b.character &&
    a.palette === b.palette &&
    (a.accessory ?? null) === (b.accessory ?? null) &&
    (a.custom_image ?? null) === (b.custom_image ?? null)
  );
}

function readEntries(storage: PrefsStorage | null): Record<string, DesktopAgentAvatar> {
  if (!storage) return {};
  let raw: string | null = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return {};
  }
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const entries: Record<string, DesktopAgentAvatar> = {};
  let count = 0;
  for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (count >= MAX_AVATAR_ENTRIES) break;
    if (!id.trim()) continue;
    const valid = validateChoice(value);
    if (!valid) continue;
    entries[id] = valid;
    count++;
  }
  return entries;
}

function writeEntries(storage: PrefsStorage | null, entries: Record<string, DesktopAgentAvatar>): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

export type AgentAvatarsState = {
  entries: Record<string, DesktopAgentAvatar>;
  server: Record<string, AgentAvatar>;
  unsaved: boolean;
  set(agentId: string, choice: DesktopAgentAvatar): boolean;
  reset(agentId: string): void;
  clear(): void;
  syncServer(agents: ReadonlyArray<{ id: string; avatar?: AgentAvatar | null }>): void;
  setServer(agentId: string, avatar: AgentAvatar | null): void;
};

export function createAgentAvatars(storage: PrefsStorage | null) {
  const initial = readEntries(storage);
  return createStore<AgentAvatarsState>((set, get) => ({
    entries: initial,
    server: {},
    unsaved: false,
    set(agentId, choice) {
      const id = agentId.trim();
      if (!id) return false;
      if (choice.kind === 'gallery' && choice.accent !== undefined && !isValidAccent(choice.accent)) {
        return false;
      }
      const validated = validateChoice(choice);
      if (!validated) return false;
      const prev = get().entries;
      const next: Record<string, DesktopAgentAvatar> = { ...prev, [id]: validated };
      const keys = Object.keys(next);
      if (keys.length > MAX_AVATAR_ENTRIES) {
        const overflow = keys.length - MAX_AVATAR_ENTRIES;
        for (let i = 0; i < overflow; i++) {
          const oldKey = keys[i];
          if (oldKey) delete next[oldKey];
        }
      }
      const saved = writeEntries(storage, next);
      set({ entries: next, unsaved: !saved });
      return true;
    },
    reset(agentId) {
      const prev = get().entries;
      if (!(agentId in prev)) return;
      const next: Record<string, DesktopAgentAvatar> = { ...prev };
      delete next[agentId];
      const saved = writeEntries(storage, next);
      set({ entries: next, unsaved: !saved });
    },
    clear() {
      const saved = writeEntries(storage, {});
      set({ entries: {}, server: {}, unsaved: !saved });
    },
    syncServer(agents) {
      const prev = get().server;
      const next: Record<string, AgentAvatar> = {};
      let changed = false;
      for (const agent of agents) {
        const id = agent.id.trim();
        if (!id || !agent.avatar) continue;
        next[id] = agent.avatar;
        if (!sameServerAvatar(prev[id], agent.avatar)) changed = true;
      }
      if (!changed && Object.keys(prev).length !== Object.keys(next).length) changed = true;
      if (changed) set({ server: next });
    },
    setServer(agentId, avatar) {
      const id = agentId.trim();
      if (!id) return;
      const prev = get().server;
      if (!avatar) {
        if (!(id in prev)) return;
        const next = { ...prev };
        delete next[id];
        set({ server: next });
        return;
      }
      if (sameServerAvatar(prev[id], avatar)) return;
      set({ server: { ...prev, [id]: avatar } });
    },
  }));
}

export const agentAvatars = createAgentAvatars(browserStorage());

function isAllowedFile(file: File): boolean {
  if (file.type && ALLOWED_MIME.has(file.type)) return true;
  if (!file.type && ALLOWED_EXT_RE.test(file.name)) return true;
  return false;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read that image file.'));
    };
    reader.onerror = () => reject(new Error('Could not read that image file.'));
    reader.readAsDataURL(file);
  });
}

async function decodeDataUrlToCanvas(dataUrl: string): Promise<HTMLCanvasElement> {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This device could not prepare the selected image.');

  const img = new Image();
  img.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not decode that image file.'));
  });
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const side = Math.min(w, h);
  if (side <= 0) throw new Error('That image has no usable dimensions.');
  const sx = (w - side) / 2;
  const sy = (h - side) / 2;
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return canvas;
}

async function decodeToCanvas(file: File): Promise<HTMLCanvasElement> {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This device could not prepare the selected image.');

  if (typeof createImageBitmap === 'function' && file.type !== 'image/svg+xml') {
    const bitmap = await createImageBitmap(file);
    try {
      const side = Math.min(bitmap.width, bitmap.height);
      if (side <= 0) throw new Error('That image has no usable dimensions.');
      const sx = (bitmap.width - side) / 2;
      const sy = (bitmap.height - side) / 2;
      ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
      return canvas;
    } finally {
      bitmap.close();
    }
  }

  const dataUrl = await readAsDataUrl(file);
  return decodeDataUrlToCanvas(dataUrl);
}

function encodeCanvas(canvas: HTMLCanvasElement): string {
  const attempts: Array<[string, number | undefined]> = [
    ['image/webp', 0.9],
    ['image/webp', 0.78],
    ['image/webp', 0.62],
    ['image/png', undefined],
    ['image/jpeg', 0.88],
    ['image/jpeg', 0.72],
  ];
  for (const [mime, quality] of attempts) {
    const url = quality === undefined ? canvas.toDataURL(mime) : canvas.toDataURL(mime, quality);
    if (isSafeAvatarDataUrl(url)) return url;
  }
  throw new Error('That image could not be compressed under the 128 KB limit.');
}

export async function prepareDesktopAvatarImage(file: File): Promise<string> {
  if (!file || file.size <= 0) {
    throw new Error('Choose a non-empty image file.');
  }
  if (file.size > MAX_DESKTOP_AVATAR_UPLOAD_BYTES) {
    throw new Error('Choose an image smaller than 8 MB.');
  }
  if (!isAllowedFile(file)) {
    throw new Error('Choose a PNG, JPEG, WebP, or SVG image.');
  }
  const canvas = await decodeToCanvas(file);
  return encodeCanvas(canvas);
}

export async function rasterizeDesktopGalleryMark(item: GalleryItem, accentKey?: string): Promise<string> {
  if (item.isLuxury) {
    if (!isSafeAvatarDataUrl(item.dataUrl)) {
      throw new Error('That gallery artwork is unavailable.');
    }
    return item.dataUrl;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="256" height="256">${item.svg('r', resolveDesktopPalette(accentKey))}</svg>`;
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const canvas = await decodeDataUrlToCanvas(dataUrl);
  return encodeCanvas(canvas);
}
