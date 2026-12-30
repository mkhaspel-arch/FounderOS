// W01-SEC-05d: web permissions deny by default. Camera+mic, geolocation and
// notifications are refused; audio-only microphone access is allowed for the
// web app's own origin (for Gemini Live voice). The window stays hidden.

import { expect, test } from "@playwright/test";
import { fixtureDir, launch, serveStatic } from "./helpers";

test("camera+mic and geolocation are refused; notifications are denied; audio-only mic is allowed", async () => {
  const web = await serveStatic(fixtureDir);
  const { app, logs } = await launch({ FOS_WEB_URL: web.url });
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState("domcontentloaded");
    const result = await page.evaluate(async () => {
      const g = globalThis as unknown as {
        navigator: {
          mediaDevices: { getUserMedia(c: object): Promise<unknown> };
          geolocation: { getCurrentPosition(ok: () => void, err: (e: { code: number }) => void): void };
          permissions: { query(d: { name: string }): Promise<{ state: string }> };
        };
        Notification: { permission: string };
        isSecureContext: boolean;
      };
      const media = await g.navigator.mediaDevices
        .getUserMedia({ audio: true, video: true })
        .then(() => "granted")
        .catch((e: { name: string }) => e.name);
      const mic = await g.navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then(() => "granted")
        .catch((e: { name: string }) => e.name);
      const geo = await new Promise<string>((resolve) =>
        g.navigator.geolocation.getCurrentPosition(
          () => resolve("granted"),
          (e) => resolve(`error ${e.code}`),
        ),
      );
      const geoState = (await g.navigator.permissions.query({ name: "geolocation" })).state;
      return { secure: g.isSecureContext, media, mic, geo, geoState, notifications: g.Notification.permission };
    });
    expect(result.secure).toBe(true);
    expect(result.media).toBe("NotAllowedError");
    expect(result.mic).not.toBe("NotAllowedError");
    expect(result.geo).toBe("error 1"); // PERMISSION_DENIED
    expect(result.geoState).toBe("denied");
    expect(result.notifications).toBe("denied");
    expect(logs.join("")).toContain("[permissions] refused media");
  } finally {
    await app.close();
    await web.close();
  }
});
