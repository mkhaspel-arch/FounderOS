import * as React from 'react';
import { ErrorLine } from '@/components/ui/error-line';
import { SwatchGroup } from '@/components/ui/swatch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CustomAvatarArt, MAX_CUSTOM_AVATAR_BYTES, isValidCustomAvatar } from '@/lib/avatar-image';
import { cn } from '@/lib/utils';
import {
  ALL_GALLERY_ITEMS,
  AVATAR_GALLERY_PACKS,
  CSS_PALETTE,
  GALLERY_ACCENTS,
  LUXURY_ART,
  findGalleryItem,
  findLuxuryArtByUrl,
  type GalleryAccent,
  type GalleryItem,
  type GalleryPack,
  type GalleryPackId,
  type LuxuryGalleryItem,
  type ResolvedPalette,
  type VectorGalleryItem,
} from './avatar-gallery-data';

export {
  ALL_GALLERY_ITEMS,
  AVATAR_GALLERY_PACKS,
  CSS_PALETTE,
  GALLERY_ACCENTS,
  LUXURY_ART,
  findGalleryItem,
  findLuxuryArtByUrl,
  type GalleryAccent,
  type GalleryItem,
  type GalleryPack,
  type GalleryPackId,
  type LuxuryGalleryItem,
  type ResolvedPalette,
  type VectorGalleryItem,
};

/**
 * FounderOS 46-option avatar gallery UI and token-resolving canvas rasteriser.
 * Pure data lives in avatar-gallery-data.ts so workspace/ shares the exact same
 * catalog. Zero raw colour literals: all live rendering uses kit CSS tokens.
 */

export function buildGallerySvg(item: VectorGalleryItem, uid: string, palette: ResolvedPalette = CSS_PALETTE): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="256" height="256">${item.svg(uid, palette)}</svg>`;
}

type ChannelTriple = [number, number, number];

function probeColour(value: string, fallback: ChannelTriple): ChannelTriple {
  if (typeof document === 'undefined') return fallback;
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  const ctx = c.getContext('2d');
  if (!ctx) return fallback;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0] ?? fallback[0], d[1] ?? fallback[1], d[2] ?? fallback[2]];
}

function toHex(c: ChannelTriple): string {
  return '#' + c.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
}

function mixTriple(a: ChannelTriple, b: ChannelTriple, weightA: number): ChannelTriple {
  const w = weightA;
  const wb = 1 - w;
  return [a[0] * w + b[0] * wb, a[1] * w + b[1] * wb, a[2] * w + b[2] * wb];
}

function resolveThemePalette(accentToken: string): ResolvedPalette {
  const cs = getComputedStyle(document.documentElement);
  const read = (tok: string, fb: ChannelTriple): ChannelTriple => {
    const val = cs.getPropertyValue(tok).trim();
    return val ? probeColour(val, fb) : fb;
  };
  const core = read('--g-ink-inverse', [17, 17, 19]);
  const core2 = read('--gl-layer', [30, 32, 37]);
  const core3 = read('--g-track', [50, 53, 60]);
  const hi = read('--g-ink', [236, 242, 250]);
  const muted = read('--g-muted', [168, 178, 193]);
  const rim = read('--g-ring', [130, 140, 156]);
  const midShade = read('--g-dim', [115, 124, 139]);
  const accent = read(accentToken, [63, 181, 156]);
  return {
    core: toHex(core),
    core2: toHex(core2),
    core3: toHex(core3),
    hi: toHex(hi),
    muted: toHex(muted),
    rim: toHex(rim),
    midShade: toHex(midShade),
    accent: toHex(accent),
    accentSoft: toHex(mixTriple(accent, core, 0.24)),
    accentMid: toHex(mixTriple(accent, hi, 0.62)),
    accentDeep: toHex(mixTriple(accent, core, 0.42)),
  };
}

/** Rasterise a vector gallery mark into a circular 256x256 WebP/PNG data URL (<= 128 KB). */
export async function rasteriseGalleryMark(item: VectorGalleryItem, accentToken: string): Promise<string> {
  const palette = resolveThemePalette(accentToken);
  const markup = buildGallerySvg(item, `gal-${item.id}`, palette);
  const blobUrl = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
  try {
    const img = new Image(256, 256);
    img.src = blobUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render that gallery emblem.'));
    });
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This device could not prepare the emblem.');
    ctx.beginPath();
    ctx.arc(128, 128, 128, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(img, 0, 0, 256, 256);
    let out = canvas.toDataURL('image/webp', 0.9);
    if (!out.startsWith('data:image/webp;base64,')) out = canvas.toDataURL('image/png');
    if (out.length > MAX_CUSTOM_AVATAR_BYTES) out = canvas.toDataURL('image/jpeg', 0.85);
    if (!isValidCustomAvatar(out)) throw new Error('Rendered emblem exceeded the 128 KB limit.');
    return out;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export function GalleryMarkPreview({ item, accentToken, className }: { item: GalleryItem; accentToken: string; className?: string }) {
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  if (item.isLuxury) {
    return (
      <span className={cn('inline-flex size-10 flex-none overflow-hidden rounded-full bg-g-card-2 shadow-[var(--g-shadow-sm)]', className)}>
        <CustomAvatarArt src={item.dataUrl} />
      </span>
    );
  }
  const markup = item.svg(uid, CSS_PALETTE);
  return (
    <span
      className={cn('inline-flex size-10 flex-none overflow-hidden rounded-full shadow-[var(--g-shadow-sm)]', className)}
      style={{ ['--av-gal-accent' as string]: `var(${accentToken})` }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="size-full" dangerouslySetInnerHTML={{ __html: markup }} />
    </span>
  );
}

export type GalleryPaneProps = {
  selectedId: string | null;
  accentKey: string;
  onAccentChange: (accentKey: string) => void;
  onSelect: (item: GalleryItem, dataUrl: string) => void;
};

export function GalleryPane({ selectedId, accentKey, onAccentChange, onSelect }: GalleryPaneProps) {
  const [packId, setPackId] = React.useState<'all' | GalleryPackId>('all');
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');

  const accent = GALLERY_ACCENTS.find((a) => a.key === accentKey) ?? GALLERY_ACCENTS[1]!;
  const items = packId === 'all' ? ALL_GALLERY_ITEMS : (AVATAR_GALLERY_PACKS.find((p) => p.id === packId)?.items ?? ALL_GALLERY_ITEMS);

  const pickItem = React.useCallback(
    async (item: GalleryItem, tok: string) => {
      setError('');
      if (item.isLuxury) {
        onSelect(item, item.dataUrl);
        return;
      }
      setBusyId(item.id);
      try {
        const encoded = await rasteriseGalleryMark(item, tok);
        onSelect(item, encoded);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not prepare that emblem.');
      } finally {
        setBusyId(null);
      }
    },
    [onSelect],
  );

  const handleAccentChange = React.useCallback(
    (nextKey: string) => {
      onAccentChange(nextKey);
      const nextAccent = GALLERY_ACCENTS.find((a) => a.key === nextKey);
      const cur = findGalleryItem(selectedId);
      if (nextAccent && cur && !cur.isLuxury) {
        void pickItem(cur, nextAccent.token);
      }
    },
    [onAccentChange, pickItem, selectedId],
  );

  return (
    <div className="flex flex-col gap-3" data-testid="avatar-gallery-pane">
      <div className="flex flex-col gap-2">
        <ToggleGroup
          variant="chips"
          size="sm"
          aria-label="Gallery style pack"
          value={[packId]}
          onValueChange={(v) => {
            const next = (v as string[])[0] as 'all' | GalleryPackId | undefined;
            if (next) setPackId(next);
          }}
          data-testid="avatar-gallery-packs"
        >
          <ToggleGroupItem value="all">All ({ALL_GALLERY_ITEMS.length})</ToggleGroupItem>
          {AVATAR_GALLERY_PACKS.map((p) => (
            <ToggleGroupItem key={p.id} value={p.id}>
              {p.shortName} ({p.items.length})
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {packId !== 'luxury' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap text-g-muted" id="avatar-gallery-accent-label">
            Accent
          </span>
          <SwatchGroup
            size="sm"
            aria-labelledby="avatar-gallery-accent-label"
            value={accent.key}
            onValueChange={(v) => handleAccentChange(String(v))}
            options={GALLERY_ACCENTS.map((a) => ({ value: a.key, color: `var(${a.token})`, label: a.name }))}
            data-testid="avatar-gallery-accents"
          />
        </div>
      ) : null}

      <div
        className="grid max-h-[260px] grid-cols-3 gap-2 overflow-y-auto p-0.5 sm:grid-cols-4"
        data-testid="avatar-gallery-grid"
      >
        {items.map((item) => {
          const active = selectedId === item.id;
          const busy = busyId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={busy}
              aria-pressed={active}
              aria-label={item.name}
              title={item.desc}
              data-gallery-id={item.id}
              onClick={() => void pickItem(item, accent.token)}
              className={cn(
                'flex flex-col items-center gap-1.5 rounded-panel border border-g-line bg-g-well p-2.5 text-center outline-none glass-transition hover:border-g-ring hover:bg-g-card-2 focus-visible:glass-focus',
                active && 'border-g-accent bg-g-card-2 ring-1 ring-g-accent',
              )}
            >
              <GalleryMarkPreview item={item} accentToken={accent.token} />
              <span className="line-clamp-1 text-cap text-g-ink">{item.name}</span>
            </button>
          );
        })}
      </div>

      {error ? <ErrorLine live>{error}</ErrorLine> : null}
    </div>
  );
}
