// Web permissions deny by default (W01-SEC-05d).
//
// The web app may write to the clipboard (copy an invite link), enter
// fullscreen (the MIOSA viewer, the Brain and Skills stages), and use the
// microphone (audio-only media, for Gemini Live voice). Camera, combined
// audio+video, geolocation, notifications, MIDI, HID, serial, USB, screen
// capture, pointer lock, idle detection, and anything Chromium adds later are
// refused, for the web app and for any page or frame inside it.
//
// No electron import here; index.ts wires these into the default session.

export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(["clipboard-sanitized-write", "fullscreen"]);

export interface PermissionDetails {
  mediaTypes?: readonly string[];
  mediaType?: string;
}

export interface PermissionHandlerOptions {
  /** Called on darwin to trigger the macOS microphone TCC prompt before granting media. */
  requestAudioAccess?: () => Promise<boolean>;
}

function asPermissionDetails(details: unknown): PermissionDetails | undefined {
  if (!details || typeof details !== "object") return undefined;
  const d = details as { mediaTypes?: unknown; mediaType?: unknown };
  const out: PermissionDetails = {};
  if (Array.isArray(d.mediaTypes)) out.mediaTypes = d.mediaTypes.filter((v): v is string => typeof v === "string");
  if (typeof d.mediaType === "string") out.mediaType = d.mediaType;
  return out;
}

// The top-level page must be the web app itself (its origin, CR17).
export function permissionAllowed(
  permission: string,
  topLevelOrigin: string,
  trustedOrigin: string,
  details?: unknown,
): boolean {
  if (topLevelOrigin === "" || topLevelOrigin !== trustedOrigin) return false;
  if (ALLOWED_PERMISSIONS.has(permission)) return true;
  if (permission === "media") {
    const parsed = asPermissionDetails(details);
    if (Array.isArray(parsed?.mediaTypes)) {
      return parsed.mediaTypes.length > 0 && parsed.mediaTypes.every((t) => t === "audio");
    }
    if (typeof parsed?.mediaType === "string") {
      return parsed.mediaType === "audio";
    }
    return false;
  }
  return false;
}

interface SessionLike {
  setPermissionRequestHandler(
    handler: (
      webContents: { getURL(): string },
      permission: string,
      callback: (granted: boolean) => void,
      details?: unknown,
    ) => void,
  ): void;
  setPermissionCheckHandler(
    handler: (
      webContents: { getURL(): string } | null,
      permission: string,
      requestingOrigin?: string,
      details?: unknown,
    ) => boolean,
  ): void;
}

export function installPermissionHandlers(
  session: SessionLike,
  trustedOrigin: () => string,
  originOf: (url: string) => string,
  options?: PermissionHandlerOptions,
): void {
  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const ok = permissionAllowed(permission, originOf(webContents.getURL()), trustedOrigin(), details);
    if (!ok) {
      console.warn(`[permissions] refused ${permission}`);
      callback(false);
      return;
    }
    if (permission === "media" && options?.requestAudioAccess) {
      options.requestAudioAccess().then(
        (granted) => {
          if (!granted) console.warn("[permissions] refused media");
          callback(granted);
        },
        () => {
          console.warn("[permissions] refused media");
          callback(false);
        },
      );
      return;
    }
    callback(true);
  });
  session.setPermissionCheckHandler((webContents, permission, _requestingOrigin, details) =>
    webContents ? permissionAllowed(permission, originOf(webContents.getURL()), trustedOrigin(), details) : false,
  );
}
