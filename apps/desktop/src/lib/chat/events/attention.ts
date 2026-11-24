// Attention (W3-11, docs/design/attention.md): the CLI-version event W2-04 stores with its
// notice, read for the status bar. Shown only: nothing here acts (constraint 11).

import { str, text } from './read';
import type { EventParsers } from './registry';

export type AttentionEvent = {
  /**
   * The chat's CLI reported a version its account had not reported before (or, without a
   * record, another one than Monolith was verified with); once per account and version.
   */
  type: 'cliVersionChanged';
  profileId: string | null;
  version: string;
  previous: string | null;
  verifiedVersion: string | null;
};

export const attentionParsers: EventParsers<AttentionEvent> = {
  cliVersionChanged: ({ p, base }) => {
    const version = text(p.version).trim();
    if (!version) return null;
    return {
      ...base,
      type: 'cliVersionChanged',
      profileId: str(p.profileId),
      version,
      previous: str(p.previous),
      verifiedVersion: str(p.verifiedVersion),
    };
  },
};
