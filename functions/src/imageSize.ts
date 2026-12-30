/** Reads a photo's size from the start of the file, without downloading all of it. */
export interface ImageSize {
  width: number;
  height: number;
}

const FIRST_BYTES = 65536;
const TIMEOUT_MS = 2000;
const MAX_REMEMBERED = 500;

/** A changed photo gets a new address, so a size never goes out of date. */
const remembered = new Map<string, ImageSize>();

/** The size of a JPEG or PNG, the only kinds listings and classifieds use, or null. */
export function readImageSize(file: Buffer): ImageSize | null {
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);

  if (file.length >= 24 && file.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n') {
    return size(file.readUInt32BE(16), file.readUInt32BE(20));
  }
  if (file.length < 2 || file.readUInt16BE(0) !== 0xffd8) return null;

  // A JPEG is a list of sections: 0xff, a type, then a length. The size is in a "start of frame".
  let at = 2;
  while (at + 9 <= file.length && file[at] === 0xff) {
    const type = file.readUInt8(at + 1);
    if (type === 0xff) {
      at += 1; // padding
      continue;
    }
    const isFrame = type >= 0xc0 && type <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(type);
    if (isFrame) return size(file.readUInt16BE(at + 7), file.readUInt16BE(at + 5));
    at += 2 + file.readUInt16BE(at + 2);
  }
  return null;
}

/** Never throws: a preview without a size still works. */
export async function fetchImageSize(url: string): Promise<ImageSize | null> {
  const known = remembered.get(url);
  if (known) return known;
  try {
    const response = await fetch(url, {
      headers: { Range: `bytes=0-${FIRST_BYTES - 1}` },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 206 means that only the part we asked for is coming, not a file of any length.
    if (response.status !== 206) {
      await response.body?.cancel();
      return null;
    }
    const size = readImageSize(Buffer.from(await response.arrayBuffer()));
    if (size) {
      if (remembered.size >= MAX_REMEMBERED) remembered.clear();
      remembered.set(url, size);
    }
    return size;
  } catch (error) {
    console.warn('[sharePreview] Could not read the photo size', error);
    return null;
  }
}
