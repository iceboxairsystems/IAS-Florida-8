/**
 * Photo processing for uploads (job photos, equipment photos).
 *
 * Every upload is decoded and re-encoded, never stored as sent:
 * - the bytes must decode as a real raster image (JPEG, PNG, WebP, GIF, TIFF, HEIF/AVIF);
 *   SVG and anything else is rejected;
 * - the picture is rotated upright from its EXIF orientation;
 * - ALL metadata is dropped (EXIF, GPS location, camera serials, XMP, IPTC, ICC);
 * - it is resized to fit 2560 px and saved as JPEG (quality 82);
 * - a 480 px JPEG thumbnail is made for lists.
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';

/** Longest side of the stored photo. */
export const IMAGE_MAX_DIMENSION = 2560;
/** Longest side of the thumbnail. */
export const THUMB_MAX_DIMENSION = 480;
export const IMAGE_JPEG_QUALITY = 82;
export const THUMB_JPEG_QUALITY = 75;
/** Refuse decompression bombs: about 100 megapixels. */
export const IMAGE_MAX_INPUT_PIXELS = 100_000_000;

/** Formats we accept as input (as reported by sharp). SVG is deliberately absent. */
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'tiff', 'heif']);

export class InvalidImageError extends Error {
  constructor(message = 'The file is not a supported photo') {
    super(message);
    this.name = 'InvalidImageError';
  }
}

export interface EncodedImage {
  data: Buffer;
  contentType: 'image/jpeg';
  width: number;
  height: number;
  byteSize: number;
  /** sha256 (hex) of `data`, i.e. of the stored bytes. */
  sha256: string;
}

export interface ProcessedImage {
  full: EncodedImage;
  thumb: EncodedImage;
  /** Format detected in the original upload. */
  sourceFormat: string;
}

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

function encoded(data: Buffer, width: number, height: number): EncodedImage {
  return {
    data,
    contentType: 'image/jpeg',
    width,
    height,
    byteSize: data.length,
    sha256: sha256(data),
  };
}

/**
 * Verifies, cleans and re-encodes an uploaded photo.
 * Throws InvalidImageError when the bytes are not an accepted image.
 */
export async function processImage(input: Buffer): Promise<ProcessedImage> {
  if (!input.length) throw new InvalidImageError('The file is empty');

  const options = { failOn: 'error', limitInputPixels: IMAGE_MAX_INPUT_PIXELS } as const;

  let format: string | undefined;
  try {
    const meta = await sharp(input, options).metadata();
    format = meta.format;
    if (!meta.width || !meta.height) throw new InvalidImageError();
  } catch (error) {
    if (error instanceof InvalidImageError) throw error;
    throw new InvalidImageError();
  }
  if (!format || !ACCEPTED_FORMATS.has(format))
    throw new InvalidImageError(
      'This file type is not supported. Use a JPEG, PNG, WebP or HEIC photo',
    );

  try {
    // sharp writes no metadata unless asked to (keepMetadata/withExif), so the output carries no EXIF/GPS.
    const full = await sharp(input, options)
      .autoOrient()
      .resize({
        width: IMAGE_MAX_DIMENSION,
        height: IMAGE_MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .jpeg({ quality: IMAGE_JPEG_QUALITY, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });

    const thumb = await sharp(full.data)
      .resize({
        width: THUMB_MAX_DIMENSION,
        height: THUMB_MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: THUMB_JPEG_QUALITY, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });

    return {
      full: encoded(full.data, full.info.width, full.info.height),
      thumb: encoded(thumb.data, thumb.info.width, thumb.info.height),
      sourceFormat: format,
    };
  } catch {
    throw new InvalidImageError('The photo could not be read. It may be damaged');
  }
}
