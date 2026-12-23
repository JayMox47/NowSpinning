import test from "node:test";
import assert from "node:assert/strict";
import { build } from "vite";
import itunes from "../netlify/functions/itunes.mjs";

// Exercise the same catalog module and feature flag used by the static build.
async function catalog() {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    define: { __NETLIFY_CATALOG__: "true" },
    build: { write: false, lib: { entry: "app/catalog.ts", formats: ["es"] } },
  });
  return import("data:text/javascript;base64," + Buffer.from((result[0] ?? result).output[0].code).toString("base64"));
}

test("successful MusicBrainz searches do not call Apple, including empty results", async (t) => {
  const { searchRotation } = await catalog();
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ "release-groups": [] }));
  assert.deepEqual(await searchRotation("nothing here"), []);
  assert.equal(fetch.mock.callCount(), 1);
  assert.match(fetch.mock.calls[0].arguments[0], /functions\/musicbrainz/);
});

test("MusicBrainz cooldown falls back through search, cache and tracklist without Spotify", async (t) => {
  const { searchRotation, loadSelection } = await catalog();
  const calls = [];
  const album = {
    wrapperType: "collection",
    collectionId: 123,
    collectionName: "Random Access Memories",
    artistName: "Daft Punk",
    artworkUrl100: "https://example.org/100x100bb.jpg",
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    const target = new URL(url, "https://music.jonathanmox.com");
    calls.push(target.pathname);
    if (target.pathname.endsWith("/musicbrainz"))
      return new Response(null, { status: 503, headers: { "Retry-After": "30" } });
    if (target.pathname.endsWith("/itunes")) return itunes(new Request(target));
    if (target.hostname !== "itunes.apple.com") throw Error("Unexpected provider");
    return Response.json({
      results: [
        album,
        { kind: "song", collectionId: 123, trackId: 77, trackName: "Test", trackTimeMillis: 2000 },
      ],
    });
  });
  const [item] = await searchRotation("Random Access Memories");
  assert.equal(item.id, "itunes:123");
  assert.equal((await searchRotation("Random Access Memories"))[0], item);
  const full = await loadSelection(item);
  assert.equal(full.tracks.items[0].name, "Test");
  assert.deepEqual(calls, [
    "/.netlify/functions/musicbrainz",
    "/.netlify/functions/itunes",
    "/search",
    "/.netlify/functions/itunes",
    "/lookup",
  ]);
});
