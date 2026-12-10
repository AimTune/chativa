/**
 * Turn widget frames (PNGs with alpha) into an animated GIF with transparent
 * corners. Pure JS (gifenc + pngjs), so it runs the same locally and in CI.
 *
 * GIF transparency is on/off per pixel: pixels with alpha < 128 become the
 * transparent colour, the rest are drawn opaque. Frames of different sizes
 * (the widget grew or shrank) are placed top-left on a canvas as large as the
 * largest frame.
 */
import { readFileSync, writeFileSync } from "node:fs";

/**
 * @param {{path: string, delay: number}[]} frames  PNG files and how long each is shown (ms)
 * @param {string} outPath
 * @param {object} gifenc   the gifenc module
 * @param {object} pngjs    the pngjs module
 * @param {{maxWidth?: number}} [options]  frames wider than this are downscaled (default 480)
 */
export function framesToGif(frames, outPath, gifenc, pngjs, options = {}) {
  const { GIFEncoder, quantize, applyPalette } = gifenc;
  const { PNG } = pngjs;
  const maxWidth = options.maxWidth ?? 480;

  const images = frames.map((f) => PNG.sync.read(readFileSync(f.path)));
  const srcW = Math.max(...images.map((i) => i.width));
  const srcH = Math.max(...images.map((i) => i.height));
  const scale = Math.min(1, maxWidth / srcW);
  const W = Math.round(srcW * scale);
  const H = Math.round(srcH * scale);

  // Nearest-neighbour downscale onto a transparent canvas.
  const toCanvas = (img) => {
    const out = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) {
      const sy = Math.floor(y / scale);
      if (sy >= img.height) continue;
      for (let x = 0; x < W; x++) {
        const sx = Math.floor(x / scale);
        if (sx >= img.width) continue;
        const s = (sy * img.width + sx) * 4;
        const d = (y * W + x) * 4;
        out[d] = img.data[s];
        out[d + 1] = img.data[s + 1];
        out[d + 2] = img.data[s + 2];
        out[d + 3] = img.data[s + 3];
      }
    }
    return out;
  };

  const gif = GIFEncoder();
  images.forEach((img, i) => {
    const rgba = toCanvas(img);
    const palette = quantize(rgba, 256, { format: "rgba4444", oneBitAlpha: true, clearAlpha: true, clearAlphaThreshold: 127 });
    const index = applyPalette(rgba, palette, "rgba4444");
    const transparentIndex = palette.findIndex((c) => c[3] === 0);
    gif.writeFrame(index, W, H, {
      palette,
      delay: Math.max(20, Math.round(frames[i].delay)),
      transparent: transparentIndex >= 0,
      transparentIndex: Math.max(0, transparentIndex),
      dispose: 2, // clear to transparent between frames, so corners never keep old pixels
      repeat: 0,
    });
  });
  gif.finish();
  writeFileSync(outPath, gif.bytes());
  return { width: W, height: H, frames: images.length };
}
