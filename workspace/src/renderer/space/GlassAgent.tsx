import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { findGalleryItem } from '../../../../web/src/lib/avatar-gallery-data';
import { CONDUCTOR_ID } from '../../shared/org';
import { agentAvatars, isSafeAvatarDataUrl, resolveDesktopPalette } from './agent-avatars';

type Props = {
  id: string;
  size?: number;
  running?: boolean;
  moving?: boolean;
  selected?: boolean;
  sales?: boolean;
  customImage?: string | null;
};

const shapes = [
  { name: 'drop', path: 'M50 6L84 48C90 70 74 92 50 92C26 92 10 70 16 48Z' },
  { name: 'pebble', path: 'M50 6a44 44 0 1 0 .1 0Z' },
  { name: 'facet', path: 'M31 8H69L92 31V69L69 92H31L8 69V31Z' },
  { name: 'bloom', path: 'M50 6L88 28V72L50 94L12 72V28Z' },
] as const;

export function gaze(dx: number, dy: number, size: number) {
  const length = Math.hypot(dx, dy, size || 1);
  return [Math.round(12 * dx / length), Math.round(12 * dy / length)];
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

export function GlassAgent({ id, size = 32, running, moving, selected, sales, customImage }: Props) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const override = useSyncExternalStore(
    agentAvatars.subscribe,
    () => agentAvatars.getState().entries[id],
    () => agentAvatars.getState().entries[id],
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

  const shape = shapes[conductor ? 1 : sales ? 0 : (hash >>> 3) % shapes.length]!;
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
  if (!rasterSrc && !vectorMarkup && isSafeAvatarDataUrl(customImage)) {
    rasterSrc = customImage;
  }
  const hasCustomArt = !!(rasterSrc || vectorMarkup);

  return <svg data-glass-agent={id} aria-hidden="true" width={size} height={size} viewBox="0 0 100 100"
    data-running={running || undefined} data-moving={animate || undefined} data-agent-shape={shape.name}
    className="pointer-events-none shrink-0" style={{ color }}>
    <defs>
      <clipPath id={`${uid}-clip`}>
        <path d={shape.path} />
      </clipPath>
      <radialGradient id={`${uid}-body`} cx=".32" cy=".24" r=".78">
        <stop stopColor={conductor ? '#1c202c' : 'color-mix(in srgb, currentColor 24%, #151924)'} />
        <stop offset=".55" stopColor={conductor ? '#0b0d14' : 'color-mix(in srgb, currentColor 11%, #090c14)'} />
        <stop offset="1" stopColor={conductor ? '#05060a' : '#05060b'} />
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
