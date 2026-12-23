"use client";

import { useCallback, memo, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import Image from "next/image";
import { getConfig, type MusicFrameConfig } from "./config";
import {
  beginSpotifyLogin,
  completeSpotifyLogin,
  disconnectSpotify,
  getAlbum,
  isSpotifyConnected,
  type SpotifyAlbum,
} from "./spotify";
import {
  cacheAlbum,
  CatalogError,
  defaultAlbumIds,
  loadCatalogAlbum,
  defaultAlbums,
  getCachedAlbum,
  searchRotation,
  loadSelection,
} from "./catalog";
import { usePlayback } from "./usePlayback";
import { coverColors } from "./cover-colors";
import { activeIndex } from "./tracks";

const demoAlbum: SpotifyAlbum = {
  id: "demo",
  name: "Chromatic Nocturne",
  artists: [{ name: "The Midnight Assembly" }],
  images: [],
  release_date: "1978-09-22",
  label: "Arcline Records",
  genres: ["Ambient soul"],
  total_tracks: 10,
  tracks: {
    items: [
      "First Light",
      "Soft Geometry",
      "Mercury Glass",
      "June in Reverse",
      "Still Life",
      "Afterimage",
      "Blue Hour",
      "Inner Sleeve",
      "Low Orbit",
      "Chromatic Nocturne",
    ].map((name, i) => ({ id: String(i), name, track_number: i + 1, disc_number: 1, duration_ms: 0 })),
  },
};

type DrawerView = "rotation" | "edit";

const ALBUMS_KEY = "music-frame.standby-albums";
const INTERVAL_KEY = "music-frame.rotation-interval";

const shuffled = <T,>(items: T[]) => {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const swapWith = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapWith]] = [copy[swapWith], copy[index]];
  }
  return copy;
};

function updateAccent(image: HTMLImageElement) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 36;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, 36, 36);
    const pixels = ctx.getImageData(0, 0, 36, 36).data;
    const colors = coverColors(pixels);
    if (!colors) return;
    const root = document.documentElement;
    root.style.setProperty("--color-one", colors[0]);
    root.style.setProperty("--color-two", colors[1]);
  } catch {
    /* A remote image may disallow canvas reads; keep the current accent. */
  }
}
const icons = {
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  add: "M5 12h14M12 5v14",
  remove: "M5 12h14",
  rotation: "M3 5v14M7 5v14M11 5v14M15 5l5 14",
  fullscreen: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  next: "M5 5l10 7-10 7zM19 5v14",
  pin: "M9 4h6v5l3 4v1H6v-1l3-4zM12 14v7",
  close: "M6 6l12 12M6 18L18 6",
  search: "M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  spotify: "M4 9q8-3 16 1M5 13q7-2.5 14 1M6 17q6-2 11 1",
};
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === "spotify" && <circle cx="12" cy="12" r="11.5" fill="#56de88" stroke="none" />}
      <path d={icons[name]} stroke={name === "spotify" ? "#111" : undefined} />
    </svg>
  );
}
function Art({ album }: { album: SpotifyAlbum }) {
  const [failed, setFailed] = useState(0);
  const src = album.images?.[0]?.url;
  if (!src || failed > 1)
    return (
      <div className="record">
        <span>{album.artists[0]?.name}</span>
      </div>
    );
  return (
    <Image
      className="cover-image"
      src={src}
      alt={album.name + " album cover"}
      fill
      unoptimized
      loading="eager"
      crossOrigin={failed ? undefined : "anonymous"}
      onLoad={(e) => {
        if (!failed) updateAccent(e.currentTarget);
      }}
      onError={() => setFailed(failed + 1)}
    />
  );
}
const pad = (value: number) => String(value).padStart(2, "0");
const duration = (ms: number) => Math.floor(ms / 60000) + ":" + pad(Math.floor(ms / 1000) % 60);
const Poster = memo(function Poster({
  album,
  live,
}: {
  album: SpotifyAlbum;
  live: ReturnType<typeof usePlayback>;
}) {
  const tracks = album.tracks?.items || [];
  const count = tracks.length || album.total_tracks;
  const index = activeIndex(tracks, live?.track);
  const rows = Math.max(1, Math.ceil(count / 2));
  const style = {
    "--rows": rows,
    "--size": album.name.length > 32 ? ".63" : album.name.length > 18 ? ".8" : "1",
  } as CSSProperties;
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const item = el.children[index] as HTMLElement | undefined;
    el.scrollTop = item ? item.offsetTop - el.clientHeight / 2 + item.offsetHeight / 2 : 0;
  }, [album.id, index]);
  return (
    <section className="poster" style={style}>
      <div className="art-wrap">
        {album.id.startsWith("itunes:") ? (
          <a
            href={"https://music.apple.com/us/album/" + album.id.slice(7)}
            target="_blank"
            rel="noreferrer"
            aria-label={"View " + album.name + " on Apple Music"}
          >
            <Art key={album.id} album={album} />
          </a>
        ) : (
          <Art key={album.images?.[0]?.url || album.id} album={album} />
        )}
      </div>
      <div className="info">
        <h1 aria-live="polite">{album.name}</h1>
        <p className="artist" title={album.label}>
          {album.artists.map((a) => a.name).join(", ")}
        </p>
        {!tracks.length && live && (
          <p className="loading">
            {live.track.name} · {live.unavailable ? "Tracklist unavailable" : "Loading tracks…"}
          </p>
        )}
        <ol ref={list} className={"tracks " + (count <= 8 ? "short" : count > 24 ? "dense" : "")}>
          {tracks.map((track, i) => (
            <li key={track.id + "-" + i} aria-current={index === i ? "true" : undefined} title={track.name}>
              {index === i ? (
                <span className="bars" aria-label="Currently playing">
                  <i />
                  <i />
                  <i />
                </span>
              ) : (
                <span className="number">{pad(i + 1)}</span>
              )}
              <span className="song">{track.name}</span>
              <span className="time">{track.duration_ms > 0 ? duration(track.duration_ms) : ""}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
});

const builtins = new Map(defaultAlbums.map((a) => [a.id, a]));
const intervals = new Map([
  [15000, "15 seconds"],
  [30000, "30 seconds"],
  [60000, "1 minute"],
  [120000, "2 minutes"],
  [300000, "5 minutes"],
  [600000, "10 minutes"],
  [3600000, "1 hour"],
  [10800000, "3 hours"],
  [43200000, "12 hours"],
  [86400000, "24 hours"],
]);
function Thumbnail({ item }: { item: SpotifyAlbum }) {
  const src = (
    item.images[0]?.url.startsWith("data:")
      ? item.images[0]
      : item.images[2] || item.images[1] || item.images[0]
  )?.url;
  return (
    <span className="thumb">
      {src ? (
        <Image
          src={src}
          loading="lazy"
          width={200}
          height={200}
          unoptimized
          alt=""
          onError={(e) => {
            e.currentTarget.hidden = true;
          }}
        />
      ) : (
        "♪"
      )}
    </span>
  );
}
export default function MusicPoster() {
  const [config, setConfig] = useState<MusicFrameConfig | null>(null);
  const [connected, setConnected] = useState(false);
  const [pinned, setPinned] = useState<SpotifyAlbum | null>(null);
  const live = usePlayback(config, connected && !pinned, setConnected);
  const [standby, setStandby] = useState(defaultAlbums[0]);
  const [ids, setIds] = useState<string[]>([]);
  const [ms, setMs] = useState(30000);
  const [notice, setNotice] = useState("");
  const [visible, setVisible] = useState(true);
  const [view, setView] = useState<DrawerView | null>(null);
  const [saved, setSaved] = useState<SpotifyAlbum[]>([]);
  const [query, setQuery] = useState("");
  const [searchError, setSearchError] = useState("");
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<SpotifyAlbum[]>([]);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const operation = useRef(0);
  const queue = useRef<string[]>([]);
  const generation = useRef(0);
  const last = useRef("");
  const auto = !live && !pinned;
  const album = pinned || live?.album || standby;
  useEffect(() => {
    let attempts = 0;
    let timer: number;
    function initialize() {
      if (!window.MUSIC_FRAME_CONFIG && attempts++ < 20) {
        timer = window.setTimeout(initialize, 100);
        return;
      }
      const cfg = getConfig();
      let selected = cfg.standbyAlbumIds;
      let delay = cfg.carouselIntervalMs;
      try {
        const stored = JSON.parse(localStorage.getItem(ALBUMS_KEY) || "null");
        if (Array.isArray(stored)) selected = stored.filter((id) => typeof id === "string" && id);
        const interval = Number(localStorage.getItem(INTERVAL_KEY));
        if (interval >= 10000 && interval <= 2147483647) delay = interval;
      } catch {
        /* use config */
      }
      setIds([...new Set(selected)]);
      setMs(Math.max(10000, delay));
      setConfig(cfg);
      completeSpotifyLogin(cfg)
        .catch(() => setNotice("Spotify sign-in could not be completed."))
        .finally(() => setConnected(isSpotifyConnected()));
    }
    timer = window.setTimeout(initialize, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const advance = useCallback(async () => {
    const request = ++generation.current;
    if (!ids.length) {
      setStandby(demoAlbum);
      last.current = "";
      return;
    }
    if (!queue.current.length) {
      queue.current = shuffled(ids);
      const q = queue.current;
      if (q.length > 1 && q[0] === last.current) [q[0], q[1]] = [q[1], q[0]];
    }
    const id = queue.current.shift()!;
    try {
      let next = await loadCatalogAlbum(id);
      if (!next && connected && config && !id.includes(":")) {
        next = await getAlbum(id, config);
        if (next) void cacheAlbum(next);
      }
      if (next && request === generation.current) {
        last.current = id;
        setStandby(next);
      }
    } catch {
      /* keep the previous cover until the next rotation */
    }
  }, [ids, connected, config]);
  useEffect(() => {
    queue.current = [];
    if (config && auto && !ids.includes(last.current)) void Promise.resolve().then(advance);
    const guard = generation;
    return () => {
      guard.current++;
    };
  }, [advance, config, auto, ids]);
  useEffect(() => {
    if (!auto || !ids.length || (ids.length === 1 && standby.id === ids[0])) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void advance();
    }, ms);
    return () => window.clearInterval(timer);
  }, [auto, ids, ms, advance, standby]);
  useEffect(() => {
    let timer: number;
    function reveal() {
      setVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setVisible(false), 3000);
    }
    const events = ["pointermove", "pointerdown", "keydown"];
    events.forEach((e) => window.addEventListener(e, reveal, { passive: true }));
    reveal();
    return () => {
      events.forEach((e) => window.removeEventListener(e, reveal));
      window.clearTimeout(timer);
    };
  }, [view]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!view) return;
    dialog.current?.showModal();
    let disposed = false;
    const custom = ids.filter((id) => !builtins.has(id));
    Promise.all(custom.map(getCachedAlbum)).then((items) => {
      if (!disposed) setSaved(items.filter((a): a is SpotifyAlbum => !!a));
    });
    return () => {
      disposed = true;
    };
  }, [view, ids]);
  function switchView(next: DrawerView | null) {
    operation.current++;
    setBusy(false);
    setSearchError("");
    setTerm("");
    setQuery("");
    setResults([]);
    setView(next);
    if (!next) dialog.current?.close();
  }
  function save(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      setNotice("Storage unavailable. Changes will last for this session.");
    }
  }
  function saveIds(next: string[]) {
    setIds(next);
    save(ALBUMS_KEY, JSON.stringify(next));
  }
  async function connect() {
    if (!config) return;
    if (connected) {
      disconnectSpotify();
      setConnected(false);
    } else if (!config.spotifyClientId || config.spotifyClientId.includes("YOUR_"))
      setNotice("Add your Spotify Client ID in public/config.js.");
    else
      try {
        await beginSpotifyLogin(config);
      } catch {
        setNotice("Unable to start Spotify sign-in. Check browser storage and HTTPS.");
      }
  }
  async function search(e: FormEvent) {
    e.preventDefault();
    if (view !== "rotation" || busy || !query.trim()) return;
    const version = ++operation.current;
    setBusy(true);
    setSearchError("");
    setTerm("");
    setResults([]);
    try {
      const found = await searchRotation(query);
      if (version === operation.current) {
        setResults(found);
        setTerm(query.trim());
      }
    } catch (error) {
      if (version !== operation.current) return;
      const status = error instanceof CatalogError ? error.status : 0;
      setSearchError(
        !navigator.onLine
          ? "Offline"
          : status === 400
            ? "Try a shorter search."
            : status === 429 || status === 503
              ? "Search temporarily limited."
              : "Online search failed.",
      );
    } finally {
      if (version === operation.current) setBusy(false);
    }
  }
  async function choose(item: SpotifyAlbum, action: "pin" | "add") {
    if (busy) return;
    const version = ++operation.current;
    setBusy(true);
    try {
      const full = await loadSelection(item);
      if (version !== operation.current) return;
      if (!full?.tracks.items.length) throw new Error();
      if (action === "pin") {
        setPinned(full);
        switchView(null);
      } else if (ids.includes(full.id)) setNotice("Already in rotation.");
      else {
        saveIds([...ids, full.id]);
        switchView("rotation");
        setNotice(full.name + " added.");
      }
    } catch {
      if (version === operation.current) setNotice("Couldn’t load this album.");
    } finally {
      if (version === operation.current) setBusy(false);
    }
  }
  const message = notice && (
    <button className="notice" onClick={() => setNotice("")}>
      <span role="status">{notice}</span>
      <Icon name="close" />
    </button>
  );
  const library = new Map(saved.map((a) => [a.id, a] as const));
  if (standby.id !== "demo") library.set(standby.id, standby);
  const lookup = (id: string) => builtins.get(id) || library.get(id);
  const matching = view
    ? ids.filter((id) => {
        const a = lookup(id);
        return (
          !query.trim() ||
          [a?.name, ...(a?.artists.map((t) => t.name) || [])]
            .join(" ")
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        );
      })
    : [];
  return (
    <main className={"kiosk " + (!visible && !view ? "idle" : "")}>
      <Poster album={album} live={live} />
      <nav aria-label="Display controls">
        <button onClick={() => switchView("rotation")} aria-label="Open rotation settings">
          <Icon name="rotation" />
          Rotation
        </button>
        {pinned ? (
          <button onClick={() => setPinned(null)}>Resume</button>
        ) : auto && ids.length > 1 ? (
          <button onClick={advance} aria-label="Next album">
            <Icon name="next" />
          </button>
        ) : null}
        <button onClick={connect}>
          <Icon name="spotify" />
          {connected ? "Disconnect" : "Connect Spotify"}
        </button>
        <button
          aria-label="Toggle fullscreen"
          onClick={async () => {
            try {
              if (document.fullscreenElement) await document.exitFullscreen();
              else await document.documentElement.requestFullscreen();
            } catch {
              setNotice("Fullscreen unavailable. On iPhone, add this site to your Home Screen.");
            }
          }}
        >
          <Icon name="fullscreen" />
        </button>
      </nav>
      {!view && message}
      <dialog
        ref={dialog}
        aria-labelledby="heading"
        onCancel={() => switchView(null)}
        onPointerDown={(e) => {
          if (e.target === dialog.current) switchView(null);
        }}
      >
        {view && (
          <div className="panel">
            <div className="head">
              <h2 id="heading">Rotation</h2>
              <label className="interval">
                <Icon name="clock" />
                <select
                  aria-label="Change album every"
                  value={ms}
                  onChange={(e) => {
                    setMs(Number(e.target.value));
                    save(INTERVAL_KEY, e.target.value);
                  }}
                >
                  {!intervals.has(ms) && <option value={ms}>{ms / 1000} seconds</option>}
                  {[...intervals].map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="edit"
                disabled={busy}
                aria-pressed={view === "edit"}
                onClick={() => switchView(view === "edit" ? "rotation" : "edit")}
              >
                {view === "edit" ? "Done" : "Edit"}
              </button>
              <button className="dismiss" aria-label="Close rotation" onClick={() => switchView(null)}>
                <Icon name="close" />
              </button>
            </div>
            <div className="tools">
              <form onSubmit={search}>
                <Icon name="search" />
                <input
                  type="search"
                  aria-label="Search albums"
                  placeholder="Album or artist"
                  value={query}
                  disabled={busy}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setSearchError("");
                    setTerm("");
                    setResults([]);
                  }}
                />
                {view === "rotation" && query.trim() && <button disabled={busy}>Search online</button>}
              </form>
              {view === "edit" ? (
                <button
                  className="restore"
                  onClick={() => {
                    if (window.confirm("Replace your rotation with the built-in collection?")) {
                      saveIds([...defaultAlbumIds]);
                      switchView("rotation");
                    }
                  }}
                >
                  Restore defaults
                </button>
              ) : (
                pinned && (
                  <button
                    onClick={() => {
                      setPinned(null);
                      switchView(null);
                    }}
                  >
                    Resume
                  </button>
                )
              )}
            </div>
            <div className="scroll" key={term + view}>
              {busy ? (
                <p role="status">Loading…</p>
              ) : (
                <>
                  {searchError ? (
                    <p role="alert">{searchError}</p>
                  ) : (
                    !(term ? results : matching).length && (
                      <p>{term ? "No matches" : query ? "No saved matches" : "Rotation is empty"}</p>
                    )
                  )}
                  <div className="shelf">
                    {(term ? results.map((a) => a.id) : matching).map((id, index) => {
                      const item = term ? results[index] : lookup(id);
                      const name = item?.name || id;
                      const artist = item?.artists.map((a) => a.name).join(", ");
                      const editing = view === "edit";
                      const isPinned = pinned?.id === id;
                      const action = editing ? "Remove" : isPinned ? "Unpin" : "Pin";
                      return (
                        <div className="album-tile" key={id}>
                          <button
                            className="cover-choice"
                            title={action + " " + name}
                            aria-label={action + " " + name + (artist ? " by " + artist : "")}
                            disabled={!editing && !item}
                            onClick={() => {
                              if (editing) saveIds(ids.filter((key) => key !== id));
                              else if (isPinned) {
                                setPinned(null);
                                switchView(null);
                              } else if (item) void choose(item, "pin");
                            }}
                          >
                            {item ? <Thumbnail item={item} /> : <span className="thumb">♪</span>}
                            <span className={"tile-icon " + (editing ? "minus" : isPinned ? "fixed" : "")}>
                              <Icon name={editing ? "remove" : "pin"} />
                            </span>
                            <strong>{name}</strong>
                            <small>{artist || "Unavailable"}</small>
                          </button>
                          {term && item && !ids.includes(id) && (
                            <button
                              className="add"
                              title="Add to rotation"
                              aria-label={"Add " + name + " to rotation"}
                              onClick={() => choose(item, "add")}
                            >
                              <Icon name="add" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
            {message}
          </div>
        )}
      </dialog>
    </main>
  );
}
