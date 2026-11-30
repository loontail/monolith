// What the player shows of a video or a sound, as plain values: times, the container a name says,
// the average bitrate, the picture's size in Fit or 1:1, and what a measured frame rate is.

/** The speeds the player offers. */
export const SPEEDS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 2];
/** Seconds an arrow key moves; a tenth of the volume per Up or Down. */
export const SEEK_STEP = 5;
export const VOLUME_STEP = 0.1;

/** `1:03`, `1:02:03`; '' for what is not a time. */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

const CONTAINERS: Readonly<Record<string, string>> = {
  mp4: 'MP4',
  m4v: 'MP4',
  m4a: 'MP4',
  mov: 'QuickTime',
  webm: 'WebM',
  mkv: 'Matroska',
  ogg: 'Ogg',
  ogv: 'Ogg',
  oga: 'Ogg',
  opus: 'Ogg',
  avi: 'AVI',
  wmv: 'Windows Media',
  wma: 'Windows Media',
  mp3: 'MP3',
  wav: 'WAVE',
  flac: 'FLAC',
  aac: 'AAC',
  aif: 'AIFF',
  aiff: 'AIFF',
};

/** The container a file's name says it is: by its extension, not by what is inside. */
export function containerOf(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  return CONTAINERS[ext] ?? ext.toUpperCase();
}

/** `2.3 Mbit/s`: the file's size over its length, so it counts the container too; '' when unknown. */
export function bitrate(bytes: number, seconds: number): string {
  if (!(bytes > 0) || !Number.isFinite(seconds) || !(seconds > 0)) return '';
  const bits = (bytes * 8) / seconds;
  if (bits >= 1e6) return `${(bits / 1e6).toFixed(bits >= 1e7 ? 0 : 1)} Mbit/s`;
  return `${Math.max(1, Math.round(bits / 1e3))} kbit/s`;
}

/** `1×`, `0.75×`. */
export const speedText = (rate: number): string => `${rate}×`;

/**
 * The picture's size on screen: as large as fits the room (`fit`), or a CSS pixel per pixel of the
 * video (1:1, which may be larger than the room: it scrolls then).
 */
export function pictureSize(
  natural: { w: number; h: number },
  room: { w: number; h: number },
  fit: boolean,
): { w: number; h: number } {
  if (!(natural.w > 0 && natural.h > 0)) return { w: 0, h: 0 };
  if (!fit) return { ...natural };
  const scale = Math.max(0, Math.min(room.w / natural.w, room.h / natural.h));
  return { w: Math.floor(natural.w * scale), h: Math.floor(natural.h * scale) };
}

/**
 * Frames per second from the frames shown and the media time they cover, as the player measures
 * them while it plays: rounded, and null until there is enough to say.
 */
export function frameRate(frames: number, mediaSeconds: number): number | null {
  if (!(frames >= 10) || !(mediaSeconds >= 0.5)) return null;
  const fps = frames / mediaSeconds;
  if (!Number.isFinite(fps) || fps < 1 || fps > 480) return null;
  return fps >= 20 ? Math.round(fps) : Math.round(fps * 10) / 10;
}
