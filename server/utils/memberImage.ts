import sharp from 'sharp';
import { detectImage } from '../../shared/utils/imageType';

export async function memberImage(input: Buffer, kind: 'avatar' | 'shot' | 'trophy' | 'logo' | 'favicon', animated = false) {
  const type = detectImage(input);
  const avatar = kind === 'avatar';
  const side = { avatar: 320, shot: 1440, trophy: 256, logo: 512, favicon: 96 }[kind];
  if (!type || (type.animated && !animated) || (!avatar && type.kind !== 'webp')) {
    throw createError({ statusCode: 400, message: 'Invalid image format' });
  }
  try {
    const image = sharp(input, { animated: animated && type.animated, limitInputPixels: 16_000_000, failOn: 'warning' });
    const meta = await image.metadata();
    if (meta.format !== type.kind || (meta.pages ?? 1) > (animated ? 120 : 1)
      || meta.width * meta.height > 16_000_000) throw new Error();
    const output = await image.resize({
      width: side, height: kind === 'shot' ? 900 : side,
      fit: kind === 'trophy' ? 'cover' : 'inside', withoutEnlargement: true,
    }).webp({ quality: kind === 'shot' ? 74 : 80, effort: 5 }).toBuffer();
    if (output.length > (animated ? 2048 : 512) * 1024) throw new Error();
    return output;
  } catch {
    throw createError({ statusCode: 400, message: 'Invalid or oversized image' });
  }
}
