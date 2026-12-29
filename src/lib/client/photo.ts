"use client";

/** Profile photos are saved as a square of at most this many pixels: sharp on any screen, small to load. */
export const AVATAR_PX = 512;
/** Profile banners are saved three times as wide as they are tall, at most this size. */
export const BANNER = { width: 1500, height: 500 } as const;

type Box = { x: number; y: number; width: number; height: number };

/**
 * The largest centred part of a picture with the wanted shape (`wide` units across for every `tall` units down):
 * where it starts and how big it is. A picture that is too wide loses its sides; one that is too tall loses top and bottom.
 */
export function centreCrop(width: number, height: number, wide: number, tall: number): Box {
  if (!(width > 0) || !(height > 0) || !(wide > 0) || !(tall > 0)) return { x: 0, y: 0, width: 0, height: 0 };
  const tooWide = width * tall > height * wide;
  const w = tooWide ? Math.floor((height * wide) / tall) : width;
  const h = tooWide ? height : Math.floor((width * tall) / wide);
  return { x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), width: w, height: h };
}

/** The largest centred square of a picture: where it starts and how long its side is. */
export function centreSquare(width: number, height: number): { x: number; y: number; side: number } {
  const side = Math.max(0, Math.min(width, height));
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side };
}

/** The size a cropped picture is saved at: never larger than the limit, never stretched past what was there. */
export function savedSize(crop: { width: number; height: number }, limit: { width: number; height: number }): { width: number; height: number } {
  if (crop.width <= limit.width) return { width: crop.width, height: crop.height };
  return { width: limit.width, height: Math.max(1, Math.round((limit.width * crop.height) / crop.width)) };
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unreadable")); };
    img.src = url;
  });
}

/** Cuts the middle of a photo to the wanted shape and saves it as a small JPEG, on the device. */
async function shrink(file: File, shape: { wide: number; tall: number }, limit: { width: number; height: number }, quality: number, name: string): Promise<File> {
  const unreadable = new Error("This photo could not be opened. Try a JPG or PNG.");
  let source: ImageBitmap | HTMLImageElement;
  let width: number;
  let height: number;
  try {
    // Phones store photos sideways with a note on how to turn them; this reads the note.
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    source = bmp; width = bmp.width; height = bmp.height;
  } catch {
    const img = await loadImage(file).catch(() => { throw unreadable; });
    source = img; width = img.naturalWidth; height = img.naturalHeight;
  }
  const box = centreCrop(width, height, shape.wide, shape.tall);
  if (box.width < 1 || box.height < 1) throw unreadable;
  const out = savedSize(box, limit);
  const canvas = document.createElement("canvas");
  canvas.width = out.width; canvas.height = out.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw unreadable;
  // A see-through picture gets a white background, not a black one.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, out.width, out.height);
  if ("close" in source) source.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw unreadable;
  return new File([blob], name, { type: "image/jpeg" });
}

/**
 * Turns any photo into a small square JPEG, on the device, before it is uploaded.
 * Phone cameras make photos of several megabytes, more than a profile photo may weigh; without this
 * a photo straight from a phone was refused as too large. The middle of the photo is kept.
 */
export function squarePhoto(file: File, px = AVATAR_PX): Promise<File> {
  return shrink(file, { wide: 1, tall: 1 }, { width: px, height: px }, 0.88, "photo.jpg");
}

/**
 * Turns any photo into a wide banner (three across for every one down, at most 1500 by 500), on the device,
 * before it is uploaded. The middle strip of the photo is kept. A photo of several megabytes becomes a few hundred kilobytes.
 */
export function bannerPhoto(file: File): Promise<File> {
  return shrink(file, { wide: 3, tall: 1 }, BANNER, 0.85, "banner.jpg");
}
