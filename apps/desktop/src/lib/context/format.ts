// How the Context panel writes times, durations and token counts (context-tools.md 2.0, Numbers).

import type { MessageKey, Params } from '$lib/i18n/index.svelte';

export type Translate = (key: MessageKey, params?: Params) => string;

const pad = (n: number): string => String(n).padStart(2, '0');

/** A clock time: `19:40`. */
export function clock(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A log time: `19:40:02`. */
export function logClock(ts: number): string {
  const d = new Date(ts);
  return `${clock(ts)}:${pad(d.getSeconds())}`;
}

/** The day of a time, to see when a day changes: `2026-11-25`. */
export function day(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A duration: `0.4 s`, `2.0 s`, `1 m 4 s`. */
export function seconds(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 59.95) return `${s.toFixed(1)} s`;
  const whole = Math.round(s);
  return `${Math.floor(whole / 60)} m ${whole % 60} s`;
}

/** A hook's duration: `41 ms` below a second, else as `seconds`. */
export function hookTime(ms: number): string {
  return ms < 1000 ? `${Math.max(0, Math.round(ms))} ms` : seconds(ms);
}

/** "Where it goes": `0`, `0.4k`, `3.1k`, `12k`, `22.1k`, `125k`, `1.2M`. */
export function share(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return `${Math.max(1, Math.round(n / 100)) / 10}k`;
  const tenths = Math.round(n / 100);
  return tenths < 10_000 ? `${tenths / 10}k` : `${Math.round(n / 10_000) / 100}M`;
}

/** The last part of a path, with either separator. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]/u).filter((p) => p !== '');
  return parts[parts.length - 1] ?? path;
}
