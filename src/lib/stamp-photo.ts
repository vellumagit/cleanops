/**
 * Print the date and time onto a job photo before it is uploaded, the way a
 * time-stamp camera app does, so the proof travels with the picture: a host
 * making a damage claim downloads the photo and the stamp is in it.
 *
 * Which time. In order:
 *   1. the camera's own record of when the shutter fired (EXIF
 *      DateTimeOriginal), when the file is a JPEG that carries one;
 *   2. for a photo picked from the gallery, when the file was last saved;
 *   3. now: a photo taken through the camera button is seconds old.
 * All three are the phone's clock, like every stamp app. The time Sollos
 * received the photo is kept separately (job_photos.created_at) and shown
 * beside it, so a phone with a wrong clock shows up as a mismatch.
 *
 * Browser-only (canvas). A file this browser can't decode (HEIC outside
 * Safari) is returned as it is, unstamped, rather than refused.
 */
import { SERVER_ACTION_UPLOAD_LIMIT } from "@/lib/shrink-photo";

const MAX_EDGE = 2560;
/** EXIF sits at the front of the file; this much always holds it. */
const EXIF_SEARCH_BYTES = 256 * 1024;

export type WallClock = { year: number; month: number; day: number; hour: number; minute: number };

/**
 * When the camera says the photo was taken, as the wall-clock time it wrote
 * (EXIF has no time zone). Null for anything that isn't a JPEG with a
 * readable DateTimeOriginal: never a guess.
 */
export function readExifTaken(bytes: Uint8Array): WallClock | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return null;

  // Walk the segments to APP1 "Exif\0\0".
  let at = 2;
  let tiff = -1;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    const length = view.getUint16(at + 2);
    if (length < 2) return null;
    if (marker === 0xe1 && at + 10 <= bytes.length && view.getUint32(at + 4) === 0x45786966 && view.getUint16(at + 8) === 0) {
      tiff = at + 10;
      break;
    }
    // Start of scan: the picture data begins, there is no EXIF after it.
    if (marker === 0xda) return null;
    at += 2 + length;
  }
  if (tiff < 0 || tiff + 8 > bytes.length) return null;

  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const little = order === 0x4949;
  const u16 = (o: number) => (o + 2 <= bytes.length ? view.getUint16(o, little) : -1);
  const u32 = (o: number) => (o + 4 <= bytes.length ? view.getUint32(o, little) : -1);

  /** The value/offset field of a tag in the directory at `dir`, or -1. */
  const find = (dir: number, tag: number): number => {
    const count = u16(dir);
    if (count < 0) return -1;
    for (let i = 0; i < count; i++) {
      const entry = dir + 2 + i * 12;
      if (u16(entry) === tag) return entry;
    }
    return -1;
  };

  const ifd0 = tiff + u32(tiff + 4);
  const pointer = find(ifd0, 0x8769); // the Exif sub-directory
  if (pointer < 0) return null;
  const exifDir = tiff + u32(pointer + 8);
  const entry = find(exifDir, 0x9003); // DateTimeOriginal
  if (entry < 0) return null;
  // ASCII, 20 bytes "YYYY:MM:DD HH:MM:SS\0", stored at an offset.
  if (u16(entry + 2) !== 2 || u32(entry + 4) < 19) return null;
  const start = tiff + u32(entry + 8);
  if (start < 0 || start + 19 > bytes.length) return null;
  const text = String.fromCharCode(...bytes.subarray(start, start + 19));
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  // Cameras with no clock set write zeros.
  if (year < 2000 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  return { year, month, day, hour, minute };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 3, 2026  2:14 PM" */
export function stampText(t: WallClock): string {
  const hour12 = t.hour % 12 === 0 ? 12 : t.hour % 12;
  const minute = String(t.minute).padStart(2, "0");
  return `${MONTHS[t.month - 1]} ${t.day}, ${t.year}  ${hour12}:${minute} ${t.hour < 12 ? "AM" : "PM"}`;
}

function wallClockOf(d: Date): WallClock {
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes() };
}

/**
 * The time to print, by the order at the top of this file. `nowMs` and the
 * file's own date are read on the phone's clock, in the phone's time zone.
 */
export function photoTakenAt(args: {
  exif: WallClock | null;
  source: "camera" | "gallery";
  lastModifiedMs: number;
  nowMs: number;
}): WallClock {
  if (args.exif) return args.exif;
  // A saved date in the future, or none, is no evidence of anything.
  const saved = args.lastModifiedMs > 0 && args.lastModifiedMs <= args.nowMs;
  if (args.source === "gallery" && saved) return wallClockOf(new Date(args.lastModifiedMs));
  return wallClockOf(new Date(args.nowMs));
}

/**
 * The photo with its date and time printed in the bottom-right corner, as a
 * JPEG small enough to upload. Returns the original file when it can't be
 * decoded or drawn here.
 */
export async function stampPhoto(file: File, source: "camera" | "gallery"): Promise<File> {
  if (typeof createImageBitmap !== "function") return file;

  let exif: WallClock | null = null;
  try {
    exif = readExifTaken(new Uint8Array(await file.slice(0, EXIF_SEARCH_BYTES).arrayBuffer()));
  } catch {
    exif = null;
  }
  const text = stampText(photoTakenAt({ exif, source, lastModifiedMs: file.lastModified, nowMs: Date.now() }));

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    return file;
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // Sized from the short edge so it reads the same on portrait and
  // landscape, and never wider than the photo.
  let size = Math.max(14, Math.round(Math.min(width, height) * 0.045));
  const font = (px: number) => `600 ${px}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  ctx.font = font(size);
  const widest = width * 0.9;
  if (ctx.measureText(text).width > widest) {
    size = Math.max(10, Math.floor((size * widest) / ctx.measureText(text).width));
    ctx.font = font(size);
  }
  const pad = Math.round(size * 0.5);
  const textWidth = ctx.measureText(text).width;
  const boxW = textWidth + pad * 2;
  const boxH = size + pad * 1.4;
  const margin = Math.round(size * 0.6);
  const x = width - margin - boxW;
  const y = height - margin - boxH;
  // A dark plate behind white text: readable on a white bathtub and on a
  // dark floor alike.
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fillRect(x, y, boxW, boxH);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + pad, y + boxH / 2);

  let best: Blob | null = null;
  for (const quality of [0.85, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) break;
    best = blob;
    if (blob.size <= SERVER_ACTION_UPLOAD_LIMIT) break;
  }
  if (!best) return file;

  const base = file.name.replace(/\.[^.]+$/, "") || "photo";
  return new File([best], `${base}.jpg`, { type: "image/jpeg", lastModified: file.lastModified });
}
