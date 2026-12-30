import type * as React from 'react';
import type { CharacterKey } from './catalog';

/**
 * The twelve Obsidian Sacred Geometry medallions (W05 §3.1 upgraded): zero-face
 * precision emblems on a 64 unit box centered at (32, 32), built from the rig's
 * shared instrument parts (rig.tsx). Every sigil uses a recessed medallion with
 * luminous geometric linework and anchors its harmonic core at (32, 32).
 *
 * Paint classes resolve to kit tokens in avatars.css: fav-b body, fav-s shade,
 * fav-l light, fav-f feature, fav-bs / fav-ks / fav-kl strokes.
 */
export type Face = {
  /** Medallion harmonic centre. */
  x: number;
  y: number;
  /** Zero for polar vertical alignment (no side-by-side eyes). */
  ex: number;
  /** Polar node radii. */
  rx: number;
  ry: number;
  /** Harmonic pulse emitter vertical offset (0 = exact centre). */
  mouthY: number;
  /** Always light on the recessed feature medallion for >= 3:1 contrast in both modes. */
  tone?: 'feature' | 'light';
};

export type Anchors = {
  /** Crown and meridian top centre and half width. */
  top: { x: number; y: number; w: number };
  /** Aegis collar centre and half width. */
  neck: { x: number; y: number; w: number };
  /** Seal centre. */
  chest: { x: number; y: number };
  /** Approval beacon position (waiting). */
  hand: { x: number; y: number };
};

export type CharacterDef = {
  key: CharacterKey;
  /** Drawn behind the medallion (spires, outer construction rings, rear orbital arc). */
  back?: React.ReactNode;
  body: React.ReactNode;
  /** Drawn over the medallion (front orbital arc). */
  front?: React.ReactNode;
  face: Face;
  anchors: Anchors;
  /** How it breathes: gentle radial scale, or a refined harmonic pulse (Torus). */
  breathe?: 'scale' | 'squash';
};

const M = { strokeLinecap: 'square', strokeLinejoin: 'miter', fill: 'none' } as const;
const CORE_FACE: Face = { x: 32, y: 32, ex: 0, rx: 1.8, ry: 1.8, mouthY: 0, tone: 'light' };
const STD_ANCHORS: Anchors = {
  top: { x: 32, y: 9.5, w: 14 },
  neck: { x: 32, y: 53.5, w: 13 },
  chest: { x: 46, y: 46 },
  hand: { x: 54, y: 17 },
};

function Medallion() {
  return (
    <>
      <circle className="fav-f" cx={32} cy={32} r={24.5} />
      <circle className="fav-bs" cx={32} cy={32} r={24.5} strokeWidth={1.3} fill="none" />
      <circle className="fav-ks" cx={32} cy={32} r={21.5} strokeWidth={0.65} fill="none" opacity={0.55} />
    </>
  );
}

const TORUS_ANGLES = [0, 30, 60, 90, 120, 150];
const CLOCK_ANGLES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

export const CHARACTER_DEFS: Record<CharacterKey, CharacterDef> = {
  // Monad (pip): concentric astrolabe circle with inscribed golden triangle and zenith node.
  pip: {
    key: 'pip',
    back: (
      <g className="fav-sway">
        <path className="fav-l" d="M32 2.5 L34.8 5.5 L32 8.5 L29.2 5.5 Z" />
      </g>
    ),
    body: (
      <>
        <Medallion />
        <circle className="fav-bs" cx={32} cy={32} r={17.5} strokeWidth={1} fill="none" />
        <path className="fav-kl" d="M32 14.5 L47.2 40.8 L16.8 40.8 Z" strokeWidth={1.15} {...M} />
        <circle className="fav-ks" cx={32} cy={32} r={8.8} strokeWidth={0.85} fill="none" />
        <path className="fav-bs" d="M14.5 32 L19.5 32 M44.5 32 L49.5 32" strokeWidth={1} {...M} />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Vesica (juno): interlocking twin vesica piscis rings inside a faceted diamond frame.
  juno: {
    key: 'juno',
    body: (
      <>
        <Medallion />
        <path className="fav-ks" d="M32 11 L53 32 L32 53 L11 32 Z" strokeWidth={0.95} {...M} />
        <circle className="fav-bs" cx={25} cy={32} r={11.5} strokeWidth={1.1} fill="none" />
        <circle className="fav-bs" cx={39} cy={32} r={11.5} strokeWidth={1.1} fill="none" />
        <path className="fav-kl" d="M32 19 Q38.5 24.5 38.5 32 Q38.5 39.5 32 45 Q25.5 39.5 25.5 32 Q25.5 24.5 32 19 Z" strokeWidth={0.9} fill="none" />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Tesseract (bolt): projected hypercube with diagonal projection struts and corner nodes.
  bolt: {
    key: 'bolt',
    body: (
      <>
        <Medallion />
        <rect className="fav-bs" x={17} y={17} width={30} height={30} strokeWidth={1.1} fill="none" />
        <rect className="fav-kl" x={23.5} y={23.5} width={17} height={17} strokeWidth={0.95} fill="none" />
        <path className="fav-bs" d="M17 17 L23.5 23.5 M47 17 L40.5 23.5 M17 47 L23.5 40.5 M47 47 L40.5 40.5" strokeWidth={0.95} {...M} />
        <path className="fav-l" d="M17 15.2 L18.8 17 L17 18.8 L15.2 17 Z M47 15.2 L48.8 17 L47 18.8 L45.2 17 Z M17 45.2 L18.8 47 L17 48.8 L15.2 47 Z M47 45.2 L48.8 47 L47 48.8 L45.2 47 Z" />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Seed (fern): six-fold Seed of Life rosette inscribed inside a hexagon.
  fern: {
    key: 'fern',
    back: (
      <g className="fav-sway">
        <path className="fav-kl" d="M27.5 7 L32 3.2 L36.5 7" strokeWidth={1.15} {...M} />
      </g>
    ),
    body: (
      <>
        <Medallion />
        <path className="fav-ks" d="M32 13 L48.5 22.5 L48.5 41.5 L32 51 L15.5 41.5 L15.5 22.5 Z" strokeWidth={0.95} {...M} />
        <circle className="fav-bs" cx={32} cy={23.5} r={8.5} strokeWidth={0.85} fill="none" />
        <circle className="fav-bs" cx={39.4} cy={27.7} r={8.5} strokeWidth={0.85} fill="none" />
        <circle className="fav-bs" cx={39.4} cy={36.3} r={8.5} strokeWidth={0.85} fill="none" />
        <circle className="fav-bs" cx={32} cy={40.5} r={8.5} strokeWidth={0.85} fill="none" />
        <circle className="fav-bs" cx={24.6} cy={36.3} r={8.5} strokeWidth={0.85} fill="none" />
        <circle className="fav-bs" cx={24.6} cy={27.7} r={8.5} strokeWidth={0.85} fill="none" />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Torus (moss): nested harmonic phase field ellipses.
  moss: {
    key: 'moss',
    body: (
      <>
        <Medallion />
        {TORUS_ANGLES.map((deg) => (
          <ellipse key={deg} className={deg % 60 === 0 ? 'fav-bs' : 'fav-kl'} cx={32} cy={32} rx={18.5} ry={7.5} transform={`rotate(${deg} 32 32)`} strokeWidth={0.85} fill="none" opacity={deg % 60 === 0 ? 0.95 : 0.6} />
        ))}
        <circle className="fav-b" cx={32} cy={32} r={5.2} opacity={0.28} />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
    breathe: 'squash',
  },

  // Merkaba (nova): interlocking 6-point star tetrahedron wireframe with central hexagon aperture.
  nova: {
    key: 'nova',
    body: (
      <>
        <Medallion />
        <path className="fav-bs" d="M32 11.5 L49.8 42.3 L14.2 42.3 Z" strokeWidth={1.15} {...M} />
        <path className="fav-kl" d="M32 52.5 L14.2 21.7 L49.8 21.7 Z" strokeWidth={1.15} {...M} />
        <path className="fav-ks" d="M32 11.5 L32 52.5 M14.2 21.7 L49.8 42.3 M49.8 21.7 L14.2 42.3" strokeWidth={0.65} {...M} opacity={0.65} />
        <path className="fav-f fav-bs" d="M32 23.5 L39.4 27.8 L39.4 36.2 L32 40.5 L24.6 36.2 L24.6 27.8 Z" strokeWidth={0.95} />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Prism (kit): faceted isometric hexagonal bipyramid crystal wireframe.
  kit: {
    key: 'kit',
    body: (
      <>
        <Medallion />
        <path className="fav-bs" d="M32 11 L48 21 L48 43 L32 53 L16 43 L16 21 Z" strokeWidth={1.15} {...M} />
        <path className="fav-b" d="M32 11 L48 21 L32 32 L16 21 Z" opacity={0.2} />
        <path className="fav-kl" d="M32 11 L32 53 M16 21 L32 32 L48 21 M16 43 L32 32 L48 43" strokeWidth={0.9} {...M} />
        <path className="fav-bs" d="M32 18 L40 32 L32 46 L24 32 Z" strokeWidth={0.95} {...M} />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Aether (drift): triple sacred chevrons and opposing meridian waves.
  drift: {
    key: 'drift',
    back: (
      <g className="fav-sway">
        <path className="fav-ks" d="M10.5 22 A24 24 0 0 0 10.5 42 M53.5 22 A24 24 0 0 1 53.5 42" strokeWidth={1.2} {...M} />
      </g>
    ),
    body: (
      <>
        <Medallion />
        <path className="fav-bs" d="M19 25 L32 14 L45 25" strokeWidth={1.3} {...M} />
        <path className="fav-kl" d="M17 32 L32 20 L47 32" strokeWidth={1.1} {...M} />
        <path className="fav-bs" d="M19 39 L32 50 L45 39" strokeWidth={1.3} {...M} />
        <path className="fav-kl" d="M17 32 L32 44 L47 32" strokeWidth={1.1} {...M} />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Astrolabe (orbit): Conductor's armillary sphere with tilted ecliptic ring and cardinal nodes.
  orbit: {
    key: 'orbit',
    back: (
      <g transform="rotate(-18 32 32)">
        <ellipse className="fav-kl fav-ring" cx={32} cy={32} rx={29} ry={9.2} strokeWidth={1.6} fill="none" />
        <path className="fav-l" d="M3 32 L5.5 29.5 L8 32 L5.5 34.5 Z M56 32 L58.5 29.5 L61 32 L58.5 34.5 Z" />
      </g>
    ),
    body: (
      <>
        <Medallion />
        <circle className="fav-bs" cx={32} cy={32} r={16.5} strokeWidth={1.1} fill="none" />
        <ellipse className="fav-kl" cx={32} cy={32} rx={7.5} ry={16.5} strokeWidth={0.9} fill="none" />
        <ellipse className="fav-ks" cx={32} cy={32} rx={16.5} ry={6.8} strokeWidth={0.85} fill="none" />
      </>
    ),
    front: (
      <g transform="rotate(-18 32 32)">
        <path className="fav-kl fav-ring" d="M3 32 A29 9.2 0 0 0 61 32" strokeWidth={1.6} {...M} />
      </g>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Obelisk (quill): Studio's elongated diamond spearhead with golden crossbeam and ascending spire.
  quill: {
    key: 'quill',
    back: (
      <g className="fav-sway">
        <path className="fav-l" d="M32 2 L35.2 6.5 L32 9.2 L28.8 6.5 Z" />
      </g>
    ),
    body: (
      <>
        <Medallion />
        <path className="fav-bs" d="M32 10.5 L45 32 L32 53.5 L19 32 Z" strokeWidth={1.2} {...M} />
        <path className="fav-b" d="M32 10.5 L45 32 L32 53.5 Z" opacity={0.22} />
        <path className="fav-kl" d="M13 32 L51 32 M32 10.5 L32 53.5" strokeWidth={0.9} {...M} />
        <path className="fav-bs" d="M22.5 22 L41.5 22 M22.5 42 L41.5 42" strokeWidth={0.95} {...M} />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Trigon (ember): ascending stepped alchemical fire pyramid with nested triads.
  ember: {
    key: 'ember',
    back: (
      <g className="fav-sway">
        <path className="fav-l" d="M32 2.5 L34.8 6 L32 9 L29.2 6 Z" />
      </g>
    ),
    body: (
      <>
        <Medallion />
        <path className="fav-bs" d="M32 12 L50 45.5 L14 45.5 Z" strokeWidth={1.25} {...M} />
        <path className="fav-kl" d="M32 18.5 L44.5 41.5 L19.5 41.5 Z" strokeWidth={0.95} {...M} />
        <path className="fav-bs" d="M20.5 31.5 L43.5 31.5" strokeWidth={1.1} {...M} />
        <path className="fav-ks" d="M16 49 L48 49" strokeWidth={1.1} {...M} />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },

  // Chronos (tock): twelve-division geometric dodecagon sundial with radial needles.
  tock: {
    key: 'tock',
    body: (
      <>
        <Medallion />
        <circle className="fav-ks" cx={32} cy={32} r={18.5} strokeWidth={0.9} fill="none" />
        {CLOCK_ANGLES.map((deg) => (
          <line
            key={deg}
            className={deg % 90 === 0 ? 'fav-kl' : 'fav-bs'}
            x1={32}
            y1={deg % 90 === 0 ? 11.5 : 14}
            x2={32}
            y2={deg % 90 === 0 ? 19.5 : 17.5}
            transform={`rotate(${deg} 32 32)`}
            strokeWidth={deg % 90 === 0 ? 1.4 : 0.95}
            strokeLinecap="square"
          />
        ))}
        <circle className="fav-bs" cx={32} cy={32} r={10.5} strokeWidth={0.9} fill="none" />
        <path className="fav-kl" d="M32 32 L41 21" strokeWidth={1.3} {...M} />
      </>
    ),
    face: CORE_FACE,
    anchors: STD_ANCHORS,
  },
};
