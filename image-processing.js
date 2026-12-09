const MAX_PIXELS = 40_000_000;
const PIXELS_PER_CHUNK = 262_144;

export function safeFilenamePart(value) {
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
}

function jpegName(file, suffix) {
  const stem = safeFilenamePart(file.name.replace(/\.[^.]+$/, '').trim()) || 'image';
  return stem + safeFilenamePart(suffix) + '.jpg';
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('この形式の画像を読み込めません。'));
    image.src = url;
  });
}

// Keep the same random sequence for the preview and the export.
function randomFor(file) {
  let seed = 2166136261;
  for (const character of file.name + '|' + file.size + '|' + file.lastModified) {
    seed = Math.imul(seed ^ character.charCodeAt(0), 16777619) >>> 0;
  }
  return () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function normalRandom(random) {
  let spare;
  return () => {
    if (spare !== undefined) {
      const value = spare;
      spare = undefined;
      return value;
    }
    const radius = Math.sqrt(-2 * Math.log(1 - random()));
    const angle = 2 * Math.PI * random();
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

async function adjustPixels(context, width, height, file, { noise, jitter }) {
  const random = randomFor(file);
  const gains = Array.from({ length: 3 }, () => 1 + (random() * 2 - 1) * jitter / 100);
  const normal = normalRandom(random);
  const rows = Math.max(1, Math.floor(PIXELS_PER_CHUNK / width));
  let lastYield = performance.now();

  for (let top = 0; top < height; top += rows) {
    const pixels = context.getImageData(0, top, width, Math.min(rows, height - top));
    const { data } = pixels;
    for (let index = 0; index < data.length; index += 4) {
      const offset = noise ? normal() * noise : 0;
      data[index] = data[index] * gains[0] + offset;
      data[index + 1] = data[index + 1] * gains[1] + offset;
      data[index + 2] = data[index + 2] * gains[2] + offset;
    }
    context.putImageData(pixels, 0, top);
    if (top + rows < height && performance.now() - lastYield >= 45) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
}

function encodeJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.type === 'image/jpeg' && blob.size > 0) resolve(blob);
      else reject(new Error('JPEGを書き出せません。画像サイズが端末の上限を超えている可能性があります。'));
    }, 'image/jpeg', quality / 100);
  });
}

export async function convert(file, settings) {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');

  try {
    const image = await loadImage(url);
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width * height > MAX_PIXELS) {
      throw new Error('対応する画像サイズは最大4,000万画素です。');
    }

    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', {
      alpha: false,
      willReadFrequently: Boolean(settings.noise || settings.jitter),
    });
    if (!context) throw new Error('この端末で画像処理用のCanvasを確保できません。');

    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0);
    if (settings.noise || settings.jitter) await adjustPixels(context, width, height, file, settings);

    // Re-encode pixels only. Original EXIF, GPS and XMP are never copied.
    const blob = await encodeJpeg(canvas, settings.quality);
    return { blob, width, height, name: jpegName(file, settings.suffix) };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}
