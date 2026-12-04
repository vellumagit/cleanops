import { describe, expect, it } from "vitest";
import { photoTakenAt, readExifTaken, stampText } from "./stamp-photo";

/** A JPEG front: SOI, an optional JFIF segment, then APP1 Exif holding DateTimeOriginal. */
function jpegWithTaken(text: string, opts: { little?: boolean; jfifFirst?: boolean } = {}): Uint8Array {
  const little = opts.little ?? true;
  const tiff = new Uint8Array(8 + (2 + 12 + 4) + (2 + 12 + 4) + 20);
  const v = new DataView(tiff.buffer);
  const u16 = (o: number, n: number) => v.setUint16(o, n, little);
  const u32 = (o: number, n: number) => v.setUint32(o, n, little);
  tiff.set(little ? [0x49, 0x49] : [0x4d, 0x4d], 0);
  u16(2, 42);
  u32(4, 8); // IFD0 at 8
  u16(8, 1);
  u16(10, 0x8769);
  u16(12, 4);
  u32(14, 1);
  u32(18, 26); // Exif directory at 26
  u32(22, 0);
  u16(26, 1);
  u16(28, 0x9003);
  u16(30, 2);
  u32(32, 20);
  u32(36, 44); // the text at 44
  u32(40, 0);
  for (let i = 0; i < text.length && i < 19; i++) tiff[44 + i] = text.charCodeAt(i);

  const app1 = new Uint8Array(4 + 6 + tiff.length);
  app1.set([0xff, 0xe1], 0);
  new DataView(app1.buffer).setUint16(2, 2 + 6 + tiff.length);
  app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
  app1.set(tiff, 10);
  const jfif = opts.jfifFirst ? [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0] : [];
  return new Uint8Array([0xff, 0xd8, ...jfif, ...app1, 0xff, 0xda, 0, 2]);
}

describe("when the camera says a photo was taken", () => {
  it("is read from a JPEG, either byte order, with or without a JFIF segment in front", () => {
    const want = { year: 2026, month: 12, day: 3, hour: 14, minute: 14 };
    expect(readExifTaken(jpegWithTaken("2026:12:03 14:14:59"))).toEqual(want);
    expect(readExifTaken(jpegWithTaken("2026:12:03 14:14:59", { little: false }))).toEqual(want);
    expect(readExifTaken(jpegWithTaken("2026:12:03 14:14:59", { jfifFirst: true }))).toEqual(want);
  });

  it("is nothing, never a guess, for a file without one", () => {
    // A camera with no clock set.
    expect(readExifTaken(jpegWithTaken("0000:00:00 00:00:00"))).toBeNull();
    expect(readExifTaken(jpegWithTaken("not a date at all.."))).toBeNull();
    // A JPEG with no Exif, a PNG, an empty file, and a cut-off one.
    expect(readExifTaken(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xda, 0, 2]))).toBeNull();
    expect(readExifTaken(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBeNull();
    expect(readExifTaken(new Uint8Array(0))).toBeNull();
    const whole = jpegWithTaken("2026:12:03 14:14:59");
    for (const cut of [3, 11, 20, 40, whole.length - 25]) expect(readExifTaken(whole.slice(0, cut))).toBeNull();
  });
});

describe("the time printed on a photo", () => {
  const now = new Date(2026, 11, 3, 16, 5).getTime();
  const morning = new Date(2026, 11, 3, 9, 30).getTime();

  it("is the camera's own time when there is one, whatever else is known", () => {
    const exif = { year: 2026, month: 12, day: 2, hour: 8, minute: 1 };
    expect(photoTakenAt({ exif, source: "gallery", lastModifiedMs: morning, nowMs: now })).toEqual(exif);
    expect(photoTakenAt({ exif, source: "camera", lastModifiedMs: now, nowMs: now })).toEqual(exif);
  });

  it("is when a gallery photo was saved, and now for one just taken", () => {
    expect(photoTakenAt({ exif: null, source: "gallery", lastModifiedMs: morning, nowMs: now })).toMatchObject({ hour: 9, minute: 30 });
    expect(photoTakenAt({ exif: null, source: "camera", lastModifiedMs: morning, nowMs: now })).toMatchObject({ hour: 16, minute: 5 });
  });

  it("is now when the saved date is missing or in the future", () => {
    expect(photoTakenAt({ exif: null, source: "gallery", lastModifiedMs: 0, nowMs: now })).toMatchObject({ hour: 16, minute: 5 });
    expect(photoTakenAt({ exif: null, source: "gallery", lastModifiedMs: now + 86_400_000, nowMs: now })).toMatchObject({ day: 3, hour: 16 });
  });

  it("reads the way a person writes it", () => {
    expect(stampText({ year: 2026, month: 12, day: 3, hour: 14, minute: 4 })).toBe("Dec 3, 2026  2:04 PM");
    expect(stampText({ year: 2027, month: 1, day: 15, hour: 0, minute: 30 })).toBe("Jan 15, 2027  12:30 AM");
    expect(stampText({ year: 2027, month: 1, day: 15, hour: 12, minute: 0 })).toBe("Jan 15, 2027  12:00 PM");
  });
});
