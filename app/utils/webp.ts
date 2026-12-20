import { detectImage } from '~~/shared/utils/imageType';

const limits = {
  logo: [512, 512, .89], favicon: [96, 96, .9],
  trophy: [256, 256, .85], poster: [500, 900, .82], banner: [1920, 1080, .8],
  shot: [1440, 900, .78], avatar: [320, 320, .82],
} as const;

// Rebuild from decoded pixels, without the original name or metadata.
export async function toWebP(source: Blob, kind: keyof typeof limits): Promise<File> {
  const [width, height, quality] = limits[kind];
  if (!source.size || source.size > 10 * 1024 ** 2) throw new Error('Invalid image size');
  if (kind === 'trophy') {
    const type = detectImage(new Uint8Array(await source.arrayBuffer()));
    if (!type || type.animated) throw new Error('Unsupported image');
  }
  // The image element can decode ICO and SVGs without intrinsic dimensions.
  // Keep the source in an image context and only send re-encoded canvas pixels.
  const brand = kind === 'logo' || kind === 'favicon';
  const url = brand ? URL.createObjectURL(source) : undefined;
  let bitmap: HTMLImageElement | ImageBitmap | undefined;
  try {
    if (url) {
      bitmap = new Image();
      bitmap.src = url;
      await bitmap.decode();
    } else {
      bitmap = await createImageBitmap(source);
    }
    return await encodePixels(bitmap, width, height, quality, kind);
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (bitmap && 'close' in bitmap) bitmap.close();
  }
}

async function encodePixels(bitmap: ImageBitmap | HTMLImageElement, width: number, height: number, quality: number, kind: keyof typeof limits) {
  const canvas = document.createElement('canvas');
  try {
    if (bitmap.width * bitmap.height > 50_000_000) throw new Error('Image too large');
    const side = Math.min(bitmap.width, bitmap.height);
    const w = kind === 'trophy' ? side : bitmap.width;
    const h = kind === 'trophy' ? side : bitmap.height;
    const scale = Math.min(1, width / w, height / h);
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing unavailable');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, (bitmap.width - w) / 2, (bitmap.height - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    if (!blob || blob.type !== 'image/webp') throw new Error('WebP encoding unavailable');
    return new File([blob], kind + '.webp', { type: blob.type });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function avatarFile(file: File) {
  if (!file.size || file.size > 10 * 1024 ** 2) throw new Error('Invalid image size');
  const type = detectImage(new Uint8Array(await file.arrayBuffer()));
  if (!type) throw new Error('Unsupported image');
  // Drawing animations to canvas would silently discard every frame but the first.
  if (type.animated) {
    if (file.size > 2 * 1024 ** 2) throw new Error('Animation too large');
    return file;
  }
  return toWebP(file, 'avatar');
}
