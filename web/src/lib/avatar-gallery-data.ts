import luxuryArtRaw from './avatar-gallery-art.json';

/**
 * Pure, React-free definitions for the 46-option FounderOS avatar gallery
 * (5 zero-face vector packs + 1 bespoke WebP luxury art pack). Shared by both
 * web/ and workspace/ with zero raw colour literals.
 */
export type GalleryPackId = 'sacred' | 'swiss' | 'cyber' | 'cosmic' | 'glass' | 'luxury';

export type GalleryAccent = { key: string; name: string; token: string };

export const GALLERY_ACCENTS: GalleryAccent[] = [
  { key: 'cat-7', name: 'Amber Gold', token: '--g-cat-7' },
  { key: 'cat-8', name: 'Teal Cyan', token: '--g-cat-8' },
  { key: 'cat-9', name: 'Rose Crimson', token: '--g-cat-9' },
  { key: 'cat-10', name: 'Olive Jade', token: '--g-cat-10' },
  { key: 'cat-11', name: 'Clay Copper', token: '--g-cat-11' },
  { key: 'accent', name: 'Ice Silver', token: '--g-accent' },
];

export type ResolvedPalette = {
  core: string;
  core2: string;
  core3: string;
  hi: string;
  muted: string;
  rim: string;
  accent: string;
  accentSoft: string;
  accentMid: string;
  accentDeep: string;
  midShade: string;
};

export type VectorGalleryItem = {
  id: string;
  pack: Exclude<GalleryPackId, 'luxury'>;
  name: string;
  desc: string;
  isLuxury: false;
  svg: (uid: string, p: ResolvedPalette) => string;
};

export type LuxuryGalleryItem = {
  id: string;
  pack: 'luxury';
  name: string;
  desc: string;
  isLuxury: true;
  dataUrl: string;
};

export type GalleryItem = VectorGalleryItem | LuxuryGalleryItem;

export type GalleryPack = {
  id: GalleryPackId;
  name: string;
  shortName: string;
  tagline: string;
  items: GalleryItem[];
};

export const CSS_PALETTE: ResolvedPalette = {
  core: 'var(--g-ink-inverse)',
  core2: 'var(--gl-layer)',
  core3: 'var(--g-track)',
  hi: 'var(--g-ink)',
  muted: 'var(--g-muted)',
  rim: 'var(--g-ring)',
  accent: 'var(--av-gal-accent)',
  accentSoft: 'color-mix(in srgb, var(--av-gal-accent) 22%, var(--g-ink-inverse))',
  accentMid: 'color-mix(in srgb, var(--av-gal-accent) 62%, var(--g-ink))',
  accentDeep: 'color-mix(in srgb, var(--av-gal-accent) 42%, var(--g-ink-inverse))',
  midShade: 'var(--g-dim)',
};

function dial(p: ResolvedPalette): string {
  return `<circle cx="32" cy="32" r="30.5" fill="${p.core}" stroke="${p.rim}" stroke-width="0.9"/><circle cx="32" cy="32" r="27.5" fill="none" stroke="${p.accent}" stroke-opacity="0.18" stroke-width="0.6"/>`;
}

function metatronLines(p: ResolvedPalette): string {
  const pts: [number, number][] = [[32, 32]];
  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3 - Math.PI / 2;
    pts.push([+(32 + 12 * Math.cos(ang)).toFixed(2), +(32 + 12 * Math.sin(ang)).toFixed(2)]);
    pts.push([+(32 + 21 * Math.cos(ang)).toFixed(2), +(32 + 21 * Math.sin(ang)).toFixed(2)]);
  }
  let lines = '';
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const [x1, y1] = pts[i]!;
      const [x2, y2] = pts[j]!;
      if ((i === 0 && j % 2 === 1) || (i > 0 && i % 2 === 0 && j > 0 && j % 2 === 0)) {
        lines += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${p.accent}" stroke-width="0.55" stroke-opacity="0.55"/>`;
      }
    }
  }
  const outer = pts.filter((_, i) => i === 0 || i % 2 === 0);
  const nodes = outer.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.4" fill="${p.accent}"/>`).join('');
  const rings = pts
    .filter((_, i) => i > 0 && i % 2 === 0)
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5.5" fill="none" stroke="${p.accent}" stroke-width="0.5" stroke-opacity="0.35"/>`)
    .join('');
  return rings + lines + nodes;
}

function flowerOfLife(p: ResolvedPalette): string {
  let c = `<circle cx="32" cy="32" r="9.5" fill="none" stroke="${p.accent}" stroke-width="0.9"/>`;
  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3 - Math.PI / 2;
    const x = +(32 + 9.5 * Math.cos(ang)).toFixed(2);
    const y = +(32 + 9.5 * Math.sin(ang)).toFixed(2);
    c += `<circle cx="${x}" cy="${y}" r="9.5" fill="none" stroke="${p.accent}" stroke-width="0.85" stroke-opacity="0.78"/>`;
  }
  return c + `<circle cx="32" cy="32" r="19" fill="none" stroke="${p.accentMid}" stroke-width="1"/>`;
}

const SACRED_ITEMS: VectorGalleryItem[] = [
  {
    id: 'sg-metatron',
    pack: 'sacred',
    name: "Metatron's Cube",
    desc: '13-node matrix and outer harmonic chords',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}${metatronLines(p)}<polygon points="32,11 50.2,42.5 13.8,42.5" fill="none" stroke="${p.hi}" stroke-width="0.7" stroke-opacity="0.5"/><polygon points="32,53 13.8,21.5 50.2,21.5" fill="none" stroke="${p.accent}" stroke-width="0.7" stroke-opacity="0.7"/>`,
  },
  {
    id: 'sg-yantra',
    pack: 'sacred',
    name: 'Sri Yantra',
    desc: 'Nested interlocking ascending and descending triangles',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<circle cx="32" cy="32" r="22" fill="none" stroke="${p.accent}" stroke-width="0.7" stroke-opacity="0.55"/><polygon points="32,11 50,43 14,43" fill="none" stroke="${p.accent}" stroke-width="1.05"/><polygon points="32,53 14,21 50,21" fill="none" stroke="${p.hi}" stroke-width="0.8" stroke-opacity="0.65"/><polygon points="32,17 45,40 19,40" fill="none" stroke="${p.accent}" stroke-width="0.9"/><polygon points="32,47 19,24 45,24" fill="none" stroke="${p.accent}" stroke-width="0.9" stroke-opacity="0.85"/><polygon points="32,23 40,37 24,37" fill="${p.accentSoft}" stroke="${p.accentMid}" stroke-width="0.9"/><circle cx="32" cy="32" r="1.8" fill="${p.hi}"/>`,
  },
  {
    id: 'sg-flower',
    pack: 'sacred',
    name: 'Flower of Life',
    desc: 'Seven interlocking harmonic resonance circles',
    isLuxury: false,
    svg: (_uid, p) => `${dial(p)}${flowerOfLife(p)}<circle cx="32" cy="32" r="2" fill="${p.hi}"/>`,
  },
  {
    id: 'sg-merkaba',
    pack: 'sacred',
    name: 'Wireframe Merkaba',
    desc: 'Projected 3D star tetrahedron in precision lines',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="32,9 51.9,43.5 12.1,43.5" fill="${p.accentSoft}" stroke="${p.accent}" stroke-width="1.15"/><polygon points="32,55 12.1,20.5 51.9,20.5" fill="none" stroke="${p.hi}" stroke-width="0.95" stroke-opacity="0.78"/><line x1="32" y1="9" x2="32" y2="55" stroke="${p.accent}" stroke-width="0.6" stroke-dasharray="2 2" stroke-opacity="0.65"/><line x1="12.1" y1="20.5" x2="51.9" y2="43.5" stroke="${p.accent}" stroke-width="0.6" stroke-opacity="0.5"/><line x1="51.9" y1="20.5" x2="12.1" y2="43.5" stroke="${p.accent}" stroke-width="0.6" stroke-opacity="0.5"/><polygon points="32,22 40.6,27 40.6,37 32,42 23.4,37 23.4,27" fill="${p.core}" stroke="${p.accentMid}" stroke-width="1"/><polygon points="32,28 35.5,32 32,36 28.5,32" fill="${p.accent}"/>`,
  },
  {
    id: 'sg-spiral',
    pack: 'sacred',
    name: 'Golden Spiral',
    desc: 'Fibonacci logarithmic arc and ratio partition',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<rect x="13" y="20" width="38" height="24" fill="none" stroke="${p.rim}" stroke-width="0.8"/><line x1="37" y1="20" x2="37" y2="44" stroke="${p.rim}" stroke-width="0.7"/><line x1="37" y1="35" x2="51" y2="35" stroke="${p.rim}" stroke-width="0.7"/><line x1="42" y1="35" x2="42" y2="44" stroke="${p.rim}" stroke-width="0.7"/><path d="M13,44 A24,24 0 0 1 37,20 A15,15 0 0 1 51,35 A9,9 0 0 1 42,44 A5,5 0 0 1 37,39 A3,3 0 0 1 40,36" fill="none" stroke="${p.accent}" stroke-width="1.65" stroke-linecap="round"/><circle cx="40" cy="36" r="1.8" fill="${p.hi}"/><circle cx="13" cy="44" r="1.2" fill="${p.accent}"/>`,
  },
  {
    id: 'sg-torus',
    pack: 'sacred',
    name: 'Harmonic Torus',
    desc: 'Twelve rotated ellipses forming a phase field',
    isLuxury: false,
    svg: (_uid, p) => {
      let els = '';
      for (let i = 0; i < 12; i++) {
        els += `<ellipse cx="32" cy="22" rx="10" ry="15" transform="rotate(${i * 30} 32 32)" fill="none" stroke="${p.accent}" stroke-width="0.58" stroke-opacity="${i % 3 === 0 ? 0.9 : 0.45}"/>`;
      }
      return `${dial(p)}${els}<circle cx="32" cy="32" r="4" fill="${p.core}" stroke="${p.hi}" stroke-width="1"/>`;
    },
  },
  {
    id: 'sg-armillary',
    pack: 'sacred',
    name: 'Armillary Sphere',
    desc: 'Three orthogonal ecliptic rings and zenith axis',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<line x1="16" y1="48" x2="48" y2="16" stroke="${p.accent}" stroke-width="0.9" stroke-opacity="0.7"/><circle cx="32" cy="32" r="20" fill="none" stroke="${p.accent}" stroke-width="1.05"/><ellipse cx="32" cy="32" rx="20" ry="8" transform="rotate(-24 32 32)" fill="none" stroke="${p.hi}" stroke-width="0.95" stroke-opacity="0.8"/><ellipse cx="32" cy="32" rx="9" ry="20" transform="rotate(18 32 32)" fill="none" stroke="${p.accent}" stroke-width="0.85" stroke-opacity="0.75"/><circle cx="32" cy="32" r="3.2" fill="${p.accent}"/><circle cx="48" cy="16" r="1.6" fill="${p.hi}"/>`,
  },
  {
    id: 'sg-hexchain',
    pack: 'sacred',
    name: 'Ouroboros Hex',
    desc: 'Interlaced hexagonal Mobius conduit',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="32,11 50,21.5 50,42.5 32,53 14,42.5 14,21.5" fill="none" stroke="${p.accent}" stroke-width="1.5"/><polygon points="32,17.5 44.5,24.8 44.5,39.2 32,46.5 19.5,39.2 19.5,24.8" fill="none" stroke="${p.hi}" stroke-width="0.85" stroke-opacity="0.65"/><path d="M32,11 L32,17.5 M50,21.5 L44.5,24.8 M50,42.5 L44.5,39.2 M32,53 L32,46.5 M14,42.5 L19.5,39.2 M14,21.5 L19.5,24.8" stroke="${p.accent}" stroke-width="1.1"/><polygon points="32,24 39,28 39,36 32,40 25,36 25,28" fill="${p.accentSoft}" stroke="${p.accentMid}" stroke-width="1"/><circle cx="32" cy="32" r="2.2" fill="${p.hi}"/>`,
  },
];

const SWISS_ITEMS: VectorGalleryItem[] = [
  {
    id: 'sw-split',
    pack: 'swiss',
    name: 'Split Monolith',
    desc: 'Sliced architectural block with precision gap',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="18,16 34,16 26,48 14,48" fill="${p.hi}"/><polygon points="39,16 50,16 46,48 31,48" fill="${p.accent}"/><line x1="12" y1="32" x2="52" y2="32" stroke="${p.core}" stroke-width="2.2"/>`,
  },
  {
    id: 'sw-aperture',
    pack: 'swiss',
    name: 'Aperture Iris',
    desc: 'Six-blade mechanical camera shutter',
    isLuxury: false,
    svg: (_uid, p) => {
      let blades = '';
      for (let i = 0; i < 6; i++) {
        blades += `<path d="M32,12 L46,20 L38,31 L27,26 Z" transform="rotate(${i * 60} 32 32)" fill="${i % 2 === 0 ? p.hi : p.accent}" fill-opacity="0.9" stroke="${p.core}" stroke-width="1.8"/>`;
      }
      return `${dial(p)}${blades}<polygon points="32,26 37.2,29 37.2,35 32,38 26.8,35 26.8,29" fill="${p.core}" stroke="${p.accent}" stroke-width="1.2"/>`;
    },
  },
  {
    id: 'sw-cube',
    pack: 'swiss',
    name: 'Isometric Block',
    desc: 'High-contrast brutalist triad cube',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="32,13 50,23.5 32,34 14,23.5" fill="${p.hi}"/><polygon points="14,23.5 32,34 32,52 14,41.5" fill="${p.accent}"/><polygon points="50,23.5 32,34 32,52 50,41.5" fill="${p.core3}" stroke="${p.rim}" stroke-width="0.8"/><polygon points="32,20 40,24.5 32,29 24,24.5" fill="${p.core}"/>`,
  },
  {
    id: 'sw-cantilever',
    pack: 'swiss',
    name: 'Cantilever',
    desc: 'Balanced structural L-beam and counterweight',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<rect x="16" y="16" width="10" height="32" fill="${p.hi}"/><rect x="16" y="16" width="32" height="10" fill="${p.hi}"/><rect x="30" y="30" width="18" height="18" fill="${p.accent}"/><rect x="35" y="35" width="8" height="8" fill="${p.core}"/>`,
  },
  {
    id: 'sw-albers',
    pack: 'swiss',
    name: 'Albers Vortex',
    desc: 'Rotated concentric square tunnel',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<rect x="14" y="14" width="36" height="36" fill="none" stroke="${p.hi}" stroke-width="2" stroke-opacity="0.85"/><rect x="19" y="19" width="26" height="26" transform="rotate(14 32 32)" fill="none" stroke="${p.accent}" stroke-width="1.8"/><rect x="23" y="23" width="18" height="18" transform="rotate(28 32 32)" fill="none" stroke="${p.hi}" stroke-width="1.6" stroke-opacity="0.7"/><rect x="27" y="27" width="10" height="10" transform="rotate(42 32 32)" fill="${p.accent}"/>`,
  },
  {
    id: 'sw-parallax',
    pack: 'swiss',
    name: 'Sheared Bars',
    desc: 'Precision kinetic speed stripes',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="15,44 26,18 33,18 22,44" fill="${p.hi}"/><polygon points="26,44 37,18 44,18 33,44" fill="${p.accent}"/><polygon points="37,44 46,23 52,23 43,44" fill="${p.hi}" fill-opacity="0.45"/><circle cx="48" cy="18" r="2.6" fill="${p.accent}"/>`,
  },
  {
    id: 'sw-triad',
    pack: 'swiss',
    name: 'Stacked Triad',
    desc: 'Three modular Swiss slab units',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<rect x="16" y="17" width="22" height="7" fill="${p.hi}"/><rect x="41" y="17" width="7" height="7" fill="${p.accent}"/><rect x="16" y="28.5" width="32" height="7" fill="${p.accent}"/><rect x="16" y="40" width="12" height="7" fill="${p.hi}" fill-opacity="0.45"/><rect x="31" y="40" width="17" height="7" fill="${p.hi}"/>`,
  },
  {
    id: 'sw-vernier',
    pack: 'swiss',
    name: 'Vernier Dial',
    desc: 'Precision audio instrument rotary scale',
    isLuxury: false,
    svg: (_uid, p) => {
      let ticks = '';
      for (let i = 0; i < 16; i++) {
        const len = i % 4 === 0 ? 6 : 3;
        ticks += `<line x1="32" y1="10" x2="32" y2="${10 + len}" transform="rotate(${i * 22.5} 32 32)" stroke="${i === 1 ? p.accent : p.hi}" stroke-width="${i % 4 === 0 ? 1.6 : 0.9}" stroke-opacity="${i % 4 === 0 ? 0.95 : 0.45}"/>`;
      }
      return `${dial(p)}${ticks}<circle cx="32" cy="32" r="11" fill="${p.core2}" stroke="${p.rim}" stroke-width="1"/><line x1="32" y1="32" x2="38.5" y2="23.5" stroke="${p.accent}" stroke-width="2.4" stroke-linecap="square"/><circle cx="32" cy="32" r="2.2" fill="${p.hi}"/>`;
    },
  },
];

const CYBER_ITEMS: VectorGalleryItem[] = [
  {
    id: 'cy-ronin',
    pack: 'cyber',
    name: 'Ronin',
    desc: 'Angular helm with single continuous optic slit',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="32,11 49,21 47,42 32,53 17,42 15,21" fill="${p.core2}" stroke="${p.rim}" stroke-width="1.2"/><polygon points="32,11 49,21 32,26 15,21" fill="${p.core3}"/><polygon points="18,28 46,28 44,33 20,33" fill="${p.core}"/><rect x="19" y="29.6" width="26" height="1.9" fill="${p.accent}"/><line x1="14" y1="30.5" x2="50" y2="30.5" stroke="${p.accent}" stroke-opacity="0.38" stroke-width="4"/><polygon points="24,42 40,42 32,48" fill="${p.core}" stroke="${p.rim}" stroke-width="0.7"/>`,
  },
  {
    id: 'cy-valkyrie',
    pack: 'cyber',
    name: 'Valkyrie',
    desc: 'Swept V-chevron tactical flight visor',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="32,10 50,18 48,40 32,53 16,40 14,18" fill="${p.core2}" stroke="${p.rim}" stroke-width="1.1"/><polygon points="17,24 32,33 47,24 45,30 32,38 19,30" fill="${p.core}"/><polyline points="18,26.5 32,35.2 46,26.5" fill="none" stroke="${p.accent}" stroke-width="2.2" stroke-linejoin="miter"/><line x1="32" y1="10" x2="32" y2="29" stroke="${p.rim}" stroke-width="1"/><polygon points="29,43 35,43 32,49" fill="${p.accent}" fill-opacity="0.75"/>`,
  },
  {
    id: 'cy-sentinel',
    pack: 'cyber',
    name: 'Sentinel',
    desc: 'Vertical scanner faceplate and armored cheeks',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="21,12 43,12 48,22 45,45 32,53 19,45 16,22" fill="${p.core2}" stroke="${p.rim}" stroke-width="1.1"/><rect x="29" y="16" width="6" height="30" fill="${p.core}" stroke="${p.rim}" stroke-width="0.8"/><rect x="30.8" y="19" width="2.4" height="24" fill="${p.accent}"/><line x1="20" y1="30" x2="27" y2="30" stroke="${p.accent}" stroke-width="1.4"/><line x1="37" y1="30" x2="44" y2="30" stroke="${p.accent}" stroke-width="1.4"/>`,
  },
  {
    id: 'cy-spectre',
    pack: 'cyber',
    name: 'Spectre',
    desc: 'Stealth recon triad optic array',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<path d="M18,22 Q32,10 46,22 L48,40 L32,52 L16,40 Z" fill="${p.core2}" stroke="${p.rim}" stroke-width="1.1"/><path d="M20,25 L44,25 L42,40 L32,47 L22,40 Z" fill="${p.core}"/><circle cx="32" cy="28" r="2.7" fill="${p.accent}"/><circle cx="25.5" cy="35.5" r="2.3" fill="${p.accent}"/><circle cx="38.5" cy="35.5" r="2.3" fill="${p.accent}"/><path d="M32,28 L25.5,35.5 L38.5,35.5 Z" fill="none" stroke="${p.accent}" stroke-width="0.7" stroke-opacity="0.5"/>`,
  },
  {
    id: 'cy-aegis',
    pack: 'cyber',
    name: 'Aegis',
    desc: 'Beveled hexagonal armored command plate',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="32,11 50,21.5 50,42.5 32,53 14,42.5 14,21.5" fill="${p.core2}" stroke="${p.accent}" stroke-width="1.15" stroke-opacity="0.75"/><polygon points="32,17 44.5,24.2 44.5,39.8 32,47 19.5,39.8 19.5,24.2" fill="${p.core}"/><line x1="20" y1="30" x2="29" y2="30" stroke="${p.accent}" stroke-width="2.4"/><line x1="35" y1="30" x2="44" y2="30" stroke="${p.accent}" stroke-width="2.4"/><line x1="26" y1="38" x2="38" y2="38" stroke="${p.hi}" stroke-width="1.1" stroke-opacity="0.55"/>`,
  },
  {
    id: 'cy-viper',
    pack: 'cyber',
    name: 'Viper',
    desc: 'Sharp split-diamond twin optic slits',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="32,9 51,32 32,55 13,32" fill="${p.core2}" stroke="${p.rim}" stroke-width="1.1"/><polygon points="32,14 46,32 32,50 18,32" fill="${p.core}"/><polygon points="21,29 29.5,31.5 29.5,33.5 20.5,31" fill="${p.accent}"/><polygon points="43,29 34.5,31.5 34.5,33.5 43.5,31" fill="${p.accent}"/><polygon points="32,19 34,24 32,27 30,24" fill="${p.hi}" fill-opacity="0.75"/><line x1="32" y1="38" x2="32" y2="46" stroke="${p.rim}" stroke-width="1.2"/>`,
  },
  {
    id: 'cy-archon',
    pack: 'cyber',
    name: 'Archon',
    desc: 'Spired command crown and horizon bar',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<polygon points="22,12 27,20 32,9 37,20 42,12 48,26 44,44 32,53 20,44 16,26" fill="${p.core2}" stroke="${p.rim}" stroke-width="1.1"/><polygon points="19,29 45,29 42,35 22,35" fill="${p.core}"/><line x1="21" y1="32" x2="43" y2="32" stroke="${p.accent}" stroke-width="2.1"/><rect x="30" y="21" width="4" height="4" transform="rotate(45 32 23)" fill="${p.accent}"/>`,
  },
  {
    id: 'cy-cipher',
    pack: 'cyber',
    name: 'Cipher',
    desc: 'Dot-matrix LED bar inside dark shroud',
    isLuxury: false,
    svg: (_uid, p) => {
      let dots = '';
      [22, 26, 30, 34, 38, 42].forEach((x, idx) => {
        dots += `<rect x="${x - 1.1}" y="29.5" width="2.2" height="5" rx="0.4" fill="${p.accent}" fill-opacity="${idx === 2 || idx === 3 ? 1 : idx === 1 || idx === 4 ? 0.72 : 0.42}"/>`;
      });
      return `${dial(p)}<rect x="14" y="15" width="36" height="34" rx="9" fill="${p.core2}" stroke="${p.rim}" stroke-width="1.1"/><rect x="18" y="24" width="28" height="16" rx="4" fill="${p.core}" stroke="${p.rim}" stroke-width="0.7"/>${dots}`;
    },
  },
];

const COSMIC_ITEMS: VectorGalleryItem[] = [
  {
    id: 'co-singularity',
    pack: 'cosmic',
    name: 'Singularity',
    desc: 'Event horizon with glowing accretion disk',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<ellipse cx="32" cy="33" rx="23" ry="6.5" transform="rotate(-12 32 33)" fill="none" stroke="${p.accent}" stroke-width="3" stroke-opacity="0.35"/><ellipse cx="32" cy="33" rx="22" ry="5.5" transform="rotate(-12 32 33)" fill="none" stroke="${p.accent}" stroke-width="1.6"/><circle cx="32" cy="32" r="13.5" fill="none" stroke="${p.accent}" stroke-width="2.2" stroke-opacity="0.5"/><circle cx="32" cy="32" r="11" fill="${p.core}" stroke="${p.hi}" stroke-width="1.1"/><path d="M10,37.5 A22,5.5 -12 0 0 54,28.5" fill="none" stroke="${p.hi}" stroke-width="1.4" stroke-opacity="0.9"/>`,
  },
  {
    id: 'co-eclipse',
    pack: 'cosmic',
    name: 'Total Eclipse',
    desc: 'Dark umbra occluding blazing corona flare',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<circle cx="34" cy="30" r="16" fill="${p.accent}" fill-opacity="0.22"/><circle cx="33" cy="31" r="13.5" fill="none" stroke="${p.accent}" stroke-width="2.8" stroke-opacity="0.8"/><circle cx="31" cy="32.5" r="13" fill="${p.core}" stroke="${p.hi}" stroke-width="0.9" stroke-opacity="0.7"/><path d="M40.5,19.5 L43,12 L42.5,21 L51,20 L44,23.5" fill="${p.hi}"/>`,
  },
  {
    id: 'co-pulsar',
    pack: 'cosmic',
    name: 'Pulsar',
    desc: 'Relativistic twin jets and tilted magnetosphere',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<ellipse cx="32" cy="32" rx="20" ry="9" transform="rotate(28 32 32)" fill="none" stroke="${p.accent}" stroke-width="0.8" stroke-opacity="0.55"/><ellipse cx="32" cy="32" rx="14" ry="6" transform="rotate(28 32 32)" fill="none" stroke="${p.hi}" stroke-width="0.8" stroke-opacity="0.6"/><polygon points="32,32 45,9 48,11" fill="${p.accent}" fill-opacity="0.85"/><polygon points="32,32 19,55 16,53" fill="${p.accent}" fill-opacity="0.85"/><circle cx="32" cy="32" r="4.5" fill="${p.hi}"/>`,
  },
  {
    id: 'co-binary',
    pack: 'cosmic',
    name: 'Binary System',
    desc: 'Dual masses on harmonic elliptical orbit',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<ellipse cx="32" cy="32" rx="21" ry="12" transform="rotate(-28 32 32)" fill="none" stroke="${p.rim}" stroke-width="1"/><ellipse cx="32" cy="32" rx="12" ry="20" transform="rotate(-28 32 32)" fill="none" stroke="${p.accent}" stroke-width="0.85" stroke-dasharray="3 2.5"/><circle cx="24" cy="31" r="6" fill="${p.accent}"/><circle cx="43" cy="24" r="3.4" fill="${p.hi}"/><circle cx="32" cy="32" r="1.3" fill="${p.rim}"/>`,
  },
  {
    id: 'co-quasar',
    pack: 'cosmic',
    name: 'Quasar Reticle',
    desc: 'Star diffraction spikes and targeting crosshairs',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<circle cx="32" cy="32" r="16" fill="none" stroke="${p.accent}" stroke-width="0.9" stroke-opacity="0.6"/><circle cx="32" cy="32" r="22" fill="none" stroke="${p.rim}" stroke-width="0.7" stroke-dasharray="2 3"/><path d="M32,9 L33.5,30.5 L55,32 L33.5,33.5 L32,55 L30.5,33.5 L9,32 L30.5,30.5 Z" fill="${p.accent}"/><path d="M32,16 L33,31 L48,32 L33,33 L32,48 L31,33 L16,32 L31,31 Z" fill="${p.hi}"/>`,
  },
  {
    id: 'co-waves',
    pack: 'cosmic',
    name: 'Gravity Waves',
    desc: 'Phase-shifted spacetime interference ripples',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<circle cx="27" cy="32" r="7" fill="none" stroke="${p.accent}" stroke-width="1"/><circle cx="27" cy="32" r="13" fill="none" stroke="${p.accent}" stroke-width="0.85" stroke-opacity="0.7"/><circle cx="27" cy="32" r="19" fill="none" stroke="${p.accent}" stroke-width="0.7" stroke-opacity="0.4"/><circle cx="37" cy="32" r="7" fill="none" stroke="${p.hi}" stroke-width="1" stroke-opacity="0.85"/><circle cx="37" cy="32" r="13" fill="none" stroke="${p.hi}" stroke-width="0.8" stroke-opacity="0.5"/><circle cx="32" cy="32" r="2.2" fill="${p.hi}"/>`,
  },
  {
    id: 'co-sextant',
    pack: 'cosmic',
    name: 'Horizon Sextant',
    desc: 'Precision celestial navigation arc and index arm',
    isLuxury: false,
    svg: (_uid, p) =>
      `${dial(p)}<path d="M16,42 A22,22 0 0 0 48,42" fill="none" stroke="${p.accent}" stroke-width="2.2"/><line x1="32" y1="16" x2="17" y2="41" stroke="${p.hi}" stroke-width="1.4"/><line x1="32" y1="16" x2="47" y2="41" stroke="${p.hi}" stroke-width="1.4"/><line x1="32" y1="16" x2="38" y2="45" stroke="${p.accent}" stroke-width="1.8"/><circle cx="32" cy="16" r="2.8" fill="${p.hi}"/><circle cx="38" cy="45" r="2" fill="${p.accent}"/>`,
  },
  {
    id: 'co-nova',
    pack: 'cosmic',
    name: 'Supernova Shell',
    desc: 'Expanding geometric shockwave polygon',
    isLuxury: false,
    svg: (_uid, p) => {
      let rays = '';
      for (let i = 0; i < 12; i++) {
        const len = i % 2 === 0 ? 22 : 16;
        rays += `<line x1="32" y1="24" x2="32" y2="${32 - len}" transform="rotate(${i * 30} 32 32)" stroke="${i % 2 === 0 ? p.accent : p.hi}" stroke-width="${i % 2 === 0 ? 1.5 : 0.9}" stroke-opacity="${i % 2 === 0 ? 0.9 : 0.6}"/>`;
      }
      return `${dial(p)}${rays}<polygon points="32,24 38,28 38,36 32,40 26,36 26,28" fill="${p.core}" stroke="${p.accent}" stroke-width="1.3"/><circle cx="32" cy="32" r="2.8" fill="${p.hi}"/>`;
    },
  },
];

const GLASS_ITEMS: VectorGalleryItem[] = [
  {
    id: 'gl-obsidian',
    pack: 'glass',
    name: 'Obsidian Sphere',
    desc: 'Polished smoked-glass orb with crisp rim light',
    isLuxury: false,
    svg: (uid, p) =>
      `<defs><radialGradient id="${uid}-o1" cx="35%" cy="28%" r="72%"><stop offset="0%" stop-color="${p.muted}"/><stop offset="40%" stop-color="${p.core2}"/><stop offset="82%" stop-color="${p.core}"/><stop offset="100%" stop-color="${p.accent}"/></radialGradient><radialGradient id="${uid}-o2" cx="72%" cy="80%" r="45%"><stop offset="0%" stop-color="${p.accent}" stop-opacity="0.72"/><stop offset="100%" stop-color="${p.accent}" stop-opacity="0"/></radialGradient></defs><circle cx="32" cy="32" r="30" fill="url(#${uid}-o1)"/><circle cx="32" cy="32" r="30" fill="url(#${uid}-o2)"/><path d="M14,22 A21,21 0 0 1 39,10.5" fill="none" stroke="${p.hi}" stroke-width="2" stroke-opacity="0.6" stroke-linecap="round"/><ellipse cx="22" cy="18" rx="4.5" ry="2" transform="rotate(-32 22 18)" fill="${p.hi}" fill-opacity="0.75"/>`,
  },
  {
    id: 'gl-mercury',
    pack: 'glass',
    name: 'Chrome Torus',
    desc: 'Sculpted liquid-silver ring floating in void',
    isLuxury: false,
    svg: (uid, p) =>
      `<defs><linearGradient id="${uid}-m1" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${p.hi}"/><stop offset="28%" stop-color="${p.muted}"/><stop offset="55%" stop-color="${p.core2}"/><stop offset="78%" stop-color="${p.accent}"/><stop offset="100%" stop-color="${p.hi}"/></linearGradient></defs>${dial(p)}<circle cx="32" cy="32" r="16.5" fill="none" stroke="url(#${uid}-m1)" stroke-width="9"/><circle cx="32" cy="32" r="20.6" fill="none" stroke="${p.hi}" stroke-opacity="0.35" stroke-width="0.7"/><circle cx="32" cy="32" r="12.2" fill="none" stroke="${p.core}" stroke-opacity="0.65" stroke-width="1"/>`,
  },
  {
    id: 'gl-octa',
    pack: 'glass',
    name: 'Glass Octahedron',
    desc: 'Faceted volcanic crystal with internal refraction',
    isLuxury: false,
    svg: (uid, p) =>
      `<defs><linearGradient id="${uid}-c1" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${p.hi}" stop-opacity="0.88"/><stop offset="100%" stop-color="${p.core3}"/></linearGradient><linearGradient id="${uid}-c2" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${p.accent}"/><stop offset="100%" stop-color="${p.core}"/></linearGradient></defs>${dial(p)}<polygon points="32,10 13,33 32,39" fill="url(#${uid}-c1)"/><polygon points="32,10 51,33 32,39" fill="url(#${uid}-c2)" fill-opacity="0.85"/><polygon points="13,33 32,39 32,54" fill="${p.core2}"/><polygon points="51,33 32,39 32,54" fill="${p.accentDeep}"/><polyline points="32,10 32,54 M13,33 32,39 51,33" fill="none" stroke="${p.hi}" stroke-opacity="0.55" stroke-width="0.8"/>`,
  },
  {
    id: 'gl-plasma',
    pack: 'glass',
    name: 'Containment Core',
    desc: 'Luminous energy core inside smoked glass shell',
    isLuxury: false,
    svg: (uid, p) =>
      `<defs><radialGradient id="${uid}-p1" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${p.hi}"/><stop offset="28%" stop-color="${p.accent}"/><stop offset="68%" stop-color="${p.accent}" stop-opacity="0.14"/><stop offset="100%" stop-color="${p.accent}" stop-opacity="0"/></radialGradient></defs>${dial(p)}<circle cx="32" cy="32" r="24" fill="url(#${uid}-p1)"/><ellipse cx="32" cy="32" rx="19" ry="7" transform="rotate(-35 32 32)" fill="none" stroke="${p.hi}" stroke-opacity="0.5" stroke-width="1.2"/><ellipse cx="32" cy="32" rx="19" ry="7" transform="rotate(35 32 32)" fill="none" stroke="${p.accent}" stroke-width="1.2"/><circle cx="32" cy="32" r="6" fill="${p.hi}"/>`,
  },
  {
    id: 'gl-lens',
    pack: 'glass',
    name: 'Optical Lens',
    desc: 'Multi-coated camera glass element',
    isLuxury: false,
    svg: (uid, p) =>
      `<defs><radialGradient id="${uid}-l1" cx="38%" cy="32%" r="60%"><stop offset="0%" stop-color="${p.accent}" stop-opacity="0.9"/><stop offset="45%" stop-color="${p.core3}"/><stop offset="100%" stop-color="${p.core}"/></radialGradient></defs>${dial(p)}<circle cx="32" cy="32" r="23" fill="${p.core}" stroke="${p.midShade}" stroke-width="1.6"/><circle cx="32" cy="32" r="18" fill="none" stroke="${p.core3}" stroke-width="2.5"/><circle cx="32" cy="32" r="14" fill="url(#${uid}-l1)"/><circle cx="27" cy="26" r="3" fill="${p.hi}" fill-opacity="0.68"/><circle cx="37" cy="38" r="1.7" fill="${p.accent}" fill-opacity="0.8"/>`,
  },
  {
    id: 'gl-drop',
    pack: 'glass',
    name: 'Liquid Crown',
    desc: 'Organic symmetrical ferrofluid silhouette',
    isLuxury: false,
    svg: (uid, p) =>
      `<defs><linearGradient id="${uid}-d1" x1="20%" y1="0%" x2="80%" y2="100%"><stop offset="0%" stop-color="${p.hi}"/><stop offset="35%" stop-color="${p.muted}"/><stop offset="68%" stop-color="${p.core2}"/><stop offset="100%" stop-color="${p.accent}"/></linearGradient></defs>${dial(p)}<path d="M32,12 C37,24 50,24 50,35 C50,46 42,51 32,51 C22,51 14,46 14,35 C14,24 27,24 32,12 Z" fill="url(#${uid}-d1)"/><path d="M22,33 Q24,25 31,20" fill="none" stroke="${p.hi}" stroke-width="1.8" stroke-opacity="0.65" stroke-linecap="round"/><circle cx="32" cy="38" r="3.6" fill="${p.accent}"/>`,
  },
  {
    id: 'gl-split',
    pack: 'glass',
    name: 'Laser Horizon',
    desc: 'Dark chrome sphere bisected by glowing beam',
    isLuxury: false,
    svg: (uid, p) =>
      `<defs><linearGradient id="${uid}-s1" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${p.muted}"/><stop offset="48%" stop-color="${p.core2}"/><stop offset="52%" stop-color="${p.core}"/><stop offset="100%" stop-color="${p.core3}"/></linearGradient></defs><circle cx="32" cy="32" r="29.5" fill="url(#${uid}-s1)" stroke="${p.rim}" stroke-width="1"/><rect x="4" y="30.8" width="56" height="2.4" fill="${p.accent}"/><rect x="8" y="29" width="48" height="6" fill="${p.accent}" fill-opacity="0.22"/><path d="M13,20 Q22,11 38,11" fill="none" stroke="${p.hi}" stroke-opacity="0.45" stroke-width="1.6" stroke-linecap="round"/>`,
  },
  {
    id: 'gl-halo',
    pack: 'glass',
    name: 'Tilted Halo',
    desc: 'Minimalist ceramic disc with specular ring',
    isLuxury: false,
    svg: (uid, p) =>
      `<defs><radialGradient id="${uid}-h1" cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color="${p.core3}"/><stop offset="65%" stop-color="${p.core2}"/><stop offset="100%" stop-color="${p.core}"/></radialGradient></defs><circle cx="32" cy="32" r="28" fill="url(#${uid}-h1)" stroke="${p.rim}" stroke-width="1"/><ellipse cx="32" cy="33" rx="23" ry="7.5" transform="rotate(-18 32 33)" fill="none" stroke="${p.accent}" stroke-width="2.6"/><circle cx="32" cy="32" r="10.5" fill="url(#${uid}-h1)" stroke="${p.hi}" stroke-opacity="0.22" stroke-width="0.9"/><path d="M10,40 A23,7.5 -18 0 0 54,26" fill="none" stroke="${p.hi}" stroke-opacity="0.7" stroke-width="1.2"/>`,
  },
];

export const LUXURY_ART: LuxuryGalleryItem[] = (luxuryArtRaw as { id: string; name: string; subtitle: string; dataUrl: string }[]).map((x) => ({
  id: x.id,
  pack: 'luxury',
  name: x.name,
  desc: x.subtitle,
  isLuxury: true,
  dataUrl: x.dataUrl,
}));

export const AVATAR_GALLERY_PACKS: GalleryPack[] = [
  { id: 'sacred', name: 'Sacred Geometry', shortName: 'Sacred', tagline: 'Obsidian dial marks with luminous hairline geometry.', items: SACRED_ITEMS },
  { id: 'swiss', name: 'Swiss Monoliths', shortName: 'Swiss', tagline: 'Architectural negative-space marks with crisp geometry.', items: SWISS_ITEMS },
  { id: 'cyber', name: 'Stealth Visors', shortName: 'Cyber', tagline: 'Matte titanium helms and thin optic slits.', items: CYBER_ITEMS },
  { id: 'cosmic', name: 'Cosmic', shortName: 'Cosmic', tagline: 'Astrophysics and precision observatory instruments.', items: COSMIC_ITEMS },
  { id: 'glass', name: 'Dark Glass', shortName: 'Glass', tagline: 'Layered radial gradients and specular metallic surfaces.', items: GLASS_ITEMS },
  { id: 'luxury', name: 'Luxury Art', shortName: 'Luxury Art', tagline: 'Six bespoke sculpted WebP emblems ready out of the box.', items: LUXURY_ART },
];

export const ALL_GALLERY_ITEMS: GalleryItem[] = AVATAR_GALLERY_PACKS.flatMap((p) => p.items);

export function findLuxuryArtByUrl(url: string | null | undefined): LuxuryGalleryItem | undefined {
  if (!url) return undefined;
  return LUXURY_ART.find((x) => x.dataUrl === url);
}

export function findGalleryItem(id: string | null | undefined): GalleryItem | undefined {
  if (!id) return undefined;
  return ALL_GALLERY_ITEMS.find((x) => x.id === id);
}
