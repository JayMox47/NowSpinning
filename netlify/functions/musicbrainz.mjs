// Only expose the three public catalog operations used by the frame.
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
let nextRequestAt = 0;

function catalogUrl(path) {
  const [route, query] = path.split("?");
  const params = new URLSearchParams(query);
  const base = "https://musicbrainz.org/ws/2";
  if (route === "/release-group") {
    const term = params.get("query")?.trim();
    if (!term || term.length > 512) return null;
    return base + "/release-group?" + new URLSearchParams({ query: term, limit: "25", fmt: "json" });
  }
  const group = params.get("release-group");
  if (route === "/release" && uuid.test(group)) {
    return base + "/release?release-group=" + group + "&status=official&limit=25&fmt=json";
  }
  const id = route.slice("/release/".length);
  if (route.startsWith("/release/") && uuid.test(id)) {
    return base + "/release/" + id + "?inc=recordings+artists+labels+release-groups&fmt=json";
  }
  return null;
}

function unavailable(status, seconds) {
  return Response.json(
    { status },
    {
      status,
      headers: { "Cache-Control": "no-store", ...(seconds ? { "Retry-After": String(seconds) } : {}) },
    },
  );
}

export default async function musicbrainz(request) {
  if (request.method !== "GET") return unavailable(405);
  const url = catalogUrl(new URL(request.url).searchParams.get("path") || "");
  if (!url) return unavailable(400);
  const wait = nextRequestAt - Date.now();
  if (wait > 0) return unavailable(429, Math.ceil(wait / 1000));
  nextRequestAt = Date.now() + 1050;
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "NowSpinning/1.0 ( https://github.com/JayMox47/NowSpinning )",
      },
      signal: AbortSignal.timeout(9000),
    });
    if (response.status === 429 || response.status === 503) {
      const delay = Math.max(1, Number(response.headers.get("retry-after")) || 30);
      nextRequestAt = Date.now() + delay * 1000;
      return unavailable(response.status, delay);
    }
    if (!response.ok) return unavailable(response.status);
    const data = await response.json();
    if (!data || data.error) return unavailable(502);
    return Response.json(data, {
      headers: {
        "Cache-Control": "public, max-age=300",
        "Netlify-CDN-Cache-Control": "public, s-maxage=3600",
      },
    });
  } catch (error) {
    return unavailable(error.name === "TimeoutError" ? 504 : 502);
  }
}
