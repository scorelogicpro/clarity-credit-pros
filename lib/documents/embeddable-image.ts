/**
 * Browser-side: turn an identity photo into a JPEG or PNG the letter
 * PDF can embed (2026-11-22). pdf-lib embeds only JPEG and PNG, so a
 * WebP upload printed as "not attached". Any other image the browser
 * can decode (WebP everywhere; HEIC on Safari/iOS) is redrawn to a JPEG,
 * and a very large photo is scaled down (long side ≤ 2400 px) so the
 * upload stays well under the 10 MB cap. JPEG/PNG under 4 MB pass
 * through untouched. If the browser cannot decode the file, the
 * original is returned and the normal checks explain the problem.
 */

const PASS_THROUGH = new Set(["image/jpeg", "image/png"]);
const MAX_SIDE = 2400;
const SHRINK_OVER_BYTES = 4 * 1024 * 1024;

export function needsConversion(file: { type: string; name: string; size: number }): boolean {
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  const isJpegOrPng = PASS_THROUGH.has(type) || (!type && /\.(jpe?g|png)$/.test(name));
  return !isJpegOrPng || file.size > SHRINK_OVER_BYTES;
}

export function jpegName(name: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  return `${base || "photo"}.jpg`;
}

export async function toEmbeddableImage(file: File): Promise<File> {
  if (!needsConversion(file)) return file;
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) return file;
    return new File([blob], jpegName(file.name), { type: "image/jpeg", lastModified: Date.now() });
  } catch {
    return file;
  }
}
