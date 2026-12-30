import * as React from 'react';
import type { AccessoryKey, CharacterKey } from './catalog';
import { CHARACTER_DEFS, type Anchors, type Face } from './characters';

/**
 * The zero-face medallion rig (W05 §3.1, §3.2 upgraded): polar zenith/nadir
 * harmonic nodes on the vertical axis (no side-by-side eyes), concentric
 * resonance pulse rings radiating from the exact core (no mouth), corner
 * error brackets, geometric ornaments, octahedral approval beacon, and
 * chamfered status glyphs.
 *
 * Every state's parts stay in the tree so a state change is one data-state
 * attribute. Paint classes resolve to kit tokens in avatars.css; zero colour
 * literals, images or fonts live here (tokens.test.ts).
 */
const M = { strokeLinecap: 'square', strokeLinejoin: 'miter', fill: 'none' } as const;

/** Two polar harmonic nodes at zenith (0, -21.5) and nadir (0, +21.5) on the medallion meridian. */
function Eyes({ f }: { f: Face }) {
  const r = f.rx;
  const g = Math.max(0.65, r * 0.36);
  const diamond = `M0 ${-r} L${r} 0 L0 ${r} L${-r} 0 Z`;
  const glint = `M0 ${-g} L${g} 0 L0 ${g} L${-g} 0 Z`;
  const poles = [-21.5, 21.5];
  return (
    <g className="fav-look">
      <g className="fav-eyes">
        {poles.map((y) => (
          <g key={y} transform={`translate(0 ${y})`}>
            <g className="fav-eye">
              <path className="fav-ft" d={diamond} />
              <path className="fav-glint" d={glint} />
            </g>
          </g>
        ))}
      </g>
      <g className="fav-eyes-closed">
        {poles.map((y) => (
          <path key={y} className="fav-fts" d={`M-3.4 ${y} L3.4 ${y}`} strokeWidth={1.3} {...M} />
        ))}
      </g>
    </g>
  );
}

/** Sharp corner fracture brackets framing the upper medallion rim (error state). */
function Brows(_props: { f: Face }) {
  return (
    <g className="fav-brows">
      <path className="fav-fts" d="M-19 -12 L-19 -19 L-12 -19" strokeWidth={1.45} {...M} />
      <path className="fav-fts" d="M19 -12 L19 -19 L12 -19" strokeWidth={1.45} {...M} />
    </g>
  );
}

/** Concentric harmonic core emitter centered at (0, 0): bindu diamond (idle), 3 expanding rings (talking), fracture X (error), dot (asleep), dash (needs_setup). */
function Mouth({ f }: { f: Face }) {
  return (
    <g transform={`translate(0 ${f.mouthY})`}>
      <g className="fav-mouth">
        <g className="fav-m fav-m-0">
          <path className="fav-ft" d="M0 -2.4 L2.4 0 L0 2.4 L-2.4 0 Z" />
        </g>
        <g className="fav-m fav-m-1">
          <circle className="fav-fts" r={3.6} strokeWidth={1.35} fill="none" />
          <path className="fav-ft" d="M0 -1.3 L1.3 0 L0 1.3 L-1.3 0 Z" />
        </g>
        <g className="fav-m fav-m-2">
          <circle className="fav-fts" r={6.6} strokeWidth={1.3} fill="none" />
          <circle className="fav-fts" r={2.8} strokeWidth={1.1} fill="none" />
        </g>
        <g className="fav-m fav-m-3">
          <path className="fav-fts" d="M0 -9.6 L6.8 -6.8 L9.6 0 L6.8 6.8 L0 9.6 L-6.8 6.8 L-9.6 0 L-6.8 -6.8 Z" strokeWidth={1.2} {...M} />
          <circle className="fav-ft" r={1.8} />
        </g>
        <path className="fav-m-frown fav-fts" d="M-3.5 -3.5 L3.5 3.5 M3.5 -3.5 L-3.5 3.5" strokeWidth={1.5} {...M} />
        <circle className="fav-m-sleep fav-ft" r={1.3} />
        <path className="fav-m-flat fav-fts" d="M-4.2 0 L4.2 0" strokeWidth={1.4} {...M} />
      </g>
    </g>
  );
}

/** Sacred-geometry ornaments mapped to catalog keys (headset=Meridian, glasses=Reticle, cap=Crown, scarf=Aegis, badge=Seal). */
function Accessory({ kind, f, a }: { kind: AccessoryKey; f: Face; a: Anchors }) {
  const { top, neck, chest } = a;
  switch (kind) {
    case 'headset': {
      // Meridian: outer astrolabe arc spanning the zenith with twin equatorial node diamonds.
      const r = 27.5;
      return (
        <g className="fav-acc" data-accessory="headset">
          <path className="fav-bs" d={`M${32 - r} 32 A${r} ${r} 0 0 1 ${32 + r} 32`} strokeWidth={1.4} {...M} />
          <path className="fav-l" d={`M${32 - r} 28.8 L${32 - r + 2.6} 32 L${32 - r} 35.2 L${32 - r - 2.6} 32 Z`} />
          <path className="fav-l" d={`M${32 + r} 28.8 L${32 + r + 2.6} 32 L${32 + r} 35.2 L${32 + r - 2.6} 32 Z`} />
          <path className="fav-bs" d={`M32 ${32 - r - 2.4} L32 ${32 - r + 1.4}`} strokeWidth={1.3} {...M} />
        </g>
      );
    }
    case 'glasses': {
      // Reticle: central concentric astrolabe sight ring with four crosshair ticks around (32, 32).
      const r = 13.5;
      return (
        <g className="fav-acc" data-accessory="glasses">
          <circle className="fav-fts" cx={f.x} cy={f.y} r={r} strokeWidth={1.05} fill="none" />
          <path className="fav-fts" d={`M${f.x} ${f.y - r - 2.5} L${f.x} ${f.y - r + 2} M${f.x} ${f.y + r - 2} L${f.x} ${f.y + r + 2.5} M${f.x - r - 2.5} ${f.y} L${f.x - r + 2} ${f.y} M${f.x + r - 2} ${f.y} L${f.x + r + 2.5} ${f.y}`} strokeWidth={1.1} {...M} />
        </g>
      );
    }
    case 'cap': {
      // Crown: razor-sharp three-point geometric tri-spire crest above the apex.
      const w = Math.min(12.5, top.w * 0.88);
      const y = top.y;
      return (
        <g className="fav-acc" data-accessory="cap">
          <path className="fav-l" d={`M${top.x - w} ${y + 1.5} L${top.x - w * 0.65} ${y - 4.2} L${top.x - w * 0.25} ${y - 0.5} L${top.x} ${y - 7} L${top.x + w * 0.25} ${y - 0.5} L${top.x + w * 0.65} ${y - 4.2} L${top.x + w} ${y + 1.5} Z`} />
          <path className="fav-ks" d={`M${top.x - w + 1.5} ${y} L${top.x + w - 1.5} ${y}`} strokeWidth={1} {...M} />
        </g>
      );
    }
    case 'scarf': {
      // Aegis: winged geometric V-chevron foundation collar beneath the medallion.
      const w = neck.w + 2.5;
      const y = neck.y;
      return (
        <g className="fav-acc" data-accessory="scarf">
          <path className="fav-l" d={`M${neck.x - w} ${y - 1.5} L${neck.x} ${y + 4.8} L${neck.x + w} ${y - 1.5} L${neck.x + w - 2.2} ${y - 4.2} L${neck.x} ${y + 1} L${neck.x - w + 2.2} ${y - 4.2} Z`} />
          <path className="fav-ks" d={`M${neck.x - w * 0.58} ${y - 0.8} L${neck.x} ${y + 2.9} L${neck.x + w * 0.58} ${y - 0.8}`} strokeWidth={1} {...M} />
        </g>
      );
    }
    case 'badge':
      // Seal: four-point compass star emblem pinned at the lower-right rim.
      return (
        <g className="fav-acc" data-accessory="badge" transform={`translate(${chest.x} ${chest.y})`}>
          <path className="fav-l fav-ks" d="M0 -4.8 L1.5 -1.5 L4.8 0 L1.5 1.5 L0 4.8 L-1.5 1.5 L-4.8 0 L-1.5 -1.5 Z" strokeWidth={0.9} />
          <path className="fav-f" d="M0 -1.3 L1.3 0 L0 1.3 L-1.3 0 Z" />
        </g>
      );
  }
}

/** Octahedral approval beacon (waiting state). */
function Hand({ a }: { a: Anchors }) {
  const { x, y } = a.hand;
  return (
    <g className="fav-hand">
      <path className="fav-ks" d={`M${x - 7} ${y + 9} L${x} ${y + 2}`} strokeWidth={1.4} {...M} />
      <g className="fav-hand-pulse">
        <path className="fav-b fav-fs" d={`M${x} ${y - 5.2} L${x + 5.2} ${y} L${x} ${y + 5.2} L${x - 5.2} ${y} Z`} strokeWidth={1.3} />
        <path className="fav-f" d={`M${x} ${y - 2} L${x + 2} ${y} L${x} ${y + 2} L${x - 2} ${y} Z`} />
      </g>
    </g>
  );
}

/** Leaves: the only parts that fade (glass-motion.css R4). */
function Glyphs() {
  return (
    <g className="fav-glyphs">
      <g className="fav-orbit">
        <path className="fav-glyph fav-spark" d="M32 1 L33.1 4.4 L36.5 5.5 L33.1 6.6 L32 10 L30.9 6.6 L27.5 5.5 L30.9 4.4 Z" />
      </g>
      <g className="fav-glyph fav-z-wrap" transform="translate(48 15)">
        <path className="fav-z fav-gs" d="M-2.4 -2.4 L2.4 -2.4 L-2.4 2.4 L2.4 2.4" strokeWidth={1.4} {...M} />
        <path className="fav-z fav-z-2 fav-gs" d="M4.6 -8.6 L7.8 -8.6 L4.6 -5.4 L7.8 -5.4" strokeWidth={1.2} {...M} />
      </g>
      <g className="fav-glyph fav-speech" transform="translate(50 11)">
        <path className="fav-g" d="M-4.5 -5.5 L5.5 -5.5 L8 -3 L8 1 L5.5 3.5 L-4.5 3.5 L-7 1 L-7 -3 Z" />
        <path className="fav-gi" d="M-2.8 -2 L-1.8 -1 L-2.8 0 L-3.8 -1 Z M0.5 -2 L1.5 -1 L0.5 0 L-0.5 -1 Z M3.8 -2 L4.8 -1 L3.8 0 L2.8 -1 Z" />
      </g>
      <g className="fav-glyph fav-alert" transform="translate(51 12)">
        <path className="fav-err" d="M0 -5.6 L5.6 0 L0 5.6 L-5.6 0 Z" />
        <path className="fav-gis" d="M0 -2.6 L0 0.6" strokeWidth={1.5} {...M} />
        <path className="fav-gi" d="M0 1.8 L0.9 2.7 L0 3.6 L-0.9 2.7 Z" />
      </g>
    </g>
  );
}

export type CharacterSvgProps = {
  character: CharacterKey;
  accessory?: AccessoryKey | null;
  /** Below 32 px: no ornament (§3.1). */
  small?: boolean;
};

/** The medallion SVG. Memoised: it only changes with the sigil or ornament, never with state. */
export const CharacterSvg = React.memo(function CharacterSvg({ character, accessory, small }: CharacterSvgProps) {
  const d = CHARACTER_DEFS[character];
  const f = d.face;
  return (
    <svg className="fav-svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false" data-face-tone={f.tone ?? 'feature'}>
      <circle className="fav-dots" cx={32} cy={32} r={29.5} strokeWidth={1.4} fill="none" strokeDasharray="1.4 3.6" strokeLinecap="round" />
      <ellipse className="fav-shadow" cx={32} cy={58.5} rx={12} ry={1.8} />
      <g className="fav-figure">
        <g className="fav-bob">
          {d.back}
          <g className="fav-body">{d.body}</g>
          <g transform={`translate(${f.x} ${f.y})`}>
            <g className="fav-face">
              <Eyes f={f} />
              <Brows f={f} />
              <Mouth f={f} />
            </g>
          </g>
          {d.front}
          {accessory && !small ? <Accessory kind={accessory} f={f} a={d.anchors} /> : null}
          <Hand a={d.anchors} />
        </g>
      </g>
      <Glyphs />
    </svg>
  );
});

/** Lightweight state overlay for custom uploaded artwork and gallery emblems: dotted ring + approval beacon + glyphs only. */
export const CustomOverlaySvg = React.memo(function CustomOverlaySvg() {
  return (
    <svg className="fav-svg fav-custom-overlay" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <circle className="fav-dots" cx={32} cy={32} r={29.5} strokeWidth={1.4} fill="none" strokeDasharray="1.4 3.6" strokeLinecap="round" />
      <Hand a={{ top: { x: 32, y: 9.5, w: 14 }, neck: { x: 32, y: 53.5, w: 13 }, chest: { x: 46, y: 46 }, hand: { x: 54, y: 17 } }} />
      <Glyphs />
    </svg>
  );
});
