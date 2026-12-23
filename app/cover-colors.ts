// Keep the most common tone, then look for a distinct accent in smaller regions.
export function coverColors(pixels: Uint8ClampedArray) {
  const buckets = new Map<number, { r: number; g: number; b: number; count: number }>();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, count: 0 };
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.count++;
    buckets.set(key, bucket);
  }
  const palette = Array.from(buckets.values(), ({ r, g, b, count }) => {
    const rgb = [r / count, g / count, b / count];
    const low = Math.min(...rgb),
      high = Math.max(...rgb);
    return { rgb, count, low, high, chroma: high - low };
  });
  if (!palette.length) return null;
  const weight = (color: (typeof palette)[number]) => color.count * (1 + color.chroma / 100);
  const base = palette.reduce((a, b) => (weight(a) >= weight(b) ? a : b));
  let accent = base,
    best = 0;
  for (const color of palette) {
    if (color === base || color.count < Math.max(3, pixels.length / 1600)) continue;
    const distance = Math.hypot(...color.rgb.map((channel, i) => channel - base.rgb[i]));
    const score = Math.sqrt(color.count) * (12 + Math.min(145, color.chroma)) * Math.min(1, distance / 90);
    if (score > best) {
      best = score;
      accent = color;
    }
  }
  // Lift muted hues while keeping bright and highly saturated covers subdued.
  function tint(color: typeof base, strength: number) {
    const floor = 24 + color.low * 0.31;
    const gain = Math.min(strength, 128 / Math.max(1, color.chroma));
    const channels = color.rgb.map((channel) => Math.round(floor + (channel - color.low) * gain));
    return "rgb(" + channels.join(", ") + ")";
  }
  return [tint(base, 1.2), tint(accent, 1.48)];
}
