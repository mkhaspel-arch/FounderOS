import { RotateCcw, Upload } from 'lucide-react';
import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '@/lib/utils';
import {
  ALL_GALLERY_ITEMS,
  AVATAR_GALLERY_PACKS,
  findGalleryItem,
  type GalleryItem,
  type GalleryPackId,
} from '../../../../web/src/lib/avatar-gallery-data';
import { founderos } from '../api';
import {
  DESKTOP_AVATAR_ACCEPT,
  DESKTOP_AVATAR_ACCENTS,
  agentAvatars,
  prepareDesktopAvatarImage,
  rasterizeDesktopGalleryMark,
  resolveDesktopPalette,
} from './agent-avatars';

const chip = 'glass-row glass-transition inline-flex shrink-0 items-center justify-center rounded-pill px-2 py-1 text-faint text-g-muted hover:glass-row-hover hover:text-g-ink focus-visible:glass-focus';

function ItemThumb({ item, accentKey, uid }: { item: GalleryItem; accentKey: string; uid: string }) {
  if (item.isLuxury) {
    return (
      <img
        src={item.dataUrl}
        alt=""
        draggable={false}
        className="size-9 rounded-full object-cover"
      />
    );
  }
  const palette = resolveDesktopPalette(accentKey);
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 64 64"
      className="size-9 rounded-full"
      dangerouslySetInnerHTML={{ __html: item.svg(`${uid}-${item.id}`, palette) }}
    />
  );
}

export function DesktopAvatarPicker({
  agentId,
  agentName,
  onDone,
  onSaved,
}: {
  agentId: string;
  agentName: string;
  onDone?: () => void;
  onSaved?: () => void;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const override = useSyncExternalStore(
    agentAvatars.subscribe,
    () => agentAvatars.getState().entries[agentId],
    () => agentAvatars.getState().entries[agentId],
  );
  const serverAvatar = useSyncExternalStore(
    agentAvatars.subscribe,
    () => agentAvatars.getState().server[agentId],
    () => agentAvatars.getState().server[agentId],
  );
  const unsaved = useSyncExternalStore(
    agentAvatars.subscribe,
    () => agentAvatars.getState().unsaved,
    () => agentAvatars.getState().unsaved,
  );
  const [pack, setPack] = useState<'all' | GalleryPackId>('all');
  const [accentKey, setAccentKey] = useState(() =>
    override?.kind === 'gallery' && override.accent ? override.accent : 'cat-8',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const items = pack === 'all'
    ? ALL_GALLERY_ITEMS
    : (AVATAR_GALLERY_PACKS.find(p => p.id === pack)?.items ?? ALL_GALLERY_ITEMS);

  const selectedGalleryId = override?.kind === 'gallery' ? override.id : null;
  const canReset = !!override || !!serverAvatar?.custom_image;

  async function syncCustomImage(src: string) {
    if (typeof founderos.saveAgentAvatar !== 'function') return;
    setBusy(true);
    try {
      const res = await founderos.saveAgentAvatar({ agentId, customImage: src });
      if (res.ok) {
        const prev = agentAvatars.getState().server[agentId];
        agentAvatars.getState().reset(agentId);
        agentAvatars.getState().setServer(agentId, { ...prev, custom_image: src });
        onSaved?.();
      }
    } catch {
      // Keep the local override when the backend is unavailable.
    } finally {
      setBusy(false);
    }
  }

  async function chooseGallery(item: GalleryItem) {
    setError('');
    if (item.isLuxury) {
      agentAvatars.getState().set(agentId, { kind: 'gallery', id: item.id });
    } else {
      agentAvatars.getState().set(agentId, { kind: 'gallery', id: item.id, accent: accentKey });
    }
    if (typeof founderos.saveAgentAvatar !== 'function') return;
    try {
      setBusy(true);
      const src = await rasterizeDesktopGalleryMark(item, accentKey);
      const res = await founderos.saveAgentAvatar({ agentId, customImage: src });
      if (res.ok) {
        const prev = agentAvatars.getState().server[agentId];
        agentAvatars.getState().reset(agentId);
        agentAvatars.getState().setServer(agentId, { ...prev, custom_image: src });
        onSaved?.();
      }
    } catch {
      // Keep local vector/luxury override on failure.
    } finally {
      setBusy(false);
    }
  }

  async function chooseAccent(nextKey: string) {
    setAccentKey(nextKey);
    setError('');
    if (!selectedGalleryId) return;
    const current = findGalleryItem(selectedGalleryId);
    if (!current || current.isLuxury) return;
    agentAvatars.getState().set(agentId, { kind: 'gallery', id: current.id, accent: nextKey });
    if (typeof founderos.saveAgentAvatar !== 'function') return;
    try {
      setBusy(true);
      const src = await rasterizeDesktopGalleryMark(current, nextKey);
      const res = await founderos.saveAgentAvatar({ agentId, customImage: src });
      if (res.ok) {
        const prev = agentAvatars.getState().server[agentId];
        agentAvatars.getState().reset(agentId);
        agentAvatars.getState().setServer(agentId, { ...prev, custom_image: src });
        onSaved?.();
      }
    } catch {
      // Keep local override on failure.
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const src = await prepareDesktopAvatarImage(file);
      const ok = agentAvatars.getState().set(agentId, { kind: 'image', src });
      if (!ok) {
        setError('Could not save that image for this agent.');
        return;
      }
      await syncCustomImage(src);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that image file.');
    } finally {
      setBusy(false);
    }
  }

  async function resetAvatar() {
    setError('');
    agentAvatars.getState().reset(agentId);
    if (typeof founderos.saveAgentAvatar !== 'function') return;
    setBusy(true);
    try {
      const res = await founderos.saveAgentAvatar({ agentId, reset: true });
      if (res.ok) {
        agentAvatars.getState().setServer(agentId, null);
        onSaved?.();
      }
    } catch {
      // Local override is already cleared.
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-desktop-avatar-picker={agentId}
      aria-label={`Customize ${agentName} icon`}
      className="glass-well my-2.5 flex flex-col gap-2 rounded-input p-2.5"
    >
      <div className="flex flex-wrap gap-1" role="group" aria-label="Icon style packs">
        <button
          type="button"
          aria-pressed={pack === 'all'}
          onClick={() => setPack('all')}
          className={cn(chip, pack === 'all' && 'glass-convex text-g-ink')}
        >
          All ({ALL_GALLERY_ITEMS.length})
        </button>
        {AVATAR_GALLERY_PACKS.map(p => (
          <button
            key={p.id}
            type="button"
            aria-pressed={pack === p.id}
            onClick={() => setPack(p.id)}
            className={cn(chip, pack === p.id && 'glass-convex text-g-ink')}
          >
            {p.shortName}
          </button>
        ))}
      </div>

      {pack !== 'luxury' && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-faint text-g-dim">Accent</span>
          <div className="flex items-center gap-1.5" role="group" aria-label="Icon accent color">
            {DESKTOP_AVATAR_ACCENTS.map(a => {
              const active = accentKey === a.key;
              return (
                <button
                  key={a.key}
                  type="button"
                  title={a.name}
                  aria-label={a.name}
                  aria-pressed={active}
                  onClick={() => void chooseAccent(a.key)}
                  className={cn(
                    'size-4 rounded-full border border-g-line outline-none focus-visible:glass-focus',
                    active && 'ring-2 ring-g-ink ring-offset-1 ring-offset-transparent',
                  )}
                  style={{ backgroundColor: a.hex }}
                />
              );
            })}
          </div>
        </div>
      )}

      <div className="grid max-h-[210px] grid-cols-4 gap-1.5 overflow-y-auto p-0.5 [scrollbar-width:thin]">
        {items.map(item => {
          const active = selectedGalleryId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-desktop-gallery-id={item.id}
              aria-label={item.name}
              aria-pressed={active}
              title={item.desc}
              onClick={() => void chooseGallery(item)}
              className={cn(
                'flex flex-col items-center gap-1 rounded-input border border-g-line bg-g-card-2 p-1.5 text-center outline-none glass-transition hover:glass-row-hover focus-visible:glass-focus',
                active && 'border-g-accent ring-1 ring-g-accent',
              )}
            >
              <ItemThumb item={item} accentKey={accentKey} uid={uid} />
              <span className="w-full truncate text-faint text-g-muted">{item.name}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <input
          ref={fileRef}
          type="file"
          accept={DESKTOP_AVATAR_ACCEPT}
          hidden
          aria-label="Upload custom agent icon"
          onChange={e => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            void upload(file);
          }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          className={cn(chip, 'gap-1 text-g-ink disabled:opacity-50')}
        >
          <Upload className="size-3" />
          {busy ? 'Saving...' : 'Upload art'}
        </button>
        <button
          type="button"
          disabled={!canReset || busy}
          onClick={() => void resetAvatar()}
          className={cn(chip, 'gap-1 disabled:opacity-40')}
        >
          <RotateCcw className="size-3" />
          Reset
        </button>
        {onDone && (
          <button type="button" onClick={onDone} className={cn(chip, 'ms-auto text-g-ink')}>
            Done
          </button>
        )}
      </div>

      {error && <p role="alert" className="text-faint text-g-err">{error}</p>}
      {unsaved && !error && (
        <p role="status" className="text-faint text-g-warn">
          Could not save icon preferences to local storage. Keeping for this session.
        </p>
      )}
    </div>
  );
}
