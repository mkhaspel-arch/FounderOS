import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { findGalleryItem } from '../../../../web/src/lib/avatar-gallery-data';
import { CONDUCTOR_ID, type AgentAvatar } from '../../shared/org';
import { agentAvatars, isSafeAvatarDataUrl, resolveDesktopPalette } from './agent-avatars';

type Props = {
  id: string;
  size?: number;
  running?: boolean;
  moving?: boolean;
  selected?: boolean;
  sales?: boolean;
  customImage?: string | null;
  avatar?: AgentAvatar | null;
};

const shapes = [
  { name: 'drop', path: 'M50 6L84 48C90 70 74 92 50 92C26 92 10 70 16 48Z' },
  { name: 'pebble', path: 'M50 6a44 44 0 1 0 .1 0Z' },
  { name: 'facet', path: 'M31 8H69L92 31V69L69 92H31L8 69V31Z' },
  { name: 'bloom', path: 'M50 6L88 28V72L50 94L12 72V28Z' },
] as const;

const CATALOG_PALETTES: Record<string, string> = {
  'cat-7': '#eab308',
  'cat-8': '#22d3ee',
  'cat-9': '#fb7185',
  'cat-10': '#4ade80',
  'cat-11': '#fb923c',
};

const CATALOG_KEYS = new Set([
  'pip', 'juno', 'bolt', 'fern', 'moss', 'nova',
  'kit', 'drift', 'orbit', 'quill', 'ember', 'tock',
]);

const ACCESSORY_KEYS = new Set(['headset', 'glasses', 'cap', 'scarf', 'badge']);
const TORUS_ANGLES = [0, 30, 60, 90, 120, 150];
const CLOCK_ANGLES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
const M = { strokeLinecap: 'square', strokeLinejoin: 'miter', fill: 'none' } as const;

export function gaze(dx: number, dy: number, size: number) {
  const length = Math.hypot(dx, dy, size || 1);
  return [Math.round(12 * dx / length), Math.round(12 * dy / length)];
}

function CatalogAccessory({ kind, accent }: { kind: string; accent: string }) {
  const hi = '#eef3fb';
  const ks = 'color-mix(in srgb, ' + accent + ' 55%, white)';
  switch (kind) {
    case 'headset': {
      const r = 27.5;
      return (
        <g data-accessory="headset">
          <path stroke={accent} d={`M${32 - r} 32 A${r} ${r} 0 0 1 ${32 + r} 32`} strokeWidth={1.4} {...M} />
          <path fill={hi} d={`M${32 - r} 28.8 L${32 - r + 2.6} 32 L${32 - r} 35.2 L${32 - r - 2.6} 32 Z`} />
          <path fill={hi} d={`M${32 + r} 28.8 L${32 + r + 2.6} 32 L${32 + r} 35.2 L${32 + r - 2.6} 32 Z`} />
          <path stroke={accent} d={`M32 ${32 - r - 2.4} L32 ${32 - r + 1.4}`} strokeWidth={1.3} {...M} />
        </g>
      );
    }
    case 'glasses': {
      const r = 13.5;
      return (
        <g data-accessory="glasses">
          <circle stroke={hi} strokeOpacity=".82" cx={32} cy={32} r={r} strokeWidth={1.05} fill="none" />
          <path
            stroke={hi}
            strokeOpacity=".82"
            d={`M32 ${32 - r - 2.5} L32 ${32 - r + 2} M32 ${32 + r - 2} L32 ${32 + r + 2.5} M${32 - r - 2.5} 32 L${32 - r + 2} 32 M${32 + r - 2} 32 L${32 + r + 2.5} 32`}
            strokeWidth={1.1}
            {...M}
          />
        </g>
      );
    }
    case 'cap': {
      const w = 12.32;
      const y = 9.5;
      return (
        <g data-accessory="cap">
          <path fill={hi} d={`M${32 - w} ${y + 1.5} L${32 - w * 0.65} ${y - 4.2} L${32 - w * 0.25} ${y - 0.5} L32 ${y - 7} L${32 + w * 0.25} ${y - 0.5} L${32 + w * 0.65} ${y - 4.2} L${32 + w} ${y + 1.5} Z`} />
          <path stroke={ks} d={`M${32 - w + 1.5} ${y} L${32 + w - 1.5} ${y}`} strokeWidth={1} {...M} />
        </g>
      );
    }
    case 'scarf': {
      const w = 15.5;
      const y = 53.5;
      return (
        <g data-accessory="scarf">
          <path fill={hi} d={`M${32 - w} ${y - 1.5} L32 ${y + 4.8} L${32 + w} ${y - 1.5} L${32 + w - 2.2} ${y - 4.2} L32 ${y + 1} L${32 - w + 2.2} ${y - 4.2} Z`} />
          <path stroke={ks} d={`M${32 - w * 0.58} ${y - 0.8} L32 ${y + 2.9} L${32 + w * 0.58} ${y - 0.8}`} strokeWidth={1} {...M} />
        </g>
      );
    }
    case 'badge':
      return (
        <g data-accessory="badge" transform="translate(46 46)">
          <path fill={hi} stroke={ks} d="M0 -4.8 L1.5 -1.5 L4.8 0 L1.5 1.5 L0 4.8 L-1.5 1.5 L-4.8 0 L-1.5 -1.5 Z" strokeWidth={0.9} />
          <path fill="#090c14" d="M0 -1.3 L1.3 0 L0 1.3 L-1.3 0 Z" />
        </g>
      );
    default:
      return null;
  }
}

function CatalogSigil({
  character,
  accessory,
  accent,
  small,
  gazeRef,
  tracking,
}: {
  character: string;
  accessory?: string | null;
  accent: string;
  small: boolean;
  gazeRef: React.RefObject<SVGGElement | null>;
  tracking: boolean;
}) {
  const hi = 'color-mix(in srgb, ' + accent + ' 55%, white)';
  const soft = 'color-mix(in srgb, ' + accent + ' 20%, transparent)';
  const light = '#eef3fb';
  const showAcc = !small && !!accessory && ACCESSORY_KEYS.has(accessory);

  let back: ReactNode = null;
  let body: ReactNode = null;
  let front: ReactNode = null;

  switch (character) {
    case 'pip':
      back = <path fill={light} d="M32 2.5 L34.8 5.5 L32 8.5 L29.2 5.5 Z" />;
      body = <>
        <circle stroke={accent} cx={32} cy={32} r={17.5} strokeWidth={1.2} fill="none" />
        <path stroke={hi} d="M32 14.5 L47.2 40.8 L16.8 40.8 Z" strokeWidth={1.3} {...M} />
        <circle stroke={accent} cx={32} cy={32} r={8.8} strokeWidth={0.95} fill={soft} />
        <path stroke={accent} d="M14.5 32 L19.5 32 M44.5 32 L49.5 32" strokeWidth={1.1} {...M} />
      </>;
      break;
    case 'juno':
      body = <>
        <path stroke={accent} strokeOpacity=".75" d="M32 11 L53 32 L32 53 L11 32 Z" strokeWidth={1.05} {...M} />
        <circle stroke={accent} cx={25} cy={32} r={11.5} strokeWidth={1.2} fill={soft} />
        <circle stroke={accent} cx={39} cy={32} r={11.5} strokeWidth={1.2} fill={soft} />
        <path stroke={hi} d="M32 19 Q38.5 24.5 38.5 32 Q38.5 39.5 32 45 Q25.5 39.5 25.5 32 Q25.5 24.5 32 19 Z" strokeWidth={1.05} fill="none" />
      </>;
      break;
    case 'bolt':
      body = <>
        <rect stroke={accent} x={17} y={17} width={30} height={30} strokeWidth={1.2} fill="none" />
        <rect stroke={hi} x={23.5} y={23.5} width={17} height={17} strokeWidth={1.05} fill={soft} />
        <path stroke={accent} d="M17 17 L23.5 23.5 M47 17 L40.5 23.5 M17 47 L23.5 40.5 M47 47 L40.5 40.5" strokeWidth={1.05} {...M} />
        <path fill={light} d="M17 15.2 L18.8 17 L17 18.8 L15.2 17 Z M47 15.2 L48.8 17 L47 18.8 L45.2 17 Z M17 45.2 L18.8 47 L17 48.8 L15.2 47 Z M47 45.2 L48.8 47 L47 48.8 L45.2 47 Z" />
      </>;
      break;
    case 'fern':
      back = <path stroke={hi} d="M27.5 7 L32 3.2 L36.5 7" strokeWidth={1.25} {...M} />;
      body = <>
        <path stroke={hi} strokeOpacity=".75" d="M32 13 L48.5 22.5 L48.5 41.5 L32 51 L15.5 41.5 L15.5 22.5 Z" strokeWidth={1.05} {...M} />
        <circle stroke={accent} cx={32} cy={23.5} r={8.5} strokeWidth={0.95} fill="none" />
        <circle stroke={accent} cx={39.4} cy={27.7} r={8.5} strokeWidth={0.95} fill="none" />
        <circle stroke={accent} cx={39.4} cy={36.3} r={8.5} strokeWidth={0.95} fill="none" />
        <circle stroke={accent} cx={32} cy={40.5} r={8.5} strokeWidth={0.95} fill="none" />
        <circle stroke={accent} cx={24.6} cy={36.3} r={8.5} strokeWidth={0.95} fill="none" />
        <circle stroke={accent} cx={24.6} cy={27.7} r={8.5} strokeWidth={0.95} fill="none" />
      </>;
      break;
    case 'moss':
      body = <>
        {TORUS_ANGLES.map((deg) => (
          <ellipse
            key={deg}
            stroke={deg % 60 === 0 ? accent : hi}
            cx={32}
            cy={32}
            rx={18.5}
            ry={7.5}
            transform={`rotate(${deg} 32 32)`}
            strokeWidth={0.95}
            fill="none"
            opacity={deg % 60 === 0 ? 0.95 : 0.65}
          />
        ))}
        <circle fill={accent} cx={32} cy={32} r={5.2} opacity={0.32} />
      </>;
      break;
    case 'nova':
      body = <>
        <path stroke={accent} d="M32 11.5 L49.8 42.3 L14.2 42.3 Z" strokeWidth={1.25} {...M} fill={soft} />
        <path stroke={hi} d="M32 52.5 L14.2 21.7 L49.8 21.7 Z" strokeWidth={1.25} {...M} />
        <path stroke={accent} strokeOpacity=".7" d="M32 11.5 L32 52.5 M14.2 21.7 L49.8 42.3 M49.8 21.7 L14.2 42.3" strokeWidth={0.75} {...M} />
        <path fill="#090c14" stroke={accent} d="M32 23.5 L39.4 27.8 L39.4 36.2 L32 40.5 L24.6 36.2 L24.6 27.8 Z" strokeWidth={1.05} />
      </>;
      break;
    case 'kit':
      body = <>
        <path stroke={accent} d="M32 11 L48 21 L48 43 L32 53 L16 43 L16 21 Z" strokeWidth={1.25} {...M} />
        <path fill={accent} d="M32 11 L48 21 L32 32 L16 21 Z" opacity={0.24} />
        <path stroke={hi} d="M32 11 L32 53 M16 21 L32 32 L48 21 M16 43 L32 32 L48 43" strokeWidth={1} {...M} />
        <path stroke={accent} d="M32 18 L40 32 L32 46 L24 32 Z" strokeWidth={1.05} {...M} />
      </>;
      break;
    case 'drift':
      back = <path stroke={hi} strokeOpacity=".7" d="M10.5 22 A24 24 0 0 0 10.5 42 M53.5 22 A24 24 0 0 1 53.5 42" strokeWidth={1.25} {...M} />;
      body = <>
        <path stroke={accent} d="M19 25 L32 14 L45 25" strokeWidth={1.35} {...M} />
        <path stroke={hi} d="M17 32 L32 20 L47 32" strokeWidth={1.2} {...M} />
        <path stroke={accent} d="M19 39 L32 50 L45 39" strokeWidth={1.35} {...M} />
        <path stroke={hi} d="M17 32 L32 44 L47 32" strokeWidth={1.2} {...M} />
      </>;
      break;
    case 'orbit':
      back = (
        <g transform="rotate(-18 32 32)">
          <ellipse stroke={hi} strokeOpacity=".82" cx={32} cy={32} rx={29} ry={9.2} strokeWidth={1.6} fill="none" />
          <path fill={light} d="M3 32 L5.5 29.5 L8 32 L5.5 34.5 Z M56 32 L58.5 29.5 L61 32 L58.5 34.5 Z" />
        </g>
      );
      body = <>
        <circle stroke={accent} cx={32} cy={32} r={16.5} strokeWidth={1.2} fill={soft} />
        <ellipse stroke={hi} cx={32} cy={32} rx={7.5} ry={16.5} strokeWidth={1} fill="none" />
        <ellipse stroke={accent} cx={32} cy={32} rx={16.5} ry={6.8} strokeWidth={0.95} fill="none" />
      </>;
      front = (
        <g transform="rotate(-18 32 32)">
          <path stroke={hi} d="M3 32 A29 9.2 0 0 0 61 32" strokeWidth={1.6} {...M} />
        </g>
      );
      break;
    case 'quill':
      back = <path fill={light} d="M32 2 L35.2 6.5 L32 9.2 L28.8 6.5 Z" />;
      body = <>
        <path stroke={accent} d="M32 10.5 L45 32 L32 53.5 L19 32 Z" strokeWidth={1.3} {...M} />
        <path fill={accent} d="M32 10.5 L45 32 L32 53.5 Z" opacity={0.24} />
        <path stroke={hi} d="M13 32 L51 32 M32 10.5 L32 53.5" strokeWidth={1} {...M} />
        <path stroke={accent} d="M22.5 22 L41.5 22 M22.5 42 L41.5 42" strokeWidth={1.05} {...M} />
      </>;
      break;
    case 'ember':
      back = <path fill={light} d="M32 2.5 L34.8 6 L32 9 L29.2 6 Z" />;
      body = <>
        <path stroke={accent} d="M32 12 L50 45.5 L14 45.5 Z" strokeWidth={1.35} {...M} fill={soft} />
        <path stroke={hi} d="M32 18.5 L44.5 41.5 L19.5 41.5 Z" strokeWidth={1.05} {...M} />
        <path stroke={accent} d="M20.5 31.5 L43.5 31.5" strokeWidth={1.15} {...M} />
        <path stroke={hi} strokeOpacity=".75" d="M16 49 L48 49" strokeWidth={1.15} {...M} />
      </>;
      break;
    case 'tock':
      body = <>
        <circle stroke={hi} strokeOpacity=".72" cx={32} cy={32} r={18.5} strokeWidth={1} fill="none" />
        {CLOCK_ANGLES.map((deg) => (
          <line
            key={deg}
            stroke={deg % 90 === 0 ? hi : accent}
            x1={32}
            y1={deg % 90 === 0 ? 11.5 : 14}
            x2={32}
            y2={deg % 90 === 0 ? 19.5 : 17.5}
            transform={`rotate(${deg} 32 32)`}
            strokeWidth={deg % 90 === 0 ? 1.5 : 1.05}
            strokeLinecap="square"
          />
        ))}
        <circle stroke={accent} cx={32} cy={32} r={10.5} strokeWidth={1} fill={soft} />
        <path stroke={hi} d="M32 32 L41 21" strokeWidth={1.4} {...M} />
      </>;
      break;
    default:
      return null;
  }

  return (
    <g data-catalog-sigil={character} transform="translate(8 8) scale(1.3125)">
      {back}
      <circle fill="#0b0e17" stroke={accent} strokeOpacity=".6" cx={32} cy={32} r={24.5} strokeWidth={1.2} />
      <circle stroke={hi} strokeOpacity=".35" cx={32} cy={32} r={21.5} strokeWidth={0.65} fill="none" />
      {body}
      <g ref={gazeRef} data-conductor-gaze={tracking || undefined}>
        <path fill={light} d="M32 29.3 L34.7 32 L32 34.7 L29.3 32 Z" />
      </g>
      <path fill={hi} opacity=".82" d="M32 8.7 L33.8 10.5 L32 12.3 L30.2 10.5 Z M32 51.7 L33.8 53.5 L32 55.3 L30.2 53.5 Z" />
      {front}
      {showAcc && <CatalogAccessory kind={accessory!} accent={accent} />}
    </g>
  );
}

function AgentSigil({ index }: { index: number }): ReactNode {
  const hi = 'color-mix(in srgb, currentColor 55%, white)';
  const soft = 'color-mix(in srgb, currentColor 18%, transparent)';
  const core = '#f4f7ff';
  switch (index % 8) {
    case 0: // Vesica
      return <>
        <circle cx="41" cy="50" r="16" fill={soft} stroke={hi} strokeWidth="1.9" />
        <circle cx="59" cy="50" r="16" fill={soft} stroke={hi} strokeWidth="1.9" />
        <path d="M50 36L56 50L50 64L44 50Z" fill="none" stroke={core} strokeWidth="1.2" strokeOpacity=".75" />
        <circle cx="50" cy="50" r="3" fill={core} />
      </>;
    case 1: // Merkaba
      return <>
        <path d="M50 28L70 62H30Z" fill={soft} stroke={hi} strokeWidth="2" strokeLinejoin="round" />
        <path d="M50 72L30 38H70Z" fill="none" stroke={hi} strokeWidth="1.8" strokeOpacity=".82" strokeLinejoin="round" />
        <circle cx="50" cy="50" r="3.2" fill={core} />
      </>;
    case 2: // Tesseract
      return <>
        <path d="M50 24L76 50L50 76L24 50Z" fill="none" stroke={hi} strokeWidth="1.8" strokeLinejoin="round" />
        <rect x="39" y="39" width="22" height="22" fill={soft} stroke={hi} strokeWidth="1.7" />
        <path d="M50 24L39 39M76 50L61 39M50 76L61 61M24 50L39 61" stroke={hi} strokeWidth="1.15" strokeOpacity=".7" />
        <circle cx="50" cy="50" r="3" fill={core} />
      </>;
    case 3: // Astrolabe
      return <>
        <circle cx="50" cy="50" r="20" fill="none" stroke={hi} strokeWidth="1.8" />
        <ellipse cx="50" cy="50" rx="20" ry="7.5" transform="rotate(-30 50 50)" fill={soft} stroke={hi} strokeWidth="1.6" />
        <path d="M35 65L65 35" stroke={hi} strokeWidth="1.35" strokeOpacity=".8" strokeLinecap="round" />
        <circle cx="50" cy="50" r="3.5" fill={core} />
      </>;
    case 4: // Prism
      return <>
        <path d="M50 27L72 67H28Z" fill={soft} stroke={hi} strokeWidth="2" strokeLinejoin="round" />
        <path d="M50 27V54L72 67M50 54L28 67" fill="none" stroke={hi} strokeWidth="1.5" strokeOpacity=".78" strokeLinejoin="round" />
        <circle cx="50" cy="54" r="3.2" fill={core} />
      </>;
    case 5: // Hex Core
      return <>
        <path d="M50 27L70 38.5V61.5L50 73L30 61.5V38.5Z" fill="none" stroke={hi} strokeWidth="1.9" strokeLinejoin="round" />
        <path d="M50 38L60 44V56L50 62L40 56V44Z" fill={soft} stroke={hi} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M50 27V38M70 61.5L60 56M30 61.5L40 56" stroke={hi} strokeWidth="1.25" strokeOpacity=".75" />
        <circle cx="50" cy="50" r="3" fill={core} />
      </>;
    case 6: // Chronos
      return <>
        <circle cx="50" cy="50" r="21" fill="none" stroke={hi} strokeWidth="1.5" strokeOpacity=".6" />
        <path d="M35 33H65L50 50Z" fill={soft} stroke={hi} strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M35 67H65L50 50Z" fill={soft} stroke={hi} strokeWidth="1.8" strokeLinejoin="round" />
        <circle cx="50" cy="50" r="3.2" fill={core} />
      </>;
    default: // Trigon
      return <>
        <circle cx="50" cy="39" r="10.5" fill={soft} stroke={hi} strokeWidth="1.65" />
        <circle cx="40.5" cy="55.5" r="10.5" fill={soft} stroke={hi} strokeWidth="1.65" />
        <circle cx="59.5" cy="55.5" r="10.5" fill={soft} stroke={hi} strokeWidth="1.65" />
        <circle cx="50" cy="50" r="3.2" fill={core} />
      </>;
  }
}

export function GlassAgent({ id, size = 32, running, moving, selected, sales, customImage, avatar }: Props) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const override = useSyncExternalStore(
    agentAvatars.subscribe,
    () => agentAvatars.getState().entries[id],
    () => agentAvatars.getState().entries[id],
  );
  const serverAvatar = useSyncExternalStore(
    agentAvatars.subscribe,
    () => agentAvatars.getState().server[id],
    () => agentAvatars.getState().server[id],
  );
  const animate = running && moving;
  // Keep each mark consistent across the sidebar, board and map.
  let hash = 0;
  for (const letter of id) hash = (31 * hash + letter.charCodeAt(0)) >>> 0;
  const conductor = id === CONDUCTOR_ID;
  const tracking = conductor && size >= 40 && !!moving;
  const eyes = useRef<SVGGElement>(null);
  useEffect(() => {
    const pupil = eyes.current;
    const face = pupil?.ownerSVGElement;
    if (!tracking || !pupil || !face) return;
    let pending = 0;
    const reset = () => {
      cancelAnimationFrame(pending);
      pupil.removeAttribute('transform');
    };
    const follow = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || document.hidden) return;
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        const { x, y, width, height } = face.getBoundingClientRect();
        if (!width) return;
        const [dx, dy] = gaze(e.clientX - x - width / 2, e.clientY - y - height / 2, width);
        pupil.setAttribute('transform', 'translate(' + dx + ' ' + dy + ')');
      });
    };
    window.addEventListener('pointermove', follow, true);
    document.documentElement.addEventListener('pointerleave', reset);
    return () => {
      window.removeEventListener('pointermove', follow, true);
      document.documentElement.removeEventListener('pointerleave', reset);
      reset();
    };
  }, [tracking]);

  const resolvedAvatar = avatar ?? serverAvatar ?? null;
  const resolvedCustomImage = customImage ?? resolvedAvatar?.custom_image ?? null;
  const shape = shapes[conductor ? 1 : sales ? 0 : (hash >>> 3) % shapes.length]!;
  const catalogPalette = resolvedAvatar?.palette ? CATALOG_PALETTES[resolvedAvatar.palette] : undefined;
  const color = conductor ? '#9fc6ff' : sales ? '#8b5cf6' : `var(--g-series-${1 + hash % 8})`;
  const rimColor = conductor ? '#9fc6ff' : 'currentColor';

  let rasterSrc: string | null = null;
  let vectorMarkup: string | null = null;
  if (override?.kind === 'image' && isSafeAvatarDataUrl(override.src)) {
    rasterSrc = override.src;
  } else if (override?.kind === 'gallery') {
    const item = findGalleryItem(override.id);
    if (item) {
      if (item.isLuxury) {
        if (isSafeAvatarDataUrl(item.dataUrl)) rasterSrc = item.dataUrl;
      } else {
        vectorMarkup = item.svg(`${uid}-g`, resolveDesktopPalette(override.accent));
      }
    }
  }
  if (!rasterSrc && !vectorMarkup && isSafeAvatarDataUrl(resolvedCustomImage)) {
    rasterSrc = resolvedCustomImage;
  }
  const hasCustomArt = !!(rasterSrc || vectorMarkup);
  const catalogKey =
    !hasCustomArt && resolvedAvatar?.character && CATALOG_KEYS.has(resolvedAvatar.character)
      ? resolvedAvatar.character
      : null;
  const activeColor = catalogKey && catalogPalette ? catalogPalette : color;
  const activeRim = catalogKey && catalogPalette ? catalogPalette : rimColor;

  return <svg data-glass-agent={id} aria-hidden="true" width={size} height={size} viewBox="0 0 100 100"
    data-running={running || undefined} data-moving={animate || undefined} data-agent-shape={shape.name}
    className="pointer-events-none shrink-0" style={{ color: activeColor }}>
    <defs>
      <clipPath id={`${uid}-clip`}>
        <path d={shape.path} />
      </clipPath>
      <radialGradient id={`${uid}-body`} cx=".32" cy=".24" r=".78">
        <stop stopColor={conductor && !catalogKey ? '#1c202c' : 'color-mix(in srgb, currentColor 24%, #151924)'} />
        <stop offset=".55" stopColor={conductor && !catalogKey ? '#0b0d14' : 'color-mix(in srgb, currentColor 11%, #090c14)'} />
        <stop offset="1" stopColor={conductor && !catalogKey ? '#05060a' : '#05060b'} />
      </radialGradient>
    </defs>
    {selected && <circle cx="50" cy="50" r="48" fill="none" stroke="var(--g-ink)" strokeWidth="3" />}
    <g className={animate ? 'motion-safe:animate-[gl-rise-sm_1.4s_ease-in-out_infinite_alternate]' : undefined}>
      {hasCustomArt ? (
        <>
          <path d={shape.path} fill={`url(#${uid}-body)`} />
          {rasterSrc ? (
            <image
              href={rasterSrc}
              x="6"
              y="6"
              width="88"
              height="88"
              preserveAspectRatio="xMidYMid slice"
              clipPath={`url(#${uid}-clip)`}
            />
          ) : (
            <g
              clipPath={`url(#${uid}-clip)`}
              transform="translate(6 6) scale(1.375)"
              dangerouslySetInnerHTML={{ __html: vectorMarkup! }}
            />
          )}
          <path d={shape.path} fill="none" stroke={rimColor} strokeOpacity=".55" strokeWidth="1.8" />
          <path d="M24 26Q50 12 76 26" fill="none" stroke="white" strokeOpacity=".22" strokeWidth="1.5" strokeLinecap="round" />
          {conductor && (
            <g ref={eyes} data-conductor-gaze={tracking || undefined}>
              {tracking && <>
                <circle cx="50" cy="50" r="9" fill="none" stroke="#dce9ff" strokeOpacity=".85" strokeWidth="1.5" />
                <circle cx="50" cy="50" r="2.2" fill="#f0f6ff" />
              </>}
            </g>
          )}
        </>
      ) : catalogKey ? (
        <>
          <path d={shape.path} fill={`url(#${uid}-body)`} />
          <path d={shape.path} fill="none" stroke={activeRim} strokeOpacity=".55" strokeWidth="1.8" />
          <path d="M24 26Q50 12 76 26" fill="none" stroke="white" strokeOpacity=".22" strokeWidth="1.5" strokeLinecap="round" />
          <CatalogSigil
            character={catalogKey}
            accessory={resolvedAvatar?.accessory}
            accent={catalogPalette ?? (conductor ? '#9fc6ff' : '#22d3ee')}
            small={size < 32}
            gazeRef={eyes}
            tracking={tracking}
          />
        </>
      ) : (
        <>
          <path d={shape.path} fill={`url(#${uid}-body)`} />
          <path d={shape.path} fill="none" stroke={rimColor} strokeOpacity=".55" strokeWidth="1.8" />
          <path d="M24 26Q50 12 76 26" fill="none" stroke="white" strokeOpacity=".22" strokeWidth="1.5" strokeLinecap="round" />
          {conductor ? (
            <>
              <circle cx="50" cy="50" r="35" fill="none" stroke="#9fc6ff" strokeOpacity=".28" strokeWidth="1.1" />
              <path d="M50 11v6M50 83v6M11 50h6M83 50h6" stroke="#9fc6ff" strokeOpacity=".42" strokeWidth="1.4" strokeLinecap="round" />
              <ellipse cx="50" cy="50" rx="31" ry="12" transform="rotate(-24 50 50)" fill="none" stroke="#9fc6ff" strokeOpacity=".26" strokeWidth="1.1" />
              <g ref={eyes} data-conductor-gaze={tracking || undefined}>
                <circle cx="50" cy="50" r="15.5" fill="none" stroke="#dce9ff" strokeWidth="2" />
                <path d="M50 37L63 50L50 63L37 50Z" fill="rgba(159,198,255,0.14)" stroke="#9fc6ff" strokeWidth="1.75" strokeLinejoin="round" />
                <circle cx="50" cy="50" r="4.5" fill="#f0f6ff" />
              </g>
            </>
          ) : (
            <g ref={eyes}>
              <AgentSigil index={hash} />
            </g>
          )}
        </>
      )}
    </g>
    {running && <circle cx="82" cy="78" r="10" fill="var(--g-ok)" stroke="var(--g-bg)" strokeWidth="4" />}
  </svg>;
}
