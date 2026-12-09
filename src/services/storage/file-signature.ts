export function sniffMime(buf: Uint8Array): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return "image/webp";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return "application/pdf";
  return null;
}

export function extFromMime(mime: string): string {
  const map: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "application/pdf": "pdf",
  };
  return map[mime] ?? "bin";
}


/** Structural check in addition to sniffing. PDF is never rendered inline by
 * this provider and still needs the independent malware scan. */
export async function validateFileFormat(bytes: Uint8Array, mime: string) {
  if (sniffMime(bytes) !== mime) return false;
  if (mime === 'application/pdf') {
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return /^%PDF-[12]\.[0-9](?:\r\n|[\r\n])/.test(data.subarray(0, 16).toString('ascii')) &&
      /%%EOF[\t\r\n ]*$/.test(data.subarray(-1024).toString('latin1'));
  }
  try {
    const sharp = (await import('sharp')).default;
    const meta = await sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'warning' }).metadata();
    return meta.format === (mime === 'image/jpeg' ? 'jpeg' : mime.slice(6)) &&
      !!meta.width && !!meta.height && meta.width * meta.height * (meta.pages ?? 1) <= 16_000_000;
  } catch { return false; }
}
