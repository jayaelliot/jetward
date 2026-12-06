/** Convert RGBA alpha bytes to an inside/outside mask using the map icons' 128 cutoff. */
export function alphaMaskFromRgba(pixels: ArrayLike<number>, pixelCount: number): Uint8Array {
  const mask = new Uint8Array(pixelCount);
  for (let i = 0; i < mask.length; i++) mask[i] = (pixels[i * 4 + 3] ?? 0) >= 128 ? 1 : 0;
  return mask;
}
