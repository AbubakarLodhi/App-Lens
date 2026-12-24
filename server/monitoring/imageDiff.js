/**
 * Pixel diff between two PNGs, computed in a headless Chromium canvas (Playwright)
 * (reuses the browser AppLens already launches — no native image libraries).
 *
 * Returns the mismatch percentage, changed regions and a diff PNG where
 * changed pixels are red over a faded copy of the current screenshot.
 */

const PIXEL_THRESHOLD = 0.1; // 0..1 colour distance per pixel, like pixelmatch's default
const REGION_CELL = 32; // px grid used to group changes into boxes

export async function diffImages(browser, baselinePng, currentPng) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setContent("<!DOCTYPE html><html><body></body></html>");
    const out = await page.evaluate(
      async ({ aB64, bB64, threshold, cell }) => {
        const load = (b64) =>
          new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("Could not decode screenshot"));
            img.src = `data:image/png;base64,${b64}`;
          });
        const [a, b] = await Promise.all([load(aB64), load(bB64)]);
        const w = Math.max(a.width, b.width);
        const h = Math.max(a.height, b.height);

        const pixels = (img) => {
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0);
          return ctx.getImageData(0, 0, w, h).data;
        };
        const pa = pixels(a);
        const pb = pixels(b);

        const out = document.createElement("canvas");
        out.width = w;
        out.height = h;
        const octx = out.getContext("2d");
        const diff = octx.createImageData(w, h);
        const d = diff.data;

        // Max YIQ delta is ~35215; scale threshold like pixelmatch.
        const maxDelta = 35215 * threshold * threshold;
        const cols = Math.ceil(w / cell);
        const rows = Math.ceil(h / cell);
        const cells = new Uint8Array(cols * rows);
        let mismatched = 0;

        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const r1 = pa[i], g1 = pa[i + 1], b1 = pa[i + 2];
            const r2 = pb[i], g2 = pb[i + 1], b2 = pb[i + 2];
            const outside = x >= a.width || y >= a.height || x >= b.width || y >= b.height;
            const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
            const yy = dr * 0.29889531 + dg * 0.58662247 + db * 0.11448223;
            const ii = dr * 0.59597799 - dg * 0.2741761 - db * 0.32180189;
            const qq = dr * 0.21147017 - dg * 0.52261711 + db * 0.31114694;
            const delta = 0.5053 * yy * yy + 0.299 * ii * ii + 0.1957 * qq * qq;

            if (outside || delta > maxDelta) {
              mismatched++;
              d[i] = 255; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = 255;
              cells[Math.floor(y / cell) * cols + Math.floor(x / cell)] = 1;
            } else {
              const gray = 255 - (255 - (r2 * 0.3 + g2 * 0.59 + b2 * 0.11)) * 0.25;
              d[i] = gray; d[i + 1] = gray; d[i + 2] = gray; d[i + 3] = 255;
            }
          }
        }
        octx.putImageData(diff, 0, 0);

        // Merge changed cells into bounding boxes (flood fill over the grid).
        const regions = [];
        const visited = new Uint8Array(cells.length);
        for (let start = 0; start < cells.length; start++) {
          if (!cells[start] || visited[start]) continue;
          let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
          const stack = [start];
          visited[start] = 1;
          while (stack.length) {
            const idx = stack.pop();
            const cx = idx % cols, cy = Math.floor(idx / cols);
            minX = Math.min(minX, cx); maxX = Math.max(maxX, cx);
            minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                const nx = cx + dx, ny = cy + dy;
                if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
                const n = ny * cols + nx;
                if (cells[n] && !visited[n]) { visited[n] = 1; stack.push(n); }
              }
            }
          }
          regions.push({
            x: minX * cell,
            y: minY * cell,
            width: Math.min(w, (maxX + 1) * cell) - minX * cell,
            height: Math.min(h, (maxY + 1) * cell) - minY * cell,
          });
        }
        regions.sort((r1, r2) => r2.width * r2.height - r1.width * r1.height);

        // Outline the largest regions on the diff image.
        octx.strokeStyle = "rgba(220, 38, 38, 0.9)";
        octx.lineWidth = 3;
        for (const r of regions.slice(0, 12)) octx.strokeRect(r.x, r.y, r.width, r.height);

        return {
          width: w,
          height: h,
          mismatchedPixels: mismatched,
          mismatchPercent: (mismatched / (w * h)) * 100,
          sizeChanged: a.width !== b.width || a.height !== b.height,
          regions: regions.slice(0, 20),
          diffDataUrl: out.toDataURL("image/png"),
        };
      },
      {
        aB64: baselinePng.toString("base64"),
        bB64: currentPng.toString("base64"),
        threshold: PIXEL_THRESHOLD,
        cell: REGION_CELL,
      },
    );

    const { diffDataUrl, ...stats } = out;
    return {
      ...stats,
      mismatchPercent: Math.round(stats.mismatchPercent * 1000) / 1000,
      diffPng: Buffer.from(diffDataUrl.split(",")[1], "base64"),
    };
  } finally {
    await context.close().catch(() => {});
  }
}
