import * as React from 'react';
import { Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { ErrorLine } from '@/components/ui/error-line';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { SwatchGroup } from '@/components/ui/swatch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { GalleryPane, findGalleryItem, findLuxuryArtByUrl } from '@/lib/avatar-gallery';
import { CUSTOM_AVATAR_ACCEPT, isValidCustomAvatar, prepareAvatarImage } from '@/lib/avatar-image';
import { cn } from '@/lib/utils';
import { AgentAvatar, type AvatarAgent } from './agent-avatar';
import { ACCESSORIES, CHARACTERS, PALETTES, character as findCharacter, fits, type AccessoryKey, type CharacterKey } from './catalog';
import { defaultAvatar, resolveAvatar } from './default';
import type { AvatarState } from './state';
import { instrumentOn } from '@/creatures/flag';
import { SwatchPicker } from '@/creatures/picker';

/**
 * The avatar picker (W05 §3.4 redesigned): twelve zero-face Obsidian Sacred
 * Geometry sigils with palettes and ornaments, a 46-option style gallery
 * (five vector packs plus six bespoke emblems), OR custom uploaded square
 * artwork, with a live 128 px preview cycling idle, talking and working.
 * A dialog, or a bottom drawer on a phone.
 */
export type AvatarPick = { character: CharacterKey; palette: string; accessory: AccessoryKey | null; custom_image?: string | null };

export type AvatarPickerProps = {
  agent: AvatarAgent & { builtin_key?: string | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (pick: AvatarPick) => void;
  onReset: () => void;
};

type Mode = 'sigil' | 'gallery' | 'custom';

const PHONE = '(max-width: 640px)';
function usePhone(): boolean {
  return React.useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia?.(PHONE);
      mq?.addEventListener('change', cb);
      return () => mq?.removeEventListener('change', cb);
    },
    () => Boolean(window.matchMedia?.(PHONE).matches),
    () => false,
  );
}

const CYCLE: AvatarState[] = ['idle', 'talking', 'working'];

/** The preview cycles states on its own clock, so only it re-renders. */
function Preview({ agent, pick, mode, galleryId }: { agent: AvatarAgent; pick: AvatarPick; mode: Mode; galleryId: string | null }) {
  const [i, setI] = React.useState(0);
  React.useEffect(() => {
    const t = window.setInterval(() => setI((n) => (n + 1) % CYCLE.length), 2400);
    return () => window.clearInterval(t);
  }, []);
  const showCustom = (mode === 'gallery' || mode === 'custom') && isValidCustomAvatar(pick.custom_image);
  const previewChoice = showCustom ? pick : { ...pick, custom_image: null };
  const caption = showCustom ? (mode === 'gallery' ? (findGalleryItem(galleryId)?.name ?? 'Gallery emblem') : 'Custom art') : findCharacter(pick.character)?.name;
  return (
    <div className="flex flex-col items-center gap-2" data-testid="avatar-preview" data-preview-state={CYCLE[i]}>
      <AgentAvatar agent={agent} choice={previewChoice} size="preview" state={CYCLE[i]} />
      <span className="text-cap text-g-muted">{caption}</span>
    </div>
  );
}

function CustomArtPane({
  pick,
  setPick,
  onClearGallery,
  onRemove,
}: {
  pick: AvatarPick;
  setPick: (p: AvatarPick) => void;
  onClearGallery: () => void;
  onRemove: () => void;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [dragging, setDragging] = React.useState(false);
  const hasCustom = isValidCustomAvatar(pick.custom_image);

  const handleFile = React.useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setBusy(true);
      setError('');
      try {
        const encoded = await prepareAvatarImage(file);
        onClearGallery();
        setPick({ ...pick, custom_image: encoded });
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not read that file.');
      } finally {
        setBusy(false);
      }
    },
    [onClearGallery, pick, setPick],
  );

  return (
    <div className="flex flex-col gap-3" data-testid="avatar-custom-pane">
      <div
        role="button"
        tabIndex={0}
        data-testid="avatar-dropzone"
        aria-label={hasCustom ? 'Replace custom artwork' : 'Upload custom artwork'}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void handleFile(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-g-line bg-g-well px-5 py-6 text-center outline-none glass-transition hover:border-g-ring focus-visible:glass-focus',
          dragging && 'border-g-accent bg-g-card-2',
        )}
      >
        <Upload className="size-5 text-g-muted" aria-hidden="true" />
        <div className="text-body text-g-ink">{busy ? 'Preparing artwork...' : hasCustom ? 'Drop a new image to replace it' : 'Drop an image here or click to browse'}</div>
        <div className="text-cap text-g-muted">PNG, JPEG, WebP or SVG up to 8 MB. Cropped to a square and kept under 128 KB.</div>
      </div>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={CUSTOM_AVATAR_ACCEPT}
        data-testid="avatar-upload-input"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
          <Upload className="size-3.5" aria-hidden="true" />
          {hasCustom ? 'Replace image' : 'Upload image'}
        </Button>
        {hasCustom ? (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onRemove} data-testid="avatar-remove-custom">
            <X className="size-3.5" aria-hidden="true" />
            Remove custom art
          </Button>
        ) : null}
      </div>
      {error ? <ErrorLine live>{error}</ErrorLine> : null}
    </div>
  );
}

function Fields({
  agent,
  pick,
  setPick,
  mode,
  setMode,
  galleryId,
  setGalleryId,
  galleryAccent,
  setGalleryAccent,
}: {
  agent: AvatarAgent;
  pick: AvatarPick;
  setPick: (p: AvatarPick) => void;
  mode: Mode;
  setMode: (m: Mode) => void;
  galleryId: string | null;
  setGalleryId: (id: string | null) => void;
  galleryAccent: string;
  setGalleryAccent: (key: string) => void;
}) {
  const c = findCharacter(pick.character);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-3">
        <Preview agent={agent} pick={pick} mode={mode} galleryId={galleryId} />
        <ToggleGroup
          variant="segmented"
          size="sm"
          aria-label="Avatar mode"
          value={[mode]}
          onValueChange={(v) => {
            const next = (v as string[])[0];
            if (next === 'sigil' || next === 'gallery' || next === 'custom') setMode(next);
          }}
          data-testid="avatar-mode"
        >
          <ToggleGroupItem value="sigil">Sigil</ToggleGroupItem>
          <ToggleGroupItem value="gallery">Gallery</ToggleGroupItem>
          <ToggleGroupItem value="custom">Upload</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {mode === 'gallery' ? (
        <GalleryPane
          selectedId={galleryId}
          accentKey={galleryAccent}
          onAccentChange={setGalleryAccent}
          onSelect={(item, dataUrl) => {
            setGalleryId(item.id);
            setPick({ ...pick, custom_image: dataUrl });
          }}
        />
      ) : mode === 'custom' ? (
        <CustomArtPane
          pick={pick}
          setPick={setPick}
          onClearGallery={() => setGalleryId(null)}
          onRemove={() => {
            setGalleryId(null);
            setPick({ ...pick, custom_image: null });
            setMode('sigil');
          }}
        />
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <span className="text-cap text-g-muted" id="avatar-character-label">
              Sigil
            </span>
            <RadioGroup
              variant="cards"
              aria-labelledby="avatar-character-label"
              value={pick.character}
              onValueChange={(v) => {
                const key = v as CharacterKey;
                setGalleryId(null);
                setPick({ ...pick, character: key, accessory: fits(key, pick.accessory) ? pick.accessory : null, custom_image: null });
              }}
              className="grid grid-cols-3 gap-2 sm:grid-cols-4"
              data-testid="avatar-characters"
            >
              {CHARACTERS.map((ch) => (
                <RadioGroupItem key={ch.key} value={ch.key} aria-label={ch.name} className="items-center p-3 pe-8" data-character={ch.key}>
                  <AgentAvatar agent={{ id: `${agent.id}:${ch.key}`, name: ch.name }} choice={{ character: ch.key, palette: pick.palette, accessory: null, custom_image: null }} size="md" decorative />
                  <span className="text-cap">{ch.name}</span>
                </RadioGroupItem>
              ))}
            </RadioGroup>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-cap text-g-muted" id="avatar-palette-label">
              Colour
            </span>
            <SwatchGroup
              aria-labelledby="avatar-palette-label"
              value={pick.palette}
              onValueChange={(v) => {
                setGalleryId(null);
                setPick({ ...pick, palette: String(v), custom_image: null });
              }}
              options={PALETTES.map((p) => ({ value: p.key, color: `var(${p.token})`, label: p.name }))}
              data-testid="avatar-palettes"
            />
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-cap text-g-muted" id="avatar-accessory-label">
              Ornament
            </span>
            <ToggleGroup
              variant="chips"
              size="sm"
              aria-labelledby="avatar-accessory-label"
              value={[pick.accessory ?? 'none']}
              onValueChange={(v) => {
                const next = (v as string[])[0];
                if (next) {
                  setGalleryId(null);
                  setPick({ ...pick, accessory: next === 'none' ? null : (next as AccessoryKey), custom_image: null });
                }
              }}
              data-testid="avatar-accessories"
            >
              <ToggleGroupItem value="none">None</ToggleGroupItem>
              {ACCESSORIES.filter((a) => c?.accessories.includes(a.key)).map((a) => (
                <ToggleGroupItem key={a.key} value={a.key}>
                  {a.name}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The shim (B-53, CR83): with FOS_INSTRUMENT on, the picker is the creature
 * swatch picker, which saves through the creature route itself (the 2.1
 * avatar routes are A-33's 410); with it off, the sigil, gallery and upload picker.
 */
export function AvatarPicker(props: AvatarPickerProps) {
  if (instrumentOn()) return <SwatchPicker agent={props.agent} open={props.open} onOpenChange={props.onOpenChange} />;
  return <CharacterPicker {...props} />;
}

function CharacterPicker({ agent, open, onOpenChange, onSave, onReset }: AvatarPickerProps) {
  const phone = usePhone();
  const current = resolveAvatar(agent);
  const initialCustom = isValidCustomAvatar(current.custom_image) ? current.custom_image : null;
  const initialLuxury = findLuxuryArtByUrl(initialCustom);
  const initialMode: Mode = initialLuxury ? 'gallery' : initialCustom ? 'custom' : 'sigil';

  const [pick, setPick] = React.useState<AvatarPick>({ character: current.character, palette: current.palette, accessory: current.accessory, custom_image: initialCustom });
  const [mode, setMode] = React.useState<Mode>(initialMode);
  const [galleryId, setGalleryId] = React.useState<string | null>(initialLuxury?.id ?? null);
  const [galleryAccent, setGalleryAccent] = React.useState<string>(current.palette || 'cat-8');

  // Each opening starts from what the agent has now.
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPick({ character: current.character, palette: current.palette, accessory: current.accessory, custom_image: initialCustom });
      setMode(initialMode);
      setGalleryId(initialLuxury?.id ?? null);
      setGalleryAccent(current.palette || 'cat-8');
    }
  }
  const fallback = defaultAvatar(agent.id, agent.builtin_key);
  const isDefault = !current.chosen;
  const saveDisabled = (mode === 'gallery' || mode === 'custom') && !isValidCustomAvatar(pick.custom_image);
  const title = `${agent.name}'s avatar`;
  const description = 'Pick a sigil, choose from 46 style emblems, or upload your own artwork. It shows wherever this agent appears.';
  const actions = (
    <>
      <Button
        variant="ghost"
        data-testid="avatar-reset"
        disabled={isDefault}
        onClick={() => {
          setPick({ character: fallback.character, palette: fallback.palette, accessory: null, custom_image: null });
          setGalleryId(null);
          setMode('sigil');
          onReset();
          onOpenChange(false);
        }}
      >
        Reset to default
      </Button>
      <Button
        variant="primary"
        data-testid="avatar-save"
        disabled={saveDisabled}
        onClick={() => {
          const next = mode === 'gallery' || mode === 'custom' ? pick : { ...pick, custom_image: null };
          onSave(next);
          onOpenChange(false);
        }}
      >
        Save
      </Button>
    </>
  );
  const body = open ? (
    <Fields
      agent={agent}
      pick={pick}
      setPick={setPick}
      mode={mode}
      setMode={setMode}
      galleryId={galleryId}
      setGalleryId={setGalleryId}
      galleryAccent={galleryAccent}
      setGalleryAccent={setGalleryAccent}
    />
  ) : null;
  if (phone) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent data-testid="avatar-picker" data-variant="drawer">
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
          </DrawerHeader>
          <div className="max-h-[60vh] overflow-y-auto px-4 pb-2">{body}</div>
          <DrawerFooter className="flex-row justify-end gap-2">{actions}</DrawerFooter>
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" data-testid="avatar-picker" data-variant="dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody>{body}</DialogBody>
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
