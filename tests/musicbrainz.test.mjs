import test from "node:test";
import assert from "node:assert/strict";
import musicbrainz from "../netlify/functions/musicbrainz.mjs";

const request = (path) =>
  new Request(
    "https://music.jonathanmox.com/.netlify/functions/musicbrainz?path=" + encodeURIComponent(path),
  );

test("rejects non-catalog routes and empty queries without upstream traffic", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
  for (const path of [
    "https://example.com/",
    "/release-group?query=",
    "/release/invalid",
    "/artist?query=x",
  ]) {
    assert.equal((await musicbrainz(request(path))).status, 400);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("search, browse, and track lookup use only MusicBrainz and respect cooldowns", async (t) => {
  let now = 100000;
  t.mock.method(Date, "now", () => now);
  const id = "abcdabcd-abcd-abcd-abcd-abcdabcdabcd";
  const replies = [
    { "release-groups": [{ id, title: "Test" }] },
    { releases: [{ id }] },
    { id, media: [{ tracks: [{ title: "Test" }] }] },
  ];
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const parsed = new URL(url);
    urls.push(parsed);
    assert.equal(parsed.origin, "https://musicbrainz.org");
    assert.equal(parsed.searchParams.get("fmt"), "json");
    assert.match(options.headers["User-Agent"], /NowSpinning/);
    assert.equal(options.headers.Authorization, undefined);
    return replies.length
      ? Response.json(replies.shift())
      : new Response(null, { status: 503, headers: { "Retry-After": "45" } });
  });
  const search = request("/release-group?query=R%26B%20%2B%20Soul&limit=25");
  const result = await musicbrainz(search);
  assert.equal((await result.json())["release-groups"][0].id, id);
  assert.equal(urls[0].searchParams.get("query"), "R&B + Soul");
  assert.match(result.headers.get("Cache-Control"), /max-age=300/);
  assert.equal((await musicbrainz(search)).status, 429);
  now += 1200;
  const releases = await musicbrainz(request("/release?release-group=" + id));
  assert.equal((await releases.json()).releases[0].id, id);
  now += 1200;
  const album = await musicbrainz(request("/release/" + id + "?inc=recordings"));
  assert.equal((await album.json()).media[0].tracks[0].title, "Test");
  assert.match(urls[2].searchParams.get("inc"), /recordings/);
  now += 1200;
  assert.equal((await musicbrainz(search)).status, 503);
  now += 2000;
  assert.equal((await musicbrainz(search)).headers.get("Retry-After"), "43");
  assert.equal(urls.length, 4);
});
