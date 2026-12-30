import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import { ALL_GALLERY_ITEMS } from '../../web/src/lib/avatar-gallery-data';
import { AgentSchema } from '../src/shared/org';
import {
  agentAvatars,
  createAgentAvatars,
  isSafeAvatarDataUrl,
  MAX_DESKTOP_AVATAR_BYTES,
} from '../src/renderer/space/agent-avatars';
import { DesktopAvatarPicker } from '../src/renderer/space/DesktopAvatarPicker';
import { GlassAgent } from '../src/renderer/space/GlassAgent';

vi.mock('../src/renderer/api', () => ({ founderos: {}, isMac: true }));

const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

afterEach(() => {
  agentAvatars.getState().clear();
});

test('GlassAgent renders obsidian geometric marks with no cartoon slit eyes and keeps deterministic shapes', () => {
  const ids = ['conductor', 'editor', 'proof', 'guide', 'scribe', 'librarian', 'operations', 'atlas'];
  const shapes = ids.map(id => {
    const html = renderToStaticMarkup(createElement(GlassAgent, { id, size: 52, moving: true }));
    expect(html).not.toContain('M41 46v13M62 46v13');
    return html.match(/data-agent-shape="([^"]+)"/)?.[1];
  });
  expect(shapes[0]).toBe('pebble');
  expect(new Set(shapes).size).toBeGreaterThanOrEqual(3);
  expect(renderToStaticMarkup(createElement(GlassAgent, { id: 'rep', size: 48, sales: true }))).toContain('data-agent-shape="drop"');
  expect(renderToStaticMarkup(createElement(GlassAgent, { id: 'conductor', size: 62, moving: true }))).toContain('data-conductor-gaze');
  expect(renderToStaticMarkup(createElement(GlassAgent, { id: 'editor', size: 62, moving: true }))).not.toContain('data-conductor-gaze');
});

test('AgentSchema parses optional avatar metadata while keeping existing records valid', () => {
  const bare = AgentSchema.parse({ id: 'editor', name: 'Editor' });
  expect(bare.avatar).toBeUndefined();
  const full = AgentSchema.parse({
    id: 'editor',
    name: 'Editor',
    avatar: {
      character: 'orbit',
      palette: 'cat-8',
      accessory: null,
      custom_image: SAMPLE_PNG,
    },
  });
  expect(full.avatar?.custom_image).toBe(SAMPLE_PNG);
});

test('agentAvatars validates choices, persists gallery and raster entries, and survives storage errors', () => {
  expect(isSafeAvatarDataUrl(SAMPLE_PNG)).toBe(true);
  expect(isSafeAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBe(false);
  expect(isSafeAvatarDataUrl('https://example.com/a.png')).toBe(false);
  expect(isSafeAvatarDataUrl('javascript:alert(1)')).toBe(false);
  expect(isSafeAvatarDataUrl('data:image/png;base64,' + 'A'.repeat(MAX_DESKTOP_AVATAR_BYTES))).toBe(false);

  const storage = memoryStorage();
  const store = createAgentAvatars(storage);

  expect(store.getState().set('editor', { kind: 'gallery', id: 'sg-metatron', accent: 'cat-7' })).toBe(true);
  expect(store.getState().set('scribe', { kind: 'image', src: SAMPLE_PNG })).toBe(true);
  expect(store.getState().set('bad-gal', { kind: 'gallery', id: 'not-real' })).toBe(false);
  expect(store.getState().set('bad-acc', { kind: 'gallery', id: 'sg-metatron', accent: 'red' })).toBe(false);
  expect(store.getState().set('bad-img', { kind: 'image', src: 'data:image/svg+xml;base64,AA==' })).toBe(false);

  // Inject corrupt entries into persisted storage and reload.
  const raw = JSON.parse(storage.map.get('founderos.agent.avatars')!);
  raw.evil = { kind: 'image', src: 'https://evil.test/x.png' };
  raw.unknown = { kind: 'gallery', id: 'does-not-exist' };
  storage.map.set('founderos.agent.avatars', JSON.stringify(raw));

  const reloaded = createAgentAvatars(storage);
  expect(reloaded.getState().entries).toEqual({
    editor: { kind: 'gallery', id: 'sg-metatron', accent: 'cat-7' },
    scribe: { kind: 'image', src: SAMPLE_PNG },
  });

  reloaded.getState().reset('editor');
  expect(reloaded.getState().entries.editor).toBeUndefined();
  expect(reloaded.getState().entries.scribe).toEqual({ kind: 'image', src: SAMPLE_PNG });

  const brokenStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota exceeded'); },
  };
  const fallback = createAgentAvatars(brokenStorage);
  expect(fallback.getState().set('editor', { kind: 'image', src: SAMPLE_PNG })).toBe(true);
  expect(fallback.getState().unsaved).toBe(true);
  expect(fallback.getState().entries.editor).toEqual({ kind: 'image', src: SAMPLE_PNG });
});

test('GlassAgent renders SVG image for customImage, local overrides, and luxury art while keeping conductor gaze', () => {
  const fromProp = renderToStaticMarkup(createElement(GlassAgent, {
    id: 'editor',
    size: 48,
    customImage: SAMPLE_PNG,
  }));
  expect(fromProp).toContain('<svg data-glass-agent="editor"');
  expect(fromProp).toContain(`<image href="${SAMPLE_PNG}"`);

  // Unsafe customImage prop falls back to default sigil.
  const unsafe = renderToStaticMarkup(createElement(GlassAgent, {
    id: 'editor',
    size: 48,
    customImage: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  }));
  expect(unsafe).not.toContain('<image');

  // Vector gallery override renders inside SVG clip path.
  agentAvatars.getState().set('editor', { kind: 'gallery', id: 'sg-yantra', accent: 'cat-7' });
  const vectorOverride = renderToStaticMarkup(createElement(GlassAgent, { id: 'editor', size: 48 }));
  expect(vectorOverride).toContain('transform="translate(6 6) scale(1.375)"');
  expect(vectorOverride).toContain('#eab308');

  // Luxury gallery override renders SVG image and Conductor keeps gaze reticle.
  const luxury = ALL_GALLERY_ITEMS.find(item => item.isLuxury)!;
  agentAvatars.getState().set('conductor', { kind: 'gallery', id: luxury.id });
  const conductorLuxury = renderToStaticMarkup(createElement(GlassAgent, { id: 'conductor', size: 62, moving: true }));
  expect(conductorLuxury).toContain('<image href="data:image/webp;base64,');
  expect(conductorLuxury).toContain('data-conductor-gaze');
});

test('DesktopAvatarPicker renders all 46 gallery options, 6 accents, upload input, and reset button', () => {
  const html = renderToStaticMarkup(createElement(DesktopAvatarPicker, {
    agentId: 'editor',
    agentName: 'Editor',
  }));
  const options = [...html.matchAll(/data-desktop-gallery-id="([^"]+)"/g)].map(m => m[1]);
  expect(options).toHaveLength(46);
  expect(new Set(options).size).toBe(46);
  expect(html).toContain('All (46)');
  for (const label of ['Sacred', 'Swiss', 'Cyber', 'Cosmic', 'Glass', 'Luxury Art']) {
    expect(html).toContain(label);
  }
  expect(html.match(/aria-label="Icon accent color"[^]*?<\/div>/)?.[0].match(/<button/g)).toHaveLength(6);
  expect(html).toContain('type="file"');
  expect(html).toContain('Upload art');
  expect(html).toContain('Reset');
});

test('GlassAgent renders all 12 catalog sigils, palettes, ornaments, and live syncServer mirror', () => {
  const keys = ['pip', 'juno', 'bolt', 'fern', 'moss', 'nova', 'kit', 'drift', 'orbit', 'quill', 'ember', 'tock'];
  const palettes: Array<[string, string]> = [
    ['cat-7', '#eab308'],
    ['cat-8', '#22d3ee'],
    ['cat-9', '#fb7185'],
    ['cat-10', '#4ade80'],
    ['cat-11', '#fb923c'],
  ];
  const accessories = ['headset', 'glasses', 'cap', 'scarf', 'badge'];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    const [paletteKey, hex] = palettes[i % palettes.length]!;
    const accessory = accessories[i % accessories.length]!;
    const html = renderToStaticMarkup(createElement(GlassAgent, {
      id: `agent-${key}`,
      size: 48,
      avatar: { character: key, palette: paletteKey, accessory, custom_image: null },
    }));
    expect(html, key).toContain(`data-catalog-sigil="${key}"`);
    expect(html, key).toContain(hex);
    expect(html, key).toContain(`data-accessory="${accessory}"`);
  }

  // Small size hides ornament.
  const tiny = renderToStaticMarkup(createElement(GlassAgent, {
    id: 'agent-small',
    size: 24,
    avatar: { character: 'nova', palette: 'cat-9', accessory: 'cap', custom_image: null },
  }));
  expect(tiny).toContain('data-catalog-sigil="nova"');
  expect(tiny).not.toContain('data-accessory=');

  // syncServer updates Conductor and workers globally without touching persisted localStorage entries.
  const storage = memoryStorage();
  const isolated = createAgentAvatars(storage);
  isolated.getState().syncServer([
    { id: 'conductor', avatar: { character: 'ember', palette: 'cat-7', accessory: 'cap', custom_image: null } },
  ]);
  expect(isolated.getState().server.conductor?.character).toBe('ember');
  expect(isolated.getState().entries).toEqual({});
  expect(storage.map.get('founderos.agent.avatars')).toBeUndefined();
  isolated.getState().clear();
  expect(isolated.getState().server).toEqual({});

  agentAvatars.getState().syncServer([
    { id: 'conductor', avatar: { character: 'ember', palette: 'cat-7', accessory: 'cap', custom_image: null } },
  ]);
  const conductorHtml = renderToStaticMarkup(createElement(GlassAgent, { id: 'conductor', size: 62, moving: true }));
  expect(conductorHtml).toContain('data-catalog-sigil="ember"');
  expect(conductorHtml).toContain('#eab308');
  expect(conductorHtml).toContain('data-accessory="cap"');
  expect(conductorHtml).toContain('data-conductor-gaze');
});
