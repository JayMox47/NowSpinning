import type { SpotifyTrack } from "./spotify";

const normalize = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .split(/\s+(?:feat(?:uring)?|ft)\.?\s+|\s+[-–—]\s+(?:remaster|live|edit|mix|version|mono|stereo)/i)[0]
    .replace(/[^\p{L}\p{N}]+/gu, "");

export function activeIndex(tracks: SpotifyTrack[], current?: Partial<SpotifyTrack>) {
  if (!current) return -1;
  const exact = tracks.findIndex((t) => t.id && t.id === current.id);
  if (exact >= 0) return exact;
  const position = tracks.findIndex(
    (t) =>
      t.track_number === current.track_number &&
      (!current.disc_number || t.disc_number === current.disc_number),
  );
  const title = normalize(current.name || "");
  if (!title || (position >= 0 && normalize(tracks[position].name) === title)) return position;
  const named = tracks.findIndex((t) => normalize(t.name) === title);
  return named >= 0 ? named : position;
}
