import { Transform } from "node:stream";
import { fileTypeFromBuffer } from "file-type";


export const MEDIA_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
];
export class UploadError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export class MediaGuard extends Transform {
  constructor({ maxBytes, contentType }) {
    super();
    this.maxBytes = maxBytes;
    this.contentType = contentType;
    this.bytes = 0;
    this.pending = [];
    this.pendingBytes = 0;
    this.checked = false;
  }
  async check() {
    const buffer = Buffer.concat(this.pending);
    let detected;
    try {
      detected = await fileTypeFromBuffer(buffer.subarray(0, 4100));
    } catch {
      /* Invalid/truncated media. */
    }
    if (
      !detected ||
      !MEDIA_TYPES.includes(detected.mime) ||
      detected.mime !== this.contentType
    ) {
      throw new UploadError(
        415,
        "This file does not match a supported photo or video format.",
      );
    }
    this.checked = true;
    this.pending = [];
    return buffer;
  }
  _transform(chunk, encoding, callback) {
    this.bytes += chunk.length;
    if (this.bytes > this.maxBytes)
      return callback(
        new UploadError(413, "This file exceeds the upload size limit."),
      );
    if (this.checked) return callback(null, chunk);
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    if (this.pendingBytes < 4100) return callback();
    this.check().then((buffer) => callback(null, buffer), callback);
  }
  _flush(callback) {
    if (this.checked) return callback();
    this.check().then((buffer) => {
      this.push(buffer);
      callback();
    }, callback);
  }
}
