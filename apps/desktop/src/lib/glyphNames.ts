// The names of the signs an AI account or a browser profile can show (`MARK_GLYPHS`), for their
// tooltips and the screen reader.

import type { MessageKey } from '$lib/i18n/index.svelte';
import { MARK_GLYPHS, type MarkGlyph } from '$lib/identity';

const NAMES: Readonly<Record<MarkGlyph, MessageKey>> = {
  initial: 'mark.glyph.initial',
  user: 'mark.glyph.user',
  house: 'mark.glyph.house',
  briefcase: 'mark.glyph.briefcase',
  building: 'mark.glyph.building',
  graduation: 'mark.glyph.graduation',
  code: 'mark.glyph.code',
  flask: 'mark.glyph.flask',
  rocket: 'mark.glyph.rocket',
  globe: 'mark.glyph.globe',
  leaf: 'mark.glyph.leaf',
  mountain: 'mark.glyph.mountain',
  moon: 'mark.glyph.moon',
  star: 'mark.glyph.star',
  heart: 'mark.glyph.heart',
  coffee: 'mark.glyph.coffee',
};

/** Every sign with its name, in the order they are offered. */
export const glyphItems = (t: (key: MessageKey) => string): { value: MarkGlyph; label: string }[] =>
  MARK_GLYPHS.map((value) => ({ value, label: t(NAMES[value]) }));
