import { describe, expect, it } from 'vitest';
import { CUSTOM_AVATAR_PATTERN, MAX_CUSTOM_AVATAR_BYTES, MAX_UPLOAD_FILE_BYTES, isValidCustomAvatar, prepareAvatarImage } from '@/lib/avatar-image';

const SMALL_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const SMALL_WEBP = 'data:image/webp;base64,UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const SMALL_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

describe('avatar-image', () => {
  it('accepts valid PNG, WebP, and JPEG data URLs under the cap', () => {
    expect(isValidCustomAvatar(SMALL_PNG)).toBe(true);
    expect(isValidCustomAvatar(SMALL_WEBP)).toBe(true);
    expect(isValidCustomAvatar(SMALL_JPEG)).toBe(true);
    expect(CUSTOM_AVATAR_PATTERN.test(SMALL_PNG)).toBe(true);
  });

  it('rejects SVG data URLs, javascript URLs, empty values, bad base64, and oversized payloads', () => {
    expect(isValidCustomAvatar(null)).toBe(false);
    expect(isValidCustomAvatar(undefined)).toBe(false);
    expect(isValidCustomAvatar('')).toBe(false);
    expect(isValidCustomAvatar('data:image/svg+xml;base64,PHN2Zy8+')).toBe(false);
    expect(isValidCustomAvatar('javascript:alert(1)')).toBe(false);
    expect(isValidCustomAvatar('https://example.com/a.png')).toBe(false);
    expect(isValidCustomAvatar('data:image/png;base64,not valid!!')).toBe(false);
    expect(isValidCustomAvatar(`data:image/png;base64,${'A'.repeat(MAX_CUSTOM_AVATAR_BYTES)}`)).toBe(false);
  });

  it('rejects unsupported MIME types, empty files, and oversized uploads', async () => {
    await expect(prepareAvatarImage(new File(['hi'], 'note.txt', { type: 'text/plain' }))).rejects.toThrow(/PNG, JPEG, WebP or SVG/);
    await expect(prepareAvatarImage(new File(['gif'], 'anim.gif', { type: 'image/gif' }))).rejects.toThrow(/PNG, JPEG, WebP or SVG/);
    await expect(prepareAvatarImage(new File([], 'empty.png', { type: 'image/png' }))).rejects.toThrow(/empty/);
    const big = new File([new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1)], 'huge.png', { type: 'image/png' });
    await expect(prepareAvatarImage(big)).rejects.toThrow(/8 MB/);
  });
});
