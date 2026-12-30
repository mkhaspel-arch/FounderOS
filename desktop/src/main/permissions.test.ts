import assert from "node:assert/strict";
import test from "node:test";
import { ALLOWED_PERMISSIONS, installPermissionHandlers, permissionAllowed } from "./permissions";
import { urlOrigin } from "./web-target";

// W01-SEC-05d: deny by default; clipboard writes, fullscreen, and audio-only media for the web app only.

const APP = "http://127.0.0.1:5300";

test("only clipboard-sanitized-write, fullscreen, and audio-only media are ever allowed", () => {
  assert.deepEqual([...ALLOWED_PERMISSIONS].sort(), ["clipboard-sanitized-write", "fullscreen"]);
  assert.equal(permissionAllowed("clipboard-sanitized-write", APP, APP), true);
  assert.equal(permissionAllowed("fullscreen", APP, APP), true);
  assert.equal(permissionAllowed("media", APP, APP, { mediaTypes: ["audio"] }), true);
  assert.equal(permissionAllowed("media", APP, APP, { mediaType: "audio" }), true);
  assert.equal(permissionAllowed("media", APP, APP, { mediaTypes: ["audio", "video"] }), false);
  assert.equal(permissionAllowed("media", APP, APP, { mediaTypes: ["video"] }), false);
  assert.equal(permissionAllowed("media", APP, APP, { mediaTypes: [] }), false);
  assert.equal(permissionAllowed("media", APP, APP, { mediaType: "video" }), false);
  for (const p of ["media", "geolocation", "notifications", "midi", "midiSysex", "pointerLock", "openExternal", "clipboard-read", "display-capture", "hid", "serial", "usb", "idle-detection", "window-management", "unknown"]) {
    assert.equal(permissionAllowed(p, APP, APP), false, p);
  }
});

test("a page that isn't the web app gets nothing, not even audio", () => {
  assert.equal(permissionAllowed("fullscreen", "https://evil.example", APP), false);
  assert.equal(permissionAllowed("clipboard-sanitized-write", "", APP), false);
  assert.equal(permissionAllowed("media", "https://evil.example", APP, { mediaTypes: ["audio"] }), false);
  assert.equal(permissionAllowed("media", "", APP, { mediaType: "audio" }), false);
});

test("the handlers installed on the session follow the rule", async () => {
  let request: ((wc: { getURL(): string }, p: string, cb: (g: boolean) => void, d?: { mediaTypes?: string[]; mediaType?: string }) => void) | null = null;
  let check: ((wc: { getURL(): string } | null, p: string, o?: string, d?: { mediaTypes?: string[]; mediaType?: string }) => boolean) | null = null;
  let allowAudio = true;
  installPermissionHandlers(
    { setPermissionRequestHandler: (h) => (request = h), setPermissionCheckHandler: (h) => (check = h) },
    () => APP,
    urlOrigin,
    { requestAudioAccess: async () => allowAudio },
  );
  const wc = { getURL: () => `${APP}/settings/people` };
  const answers: boolean[] = [];
  request!(wc, "media", (g) => answers.push(g));
  request!(wc, "media", (g) => answers.push(g), { mediaTypes: ["audio", "video"] });
  request!(wc, "media", (g) => answers.push(g), { mediaTypes: ["video"] });
  request!(wc, "geolocation", (g) => answers.push(g));
  request!(wc, "clipboard-sanitized-write", (g) => answers.push(g));
  const audioGranted = await new Promise<boolean>((resolve) =>
    request!(wc, "media", resolve, { mediaTypes: ["audio"] }),
  );
  allowAudio = false;
  const audioDeniedByOS = await new Promise<boolean>((resolve) =>
    request!(wc, "media", resolve, { mediaTypes: ["audio"] }),
  );
  assert.deepEqual(answers, [false, false, false, false, true]);
  assert.equal(audioGranted, true);
  assert.equal(audioDeniedByOS, false);
  assert.equal(check!(wc, "notifications"), false);
  assert.equal(check!(wc, "fullscreen"), true);
  assert.equal(check!(wc, "media", APP, { mediaType: "audio" }), true);
  assert.equal(check!(wc, "media", APP, { mediaType: "video" }), false);
  assert.equal(check!(null, "fullscreen"), false);
});
