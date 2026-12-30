import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AvatarPicker } from '@/avatars/picker';
import {
  ALL_GALLERY_ITEMS,
  AVATAR_GALLERY_PACKS,
  GALLERY_ACCENTS,
  buildGallerySvg,
  findLuxuryArtByUrl,
  type VectorGalleryItem,
} from '@/lib/avatar-gallery';
import { isValidCustomAvatar } from '@/lib/avatar-image';

afterEach(cleanup);

describe('avatar gallery', () => {
  it('ships 6 packs and 46 total options', () => {
    expect(AVATAR_GALLERY_PACKS).toHaveLength(6);
    expect(AVATAR_GALLERY_PACKS.map((p) => p.items.length)).toEqual([8, 8, 8, 8, 8, 6]);
    expect(ALL_GALLERY_ITEMS).toHaveLength(46);
    expect(new Set(ALL_GALLERY_ITEMS.map((i) => i.id)).size).toBe(46);
  });

  it('ships 6 valid WebP luxury art emblems under the 128 KB cap', () => {
    const luxury = AVATAR_GALLERY_PACKS.find((p) => p.id === 'luxury')!.items;
    expect(luxury).toHaveLength(6);
    for (const item of luxury) {
      expect(item.isLuxury).toBe(true);
      if (item.isLuxury) {
        expect(item.dataUrl.startsWith('data:image/webp;base64,')).toBe(true);
        expect(isValidCustomAvatar(item.dataUrl)).toBe(true);
        expect(findLuxuryArtByUrl(item.dataUrl)?.id).toBe(item.id);
      }
    }
  });

  it('builds non-empty standalone SVG markup for all 40 vector marks across all 6 accents', () => {
    const vectors = ALL_GALLERY_ITEMS.filter((i): i is VectorGalleryItem => !i.isLuxury);
    expect(vectors).toHaveLength(40);
    expect(GALLERY_ACCENTS).toHaveLength(6);
    for (const item of vectors) {
      for (const accent of GALLERY_ACCENTS) {
        const svg = buildGallerySvg(item, `t-${item.id}-${accent.key}`);
        expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"')).toBe(true);
        expect(svg.endsWith('</svg>')).toBe(true);
        expect(svg.length).toBeGreaterThan(120);
      }
    }
  });

  it('lets a user switch to Gallery, pick a Luxury Art emblem, and save its WebP data URL', () => {
    const onSave = vi.fn();
    const onReset = vi.fn();
    const onOpenChange = vi.fn();
    const sacred = AVATAR_GALLERY_PACKS.find((p) => p.id === 'luxury')!.items.find((i) => i.id === 'sacred_obsidian')!;
    if (!sacred.isLuxury) throw new Error('expected luxury item');

    render(
      <AvatarPicker
        agent={{ id: 'agent-atlas', name: 'Atlas' }}
        open
        onOpenChange={onOpenChange}
        onSave={onSave}
        onReset={onReset}
      />,
    );

    // Switch to Gallery tab inside the segmented mode toggle.
    fireEvent.click(screen.getByRole('button', { name: 'Gallery' }));
    expect(screen.getByTestId('avatar-gallery-grid')).toBeTruthy();

    // Filter to Luxury Art and select Metatron Medallion.
    fireEvent.click(screen.getByRole('button', { name: 'Luxury Art (6)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Metatron Medallion' }));

    const save = screen.getByTestId('avatar-save') as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        custom_image: sacred.dataUrl,
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
