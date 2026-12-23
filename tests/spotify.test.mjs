import { test } from "node:test";
import assert from "node:assert/strict";
import { activeIndex } from "../app/tracks.ts";
import {
  getCurrentlyPlaying,
  getAlbum,
  isSpotifyConnected,
  cooldown,
  disconnectSpotify,
} from "../app/spotify.ts";

const config = { spotifyClientId: "test" };
function setup(t, respond, expired = false) {
  const storage = new Map([
    [
      "music-frame.spotify-token",
      JSON.stringify({
        access_token: "first",
        refresh_token: "refresh",
        expires_at: expired ? 0 : Date.now() + 60000,
      }),
    ],
  ]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
      removeItem: (k) => storage.delete(k),
    },
  });
  return t.mock.method(globalThis, "fetch", respond);
}
test("album requests in flight share a response", async (t) => {
  const fetch = setup(t, async () => Response.json({ id: "a" }));
  const [a, b] = await Promise.all([getAlbum("a", config), getAlbum("a", config)]);
  assert.equal(a, b);
  assert.equal(fetch.mock.callCount(), 1);
});
test("a 204 response is standby and preserves the session", async (t) => {
  setup(t, async () => new Response(null, { status: 204 }));
  assert.equal(await getCurrentlyPlaying(config), null);
  assert.equal(isSpotifyConnected(), true);
});
test("an interrupted token refresh keeps the refresh token", async (t) => {
  setup(
    t,
    async () => {
      throw new Error("offline");
    },
    true,
  );
  await assert.rejects(getCurrentlyPlaying(config), /offline/);
  assert.ok(isSpotifyConnected());
});
test("concurrent calls use one refresh and reuse the new token", async (t) => {
  let refreshed = 0;
  setup(
    t,
    async (url, options) => {
      if (url.includes("/api/token")) {
        refreshed++;
        return Response.json({ access_token: "next", expires_in: 3600 });
      }
      assert.equal(options.headers.Authorization, "Bearer next");
      return Response.json({});
    },
    true,
  );
  await Promise.all([getCurrentlyPlaying(config), getAlbum("b", config)]);
  assert.equal(refreshed, 1);
});
test("disconnect during refresh cannot silently sign back in", async (t) => {
  setup(
    t,
    async () => {
      disconnectSpotify();
      return Response.json({ access_token: "next", expires_in: 3600 });
    },
    true,
  );
  assert.equal(await getCurrentlyPlaying(config), null);
  assert.equal(isSpotifyConnected(), false);
});
test("rate limits hold both playback and album requests", async (t) => {
  const fetch = setup(t, async () => new Response(null, { status: 429, headers: { "Retry-After": "90" } }));
  await assert.rejects(getCurrentlyPlaying(config), /rate limited/);
  assert.ok(cooldown() > 88000);
  await assert.rejects(getAlbum("c", config), /rate limited/);
  await assert.rejects(getCurrentlyPlaying(config), /rate limited/);
  assert.equal(fetch.mock.callCount(), 1);
});
test("track matching prefers exact IDs, then names and disc positions", () => {
  const list = ["In My Life", "In My Room", "曲名"].map((name, i) => ({
    id: String(i),
    name,
    track_number: (i % 2) + 1,
    disc_number: i === 2 ? 2 : 1,
  }));
  assert.equal(activeIndex(list, { ...list[0], id: "1" }), 1);
  assert.equal(activeIndex(list, { name: "In My Room (Remastered)" }), 1);
  assert.equal(activeIndex(list, { name: "曲名" }), 2);
  assert.equal(activeIndex(list, { disc_number: 2, track_number: 1 }), 2);
  assert.equal(activeIndex(list, { name: "In My Car" }), -1);
  assert.equal(activeIndex(list), -1);
});

import { playbackSchedule } from "../app/polling.ts";
test("rapid resume and retries respect the minimum interval and cooldown", () => {
  const clock = playbackSchedule(500);
  clock.started(1000);
  assert.equal(clock.wait(1500, 0), 4500);
  assert.equal(clock.wait(6000, 90000), 90000);
  assert.equal(clock.failed(6000), 1);
  assert.equal(clock.wait(6000, 0), 10000);
  clock.failed(16000);
  assert.equal(clock.wait(16000, 0), 20000);
  clock.succeeded();
  assert.equal(clock.failed(36000), 1);
  const slow = playbackSchedule(45000);
  slow.started(0);
  assert.equal(slow.wait(1000, 0), 44000);
  slow.failed(1000);
  assert.equal(slow.wait(1000, 0), 45000);
});
