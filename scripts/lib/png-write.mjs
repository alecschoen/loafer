// A minimal PNG writer and a few image operations, for scripts/screenshots.mjs
// (LOAF-162): no image tools are assumed to be installed. Images are
// {width, height, data} with 4 bytes a pixel (RGBA); fromPng() turns what
// png.mjs decodes into one.
import zlib from 'node:zlib';

export function fromPng(img) {
  if (img.bpp === 4) return {width: img.width, height: img.height, data: Buffer.from(img.data)};
  const data = Buffer.alloc(img.width * img.height * 4);
  for (let i = 0, j = 0; i < img.data.length; i += 3, j += 4) {
    data[j] = img.data[i]; data[j + 1] = img.data[i + 1]; data[j + 2] = img.data[i + 2]; data[j + 3] = 255;
  }
  return {width: img.width, height: img.height, data};
}

export function blank(width, height, rgba = [0, 0, 0, 0]) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return {width, height, data};
}

// The rectangle (x, y, w, h), clamped to the image.
export function crop(img, x, y, w, h) {
  x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y));
  w = Math.min(Math.round(w), img.width - x); h = Math.min(Math.round(h), img.height - y);
  const out = blank(w, h);
  for (let r = 0; r < h; r++) {
    img.data.copy(out.data, r * w * 4, ((y + r) * img.width + x) * 4, ((y + r) * img.width + x + w) * 4);
  }
  return out;
}

// Paste |src| at (x, y), blending by its alpha.
export function paste(dst, src, x, y) {
  for (let r = 0; r < src.height; r++) {
    for (let c = 0; c < src.width; c++) {
      const dx = x + c, dy = y + r;
      if (dx < 0 || dy < 0 || dx >= dst.width || dy >= dst.height) continue;
      const s = (r * src.width + c) * 4, d = (dy * dst.width + dx) * 4;
      const a = src.data[s + 3] / 255;
      for (let k = 0; k < 3; k++) dst.data[d + k] = Math.round(src.data[s + k] * a + dst.data[d + k] * (1 - a));
      dst.data[d + 3] = Math.max(dst.data[d + 3], src.data[s + 3]);
    }
  }
  return dst;
}

// Half the size, each pixel the average of four.
export function half(img) {
  const w = img.width >> 1, h = img.height >> 1, out = blank(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let k = 0; k < 4; k++) {
        const at = (yy, xx) => img.data[((2 * y + yy) * img.width + 2 * x + xx) * 4 + k];
        out.data[(y * w + x) * 4 + k] = (at(0, 0) + at(0, 1) + at(1, 0) + at(1, 1) + 2) >> 2;
      }
    }
  }
  return out;
}

// Images next to each other, |gap| px apart, on a transparent background,
// aligned to the top.
export function sideBySide(imgs, gap = 40) {
  const width = imgs.reduce((s, i) => s + i.width, 0) + gap * (imgs.length - 1);
  const out = blank(width, Math.max(...imgs.map(i => i.height)));
  let x = 0;
  for (const i of imgs) { paste(out, i, x, 0); x += i.width + gap; }
  return out;
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// An RGBA PNG, each row with the Paeth filter (small for screenshots).
export function encodePng(img) {
  const {width, height, data} = img, stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 4;
    for (let i = 0; i < stride; i++) {
      const v = data[y * stride + i];
      const a = i >= 4 ? data[y * stride + i - 4] : 0;
      const b = y ? data[(y - 1) * stride + i] : 0;
      const c = y && i >= 4 ? data[(y - 1) * stride + i - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      raw[y * (stride + 1) + 1 + i] = (v - pred) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
                        chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, {level: 9})), chunk('IEND', Buffer.alloc(0))]);
}
