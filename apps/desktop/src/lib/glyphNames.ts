// The names of the signs, colours and groups a mark can have (`GLYPH_GROUPS`, `IDENTITY_COLORS`,
// lib/identity.ts; the emoji's groups, lib/emoji), for their tooltips, search and the screen reader.

import type { EmojiGroup, EmojiTone } from '$lib/emoji';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { IDENTITY_COLORS, MARK_GLYPHS, type GlyphGroup, type MarkGlyph } from '$lib/identity';

type T = (key: MessageKey, params?: Record<string, string | number>) => string;

/** A sign's name. */
export const glyphName = (t: T, glyph: MarkGlyph): string => t(`mark.glyph.${glyph}` as MessageKey);

/** Every sign with its name, in the order they are offered. */
export const glyphItems = (t: T): { value: MarkGlyph; label: string }[] =>
  MARK_GLYPHS.map((value) => ({ value, label: glyphName(t, value) }));

/** A colour's name; a colour the palette has not: none. */
export function colorName(t: T, color: string | null | undefined): string | null {
  const known = IDENTITY_COLORS.find((c) => c.value === color?.toLowerCase());
  return known ? t(`mark.color.${known.id}` as MessageKey) : null;
}

/** A group of the signs. */
export const glyphGroupName = (t: T, group: GlyphGroup): string => t(`mark.group.${group}` as MessageKey);

/** A group of the emoji. */
export const emojiGroupName = (t: T, group: EmojiGroup): string =>
  t(`mark.emojiGroup.${group}` as MessageKey);

/** A skin tone; null: the one without. */
export const toneName = (t: T, tone: EmojiTone | null): string =>
  t(`mark.tone.${tone ?? 'default'}` as MessageKey);
