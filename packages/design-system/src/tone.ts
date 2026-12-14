// The text colour of a tone.

import type { Tone } from './types';

export const toneText = {
  fg: 'text-fg',
  muted: 'text-muted',
  faint: 'text-faint',
  attention: 'text-attention',
  ok: 'text-ok',
  error: 'text-error',
  info: 'text-info',
} as const satisfies Record<Tone | 'faint', string>;
