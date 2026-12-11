/** Phone photos are 5–10 MB; sent whole over mobile internet they took long
 * enough to look like a frozen app (the owner, 11.12.2026). The phone makes
 * them smaller first: at most MAX_SIDE px on the long side, JPEG. The server
 * keeps at most 2000 px anyway (showcase) or 1280 px (orders). */
export const MAX_SIDE = 2000;
const SMALL_ENOUGH = 1_500_000; // bytes: sent as they are
const QUALITY = 0.88;

export function fitSide(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A smaller JPEG of the photo, or the file itself when it is small already
 * or the browser cannot do it (then the server does the work as before). */
export async function shrinkPhoto(file: File): Promise<Blob> {
  if (file.size <= SMALL_ENOUGH || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const size = fitSide(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return file;
    }
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
    canvas.width = canvas.height = 0; // free the memory at once (old Android WebViews)
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}
