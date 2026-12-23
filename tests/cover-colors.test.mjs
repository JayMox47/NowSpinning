import test from "node:test";
import assert from "node:assert/strict";
import { coverColors } from "../app/cover-colors.ts";

const sample = (...groups) =>
  new Uint8ClampedArray(
    groups.flatMap(([n, ...rgb]) =>
      Array(n)
        .fill([...rgb, 255])
        .flat(),
    ),
  );
test("small areas of color survive dominant black and white regions", () => {
  const [base, accent] = coverColors(sample([900, 10, 10, 10], [366, 240, 240, 240], [30, 30, 90, 155]));
  const [r, g, b] = accent.match(/\d+/g).map(Number);
  assert.equal(base, "rgb(27, 27, 27)");
  assert.ok(b > g && g > r && b - r === 128);
});
test("monochrome covers stay neutral and ignore isolated noise", () => {
  const colors = coverColors(sample([900, 18, 18, 18], [395, 230, 230, 230], [1, 255, 0, 0]));
  for (const color of colors) assert.equal(new Set(color.match(/\d+/g)).size, 1);
  assert.equal(coverColors(new Uint8ClampedArray(16)), null);
});
