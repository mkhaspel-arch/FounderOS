import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Client-side sanitizer and renderer for custom agent avatar artwork.
 * Kept outside web/src/avatars/ so that folder remains pure token-only SVG.
 *
 * Uploaded PNG, JPEG, WebP or SVG files are decoded off-DOM, center-cropped to
 * a 1:1 square, and re-encoded as a clean raster data URL (stripping scripts,
 * filenames, EXIF and GPS metadata) capped at 128 KB.
 */
export const MAX_CUSTOM_AVATAR_BYTES = 131_072;
export const MAX_UPLOAD_FILE_BYTES = 8 * 1024 * 1024;
export const CUSTOM_AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml';
export const CUSTOM_AVATAR_PATTERN = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);

export function isValidCustomAvatar(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_CUSTOM_AVATAR_BYTES && CUSTOM_AVATAR_PATTERN.test(v);
}

type DecodedSource = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function loadImageFromUrl(file: File): Promise<DecodedSource> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode that image.'));
    });
    const width = img.naturalWidth || img.width || 256;
    const height = img.naturalHeight || img.height || 256;
    return { source: img, width, height, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

async function decodeUpload(file: File): Promise<DecodedSource> {
  if (file.type !== 'image/svg+xml' && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Fall back to an Image element when createImageBitmap cannot decode.
    }
  }
  return loadImageFromUrl(file);
}

function renderSquare(decoded: DecodedSource, size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This device could not prepare the image.');
  const side = Math.max(1, Math.min(decoded.width, decoded.height));
  const sx = (decoded.width - side) / 2;
  const sy = (decoded.height - side) / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(decoded.source, sx, sy, side, side, 0, 0, size, size);
  return canvas;
}

/** Decode, center-crop to a square, strip metadata, and re-encode as a <= 128 KB raster data URL. */
export async function prepareAvatarImage(file: File): Promise<string> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error('Choose a PNG, JPEG, WebP or SVG image.');
  }
  if (file.size <= 0) {
    throw new Error('That image file is empty.');
  }
  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    throw new Error('Choose an image up to 8 MB.');
  }
  const decoded = await decodeUpload(file);
  try {
    if (decoded.width <= 0 || decoded.height <= 0) {
      throw new Error('That image has no dimensions.');
    }
    const c256 = renderSquare(decoded, 256);
    const webp256 = c256.toDataURL('image/webp', 0.88);
    const supportsWebp = webp256.startsWith('data:image/webp;base64,');
    let out = supportsWebp ? webp256 : c256.toDataURL('image/png');
    if (out.length > MAX_CUSTOM_AVATAR_BYTES) {
      const c192 = renderSquare(decoded, 192);
      const webp192 = c192.toDataURL('image/webp', 0.84);
      out = supportsWebp && webp192.startsWith('data:image/webp;base64,') ? webp192 : c192.toDataURL('image/png');
    }
    if (out.length > MAX_CUSTOM_AVATAR_BYTES) {
      out = c256.toDataURL('image/jpeg', 0.82);
    }
    if (!isValidCustomAvatar(out)) {
      throw new Error('Choose a smaller or simpler image (must fit under 128 KB once encoded).');
    }
    return out;
  } finally {
    decoded.close();
  }
}

/** Synchronous image renderer for validated custom raster artwork (avoids Base UI async hide flashes). */
export function CustomAvatarArt({ src, className }: { src: string; className?: string }) {
  return <img data-slot="avatar-image" src={src} alt="" draggable={false} className={cn('pointer-events-none size-full select-none rounded-[inherit] object-cover', className)} />;
}
