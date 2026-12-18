// Limits and accepted formats for video introductions.
// Referenced by the controller, the service and the Swagger docs so the numbers
// can never drift apart.

import { AudioContainer } from './audio.config';

export const VIDEO_MAX_DURATION_SECONDS = 30;

/**
 * 30 MB. The mobile app records at ~2.5 Mbps (≈ 10 MB for 30 s); the headroom is
 * for clips members pick from their gallery, which phones record at higher bitrates.
 * Cloud Run refuses request bodies over 32 MiB, so it can't go higher.
 */
export const VIDEO_MAX_FILE_SIZE_BYTES = 30 * 1024 * 1024;

/** Accepted video MIME types, mapped to the container family the bytes must match. */
const MIME_TO_CONTAINER: Record<string, AudioContainer> = {
  'video/mp4': AudioContainer.MP4,
  'video/quicktime': AudioContainer.MP4, // .mov is ISO-BMFF too
  'video/x-m4v': AudioContainer.MP4,
  'video/3gpp': AudioContainer.MP4,
  'video/webm': AudioContainer.WEBM,
};

export const ALLOWED_VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', '3gp', 'webm'] as const;

const EXTENSION_TO_CONTAINER: Record<string, AudioContainer> = {
  mp4: AudioContainer.MP4,
  mov: AudioContainer.MP4,
  m4v: AudioContainer.MP4,
  '3gp': AudioContainer.MP4,
  webm: AudioContainer.WEBM,
};

/** The MIME type stored with the object, so browsers and players stream it correctly. */
export const VIDEO_MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  '3gp': 'video/3gpp',
  webm: 'video/webm',
};

export function videoContainerFromMime(mimeType: string): AudioContainer | null {
  return MIME_TO_CONTAINER[mimeType?.toLowerCase()?.split(';')[0]?.trim()] ?? null;
}

export function videoContainerFromExtension(extension: string): AudioContainer | null {
  return EXTENSION_TO_CONTAINER[extension?.toLowerCase()?.replace(/^\./, '')] ?? null;
}
