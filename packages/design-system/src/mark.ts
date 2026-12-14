// What a mark (`AccountAvatar`, `BrowserProfileMark`, `ProjectMark`) draws on the pastel tile of its
// colour: an emoji, else a sign, else its letters, the sign and letters in a deep shade of the
// colour. Pure.

import { emojiBox, emojiUrl } from './base/emoji';
import { glyphIcon, glyphNudge, glyphWeight, lettersAt, lettersSize } from './glyphs';
import type { IconComponent } from './types';

/** What a mark is given: the user's choice, and the letters of its name. */
export interface MarkSignInput {
  glyph?: string | null;
  emoji?: string | null;
  /** One or two letters the user typed; without them `fallback`. */
  letters?: string | null;
  /** The letters of its name. */
  fallback: string;
  size: number;
  /** The emoji's picture did not load: its letters stand. */
  broken?: boolean;
}

/** How a mark draws what it shows. */
export interface MarkFace {
  readonly kind: 'emoji' | 'glyph' | 'letters';
  readonly icon: IconComponent | null;
  /** The emoji's picture and its box, px. */
  readonly picture: string | null;
  readonly pictureBox: number;
  /** The letters it shows (one under 26 px), and their size, px. */
  readonly letters: string;
  readonly fontSize: number;
  /** The sign's box and line, px, and where it stands off the middle. */
  readonly box: number;
  readonly line: number;
  readonly nudge: string | undefined;
}

/** What a mark of a size shows, and how. */
export function markFace(input: MarkSignInput): MarkFace {
  const { size } = input;
  const weight = glyphWeight(size);
  const picture = input.broken ? null : emojiUrl(input.emoji);
  const icon = picture ? null : glyphIcon(input.glyph);
  const typed = input.letters?.trim();
  const letters = lettersAt(typed ? typed.toLocaleUpperCase() : input.fallback, size);
  return {
    kind: picture ? 'emoji' : icon ? 'glyph' : 'letters',
    icon,
    picture,
    pictureBox: emojiBox(size),
    letters,
    fontSize: lettersSize(letters, size),
    box: weight.box,
    line: weight.line,
    nudge: icon ? glyphNudge(input.glyph, weight.box) : undefined,
  };
}
