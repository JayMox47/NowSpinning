import { playbackSchedule } from "./polling";
import { useEffect, useRef, useState } from "react";
import { cacheAlbum, getCachedAlbum, resolveCurrentlyPlaying } from "./catalog";
import type { MusicFrameConfig } from "./config";
import { createLiveAlbumLoader } from "./live-albums";
import { cooldown, getAlbum, getCurrentlyPlaying, isSpotifyConnected, type SpotifyAlbum } from "./spotify";

type Track = NonNullable<NonNullable<Awaited<ReturnType<typeof getCurrentlyPlaying>>>["item"]>;
type Playback = { album: SpotifyAlbum; track: Track; unavailable?: boolean };

export function usePlayback(
  config: MusicFrameConfig | null,
  enabled: boolean,
  setConnected: (connected: boolean) => void,
) {
  const [live, setLive] = useState<Playback | null>(null);
  const clockRef = useRef<ReturnType<typeof playbackSchedule> | null>(null);
  const loaderRef = useRef<ReturnType<typeof createLiveAlbumLoader> | null>(null);
  useEffect(() => {
    if (!config || !enabled) {
      const reset = setTimeout(() => setLive(null), 0);
      return () => clearTimeout(reset);
    }
    const clock = (clockRef.current ??= playbackSchedule(config.pollIntervalMs));
    const settings = config;
    const loader = (loaderRef.current ??= createLiveAlbumLoader(
      async (current) => {
        const cached = await getCachedAlbum(current.id);
        if (cached?.tracks?.items.length) return cached;
        const album = await getAlbum(current.id, config);
        if (album?.tracks?.items.length) void cacheAlbum(album);
        return album;
      },
      async (current) => {
        const full = await resolveCurrentlyPlaying(current.name, current.artists?.[0]?.name || "");
        if (!full?.tracks.items.length) return null;
        const result = { ...current, tracks: full.tracks };
        void cacheAlbum(result);
        return result;
      },
      { retryMs: 60000 },
    ));
    let disposed = false,
      busy = false;
    let timer: number;
    function schedule() {
      window.clearTimeout(timer);
      if (disposed || busy || document.hidden || !navigator.onLine) return;
      timer = window.setTimeout(poll, clock.wait(Date.now(), cooldown()));
    }
    async function poll() {
      if (disposed || busy || document.hidden || !navigator.onLine) return;
      busy = true;
      clock.started(Date.now());
      try {
        const playing = await getCurrentlyPlaying(settings);
        if (disposed || !navigator.onLine) return;
        clock.succeeded();
        const track = playing?.item;
        const current = track?.album;
        if (!playing?.is_playing || !track || !current?.id) {
          setLive(null);
          return;
        }
        const details = loader.get(current.id);
        setLive((prev) => {
          if (
            prev?.album.id === current.id &&
            prev.track.id === track.id &&
            prev.track.track_number === track.track_number &&
            prev.track.disc_number === track.disc_number
          )
            return prev;
          return { album: details || current, track };
        });
        if (!details)
          void loader.load(current).then((full) => {
            if (disposed) return;
            setLive((prev) =>
              !prev || prev.album.id !== current.id || prev.album === full || (!full && prev.unavailable)
                ? prev
                : { ...prev, album: full || current, unavailable: !full },
            );
          });
      } catch {
        // A timeout or a throttle is not a pause. Keep the poster until repeated failures.
        if (clock.failed(Date.now()) >= 3) setLive(null);
      } finally {
        busy = false;
        if (!disposed && !isSpotifyConnected()) {
          setConnected(false);
          setLive(null);
        } else schedule();
      }
    }
    function offline() {
      window.clearTimeout(timer);
      setLive(null);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("online", schedule);
    window.addEventListener("offline", offline);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("online", schedule);
      window.removeEventListener("offline", offline);
    };
  }, [config, enabled, setConnected]);
  return enabled ? live : null;
}
