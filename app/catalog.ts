import type { SpotifyAlbum, SpotifyTrack } from "./spotify";
import builtInAlbums from "./default-albums.json";

export const defaultAlbums: SpotifyAlbum[] = builtInAlbums;
export const defaultAlbumIds = defaultAlbums.map((album) => album.id);

declare const __NETLIFY_CATALOG__: boolean;
const DB_NAME = "music-frame.catalog";
const STORE = "albums";
const DB_VERSION = 1;
let nextRequestAt = 0;
let blockedUntil = 0;
const searches = new Map<string, { expires: number; results: CatalogAlbum[] }>();
export class CatalogError extends Error {
  constructor(public status: number) {
    super("MusicBrainz error " + status);
  }
}

let requestChain = Promise.resolve();

type MusicBrainzArtistCredit = { name: string };
type MusicBrainzReleaseGroup = {
  id: string;
  title: string;
  score?: number;
  "first-release-date"?: string;
  "primary-type"?: string;
  "artist-credit"?: MusicBrainzArtistCredit[];
};
type MusicBrainzRelease = {
  id: string;
  title: string;
  date?: string;
  country?: string;
  "artist-credit"?: MusicBrainzArtistCredit[];
  "release-group"?: { id: string; "primary-type"?: string };
  "label-info"?: { label?: { name?: string } }[];
  media?: {
    position?: number;
    tracks?: {
      id?: string;
      title: string;
      number?: string;
      position?: number;
      length?: number;
      recording?: { id?: string; title?: string };
    }[];
  }[];
};

export type CatalogAlbum = SpotifyAlbum & {
  catalogSource?: "musicbrainz" | "spotify";
  spotifyAlbumId?: string;
};

let connection: Promise<IDBDatabase> | undefined;
function openDb() {
  connection ??= connect().catch((error) => {
    connection = undefined;
    throw error;
  });
  return connection;
}
const connect = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE))
        request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      db.onclose = () => {
        connection = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });

export async function cacheAlbum(album: CatalogAlbum) {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(album);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* IndexedDB may be unavailable in private browsing. */
  }
  return album;
}

async function cacheCover(album: CatalogAlbum) {
  const url = album.images?.[0]?.url;
  if (!url || url.startsWith("data:")) return album;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return album;
    const blob = await response.blob();
    if (blob.size > 8_000_000) return album;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return { ...album, images: [{ url: dataUrl, width: 1200, height: 1200 }, ...album.images.slice(1)] };
  } catch {
    return album;
  }
}

export async function getCachedAlbum(id: string): Promise<CatalogAlbum | null> {
  try {
    const db = await openDb();
    const result = await new Promise<CatalogAlbum | undefined>((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return result || null;
  } catch {
    return null;
  }
}

export async function getCachedAlbums(ids: string[]) {
  return (await Promise.all(ids.map(getCachedAlbum))).filter((album): album is CatalogAlbum =>
    Boolean(album),
  );
}

async function musicBrainz<T>(path: string): Promise<T> {
  let releaseQueue!: () => void;
  const previous = requestChain;
  requestChain = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });
  await previous;
  try {
    if (blockedUntil - Date.now() > 1500) throw new CatalogError(429);
    const wait = Math.max(0, Math.max(nextRequestAt, blockedUntil) - Date.now());
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));

    const url =
      typeof __NETLIFY_CATALOG__ !== "undefined" && __NETLIFY_CATALOG__
        ? "/.netlify/functions/musicbrainz?path=" + encodeURIComponent(path)
        : `https://musicbrainz.org/ws/2${path}${path.includes("?") ? "&" : "?"}fmt=json`;
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (response.status === 429 || response.status === 503) {
      blockedUntil = Date.now() + Math.max(1, Number(response.headers.get("Retry-After")) || 30) * 1000;
    }
    if (!response.ok) throw new CatalogError(response.status);
    return response.json();
  } finally {
    nextRequestAt = Date.now() + 1100;
    releaseQueue();
  }
}

const artists = (release: MusicBrainzRelease) =>
  release["artist-credit"]?.map((artist) => ({ name: artist.name })) || [{ name: "Unknown artist" }];
const groupArtists = (group: MusicBrainzReleaseGroup) =>
  group["artist-credit"]?.map((artist) => ({ name: artist.name })) || [{ name: "Unknown artist" }];
const artworkUrl = (release: MusicBrainzRelease, size: 250 | 1200) => {
  const groupId = release["release-group"]?.id;
  return groupId
    ? `https://coverartarchive.org/release-group/${groupId}/front-${size}`
    : `https://coverartarchive.org/release/${release.id}/front-${size}`;
};

function toAlbum(release: MusicBrainzRelease, full = false): CatalogAlbum {
  const tracks: SpotifyTrack[] = (release.media || []).flatMap((medium, mediumIndex) =>
    (medium.tracks || []).map((track, index) => ({
      id: track.recording?.id || track.id || `${release.id}-${mediumIndex}-${index}`,
      name: track.title || track.recording?.title || `Track ${index + 1}`,
      track_number: track.position || Number.parseInt(track.number || "", 10) || index + 1,
      disc_number: medium.position || mediumIndex + 1,
      duration_ms: track.length || 0,
    })),
  );
  return {
    id: `mb:${release.id}`,
    name: release.title,
    album_type: release["release-group"]?.["primary-type"] || "Album",
    artists: artists(release),
    images: [
      { url: artworkUrl(release, 1200), width: 1200, height: 1200 },
      { url: artworkUrl(release, 250), width: 250, height: 250 },
    ],
    release_date: release.date || "",
    label: release["label-info"]?.find((item) => item.label?.name)?.label?.name,
    genres: [],
    total_tracks: tracks.length,
    tracks: { items: tracks },
    catalogSource: "musicbrainz",
    ...(full ? {} : { total_tracks: 0 }),
  };
}

const backupSearches = new Map<string, { expires: number; results: CatalogAlbum[] }>();
let appleBlockedUntil = 0;
async function apple<T>(params: URLSearchParams): Promise<T> {
  if (Date.now() < appleBlockedUntil) throw new CatalogError(429);
  const response = await fetch("/.netlify/functions/itunes?" + params, {
    signal: AbortSignal.timeout(11000),
  });
  if (response.status === 429 || response.status === 503)
    appleBlockedUntil = Date.now() + Math.max(1, Number(response.headers.get("Retry-After")) || 30) * 1000;
  if (!response.ok) throw new CatalogError(response.status);
  return response.json();
}

async function backupSearch(term: string) {
  const key = term.trim().toLowerCase();
  const cached = backupSearches.get(key);
  if (cached && cached.expires > Date.now()) return cached.results;
  const results = await apple<CatalogAlbum[]>(new URLSearchParams({ term }));
  if (!Array.isArray(results)) throw new CatalogError(502);
  if (backupSearches.size >= 20) backupSearches.delete(backupSearches.keys().next().value!);
  backupSearches.set(key, { results, expires: Date.now() + 300000 });
  return results;
}

// Only explicit searches use the backup. Playback's background lookups stay on MusicBrainz.
export async function searchRotation(query: string) {
  try {
    return await searchCatalog(query);
  } catch (error) {
    if (error instanceof CatalogError && error.status === 400) throw error;
    if (typeof __NETLIFY_CATALOG__ === "undefined" || !__NETLIFY_CATALOG__) throw error;
    return backupSearch(query);
  }
}

export async function loadSelection(item: SpotifyAlbum) {
  if (item.tracks?.items.length) return item;
  try {
    const full = await loadCatalogAlbum(item.id);
    if (full?.tracks?.items.length || !item.id.startsWith("mbg:")) return full;
  } catch (error) {
    if (!item.id.startsWith("mbg:")) throw error;
  }
  if (typeof __NETLIFY_CATALOG__ === "undefined" || !__NETLIFY_CATALOG__) return null;
  const artist = item.artists[0]?.name;
  if (!artist) return null;
  const matches = await backupSearch(artist + " " + item.name);
  const match = matches.find(
    (a) =>
      a.name.toLowerCase() === item.name.toLowerCase() &&
      a.artists[0]?.name.toLowerCase() === artist.toLowerCase(),
  );
  return match ? loadCatalogAlbum(match.id) : null;
}

export async function searchCatalog(query: string): Promise<CatalogAlbum[]> {
  const key = query.trim();
  if (!key) return [];
  const cached = searches.get(key);
  if (cached && cached.expires > Date.now()) return cached.results;
  const data = await musicBrainz<{ "release-groups"?: MusicBrainzReleaseGroup[] }>(
    `/release-group?query=${encodeURIComponent(query.trim())}&limit=25`,
  );
  if (!Array.isArray(data["release-groups"])) throw new CatalogError(502);
  const results = data["release-groups"]
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 20)
    .map((group) => ({
      id: `mbg:${group.id}`,
      name: group.title,
      album_type: group["primary-type"] || "Album",
      artists: groupArtists(group),
      images: [
        {
          url: `https://coverartarchive.org/release-group/${group.id}/front-1200`,
          width: 1200,
          height: 1200,
        },
        { url: `https://coverartarchive.org/release-group/${group.id}/front-250`, width: 250, height: 250 },
      ],
      release_date: group["first-release-date"] || "",
      genres: [],
      total_tracks: 0,
      tracks: { items: [] },
      catalogSource: "musicbrainz" as const,
    }));
  if (searches.size >= 20) searches.delete(searches.keys().next().value!);
  searches.set(key, { expires: Date.now() + 300000, results });
  return results;
}

const pending = new Map<string, Promise<CatalogAlbum | null>>();
export function loadCatalogAlbum(id: string, options: { cacheArtwork?: boolean } = {}) {
  const active = pending.get(id);
  if (active) return active;
  const request = resolveAlbum(id, options).finally(() => pending.delete(id));
  pending.set(id, request);
  return request;
}

async function resolveAlbum(
  id: string,
  options: { cacheArtwork?: boolean } = {},
): Promise<CatalogAlbum | null> {
  const builtIn = defaultAlbums.find((album) => album.id === id);
  if (builtIn) return builtIn;
  const cached = await getCachedAlbum(id);
  if (cached?.tracks.items.length) return cached;
  if (id.startsWith("itunes:")) {
    const album = await apple<CatalogAlbum>(new URLSearchParams({ id: id.slice(7) }));
    if (album.id !== id || !album.tracks?.items?.length) return null;
    return cacheAlbum(album);
  }
  if (id.startsWith("mbg:")) {
    const groupId = id.slice(4);
    const releases = await musicBrainz<{ releases?: MusicBrainzRelease[] }>(
      `/release?release-group=${encodeURIComponent(groupId)}&status=official&limit=25`,
    );
    const release = (releases.releases || []).find((item) => item.country === "US") || releases.releases?.[0];
    if (!release) return null;
    return loadCatalogAlbum(`mb:${release.id}`, options);
  }
  if (!id.startsWith("mb:")) return cached;
  const releaseId = id.slice(3);
  const release = await musicBrainz<MusicBrainzRelease>(
    `/release/${encodeURIComponent(releaseId)}?inc=recordings+artists+labels+release-groups`,
  );
  const album = toAlbum(release, true);
  return cacheAlbum(options.cacheArtwork === false ? album : await cacheCover(album));
}

export async function resolveCurrentlyPlaying(name: string, artist: string) {
  const local = defaultAlbums.find(
    (album) =>
      album.name.toLowerCase() === name.toLowerCase() &&
      album.artists[0]?.name.toLowerCase() === artist.toLowerCase(),
  );
  if (local) return local;
  let results = await searchCatalog(
    `releasegroup:${JSON.stringify(name)} AND artist:${JSON.stringify(artist)}`,
  );
  if (!results.length) results = await searchCatalog(`${name} ${artist}`);
  const match = results.find(
    (result) =>
      result.artists.some((credit) => credit.name.toLowerCase() === artist.toLowerCase()) &&
      result.name.toLowerCase() === name.toLowerCase(),
  );
  if (!match) return null;
  return loadCatalogAlbum(match.id, { cacheArtwork: false });
}
