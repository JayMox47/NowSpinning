// Public album metadata only. Never forward request headers, credentials or preview audio.
function summary(row) {
  const image = row.artworkUrl100;
  return {
    id: "itunes:" + row.collectionId,
    name: row.collectionName,
    artists: [{ name: row.artistName }],
    images: image ? [{ url: image.replace(/100x100bb/, "600x600bb") }, { url: image }] : [],
    release_date: row.releaseDate || "",
    total_tracks: row.trackCount || 0,
    tracks: { items: [] },
  };
}

export default async function itunes(request) {
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const term = params.get("term")?.trim();
  if (request.method !== "GET" || (id !== null ? !/^\d{1,15}$/.test(id) : !term || term.length > 512))
    return new Response(null, { status: 400 });
  const url = new URL(id ? "https://itunes.apple.com/lookup" : "https://itunes.apple.com/search");
  url.search = new URLSearchParams(
    id
      ? { id, entity: "song", limit: "200", country: "US" }
      : { term, media: "music", entity: "album", limit: "20", country: "US" },
  );
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8500) });
    if (!response.ok)
      return new Response(null, {
        status: response.status,
        headers: { "Cache-Control": "no-store", "Retry-After": response.headers.get("Retry-After") || "30" },
      });
    const { results } = await response.json();
    const albums = results
      .filter(
        (r) =>
          r.wrapperType === "collection" &&
          r.collectionId &&
          r.collectionName &&
          r.artistName &&
          (!id || String(r.collectionId) === id),
      )
      .map(summary);
    if (id) {
      const album = albums[0];
      if (!album) return new Response(null, { status: 404 });
      album.tracks.items = results
        .filter((r) => String(r.collectionId) === id && r.kind === "song" && r.trackName)
        .map((r, i) => ({
          id: "itunes:" + r.trackId,
          name: r.trackName,
          track_number: r.trackNumber || i + 1,
          disc_number: r.discNumber || 1,
          duration_ms: r.trackTimeMillis || 0,
        }))
        .sort((a, b) => a.disc_number - b.disc_number || a.track_number - b.track_number);
      if (!album.tracks.items.length) return new Response(null, { status: 404 });
      album.total_tracks = album.tracks.items.length;
    }
    return Response.json(id ? albums[0] : albums, {
      headers: {
        "Cache-Control": "public, max-age=300",
        "Netlify-CDN-Cache-Control": "public, s-maxage=3600",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
