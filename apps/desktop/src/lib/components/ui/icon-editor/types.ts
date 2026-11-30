import type { MarkLook } from '$lib/identity';

/** The kinds of marks the editor makes: an AI account (a circle), a browser profile, a project. */
export type MarkKind = 'account' | 'browser' | 'project';

/** Another of the same kind and its colour: the colour step marks it. */
export interface UsedColor {
  readonly color: string;
  readonly name: string;
}

export interface IconEditorProps {
  kind: MarkKind;
  /** Its name: the preview's title, the letters' suggestions, a browser profile's letter. */
  name: string;
  /** Under the name in the preview's head of Settings: an e-mail, a folder. */
  sub?: string | null;
  /** The sub is a path. */
  mono?: boolean;
  /** What it shows now. */
  value: MarkLook;
  /** The letters of its name: what it shows without a sign (an account's first letter). */
  made: string;
  /** What Reset goes back to; without it, its letters in its colour. */
  reset?: MarkLook;
  /** The colours of the others of its kind. */
  used?: readonly UsedColor[];
  /** The titles of a few of its chats, for the side bar of the preview (an AI account). */
  chats?: readonly string[];
  /** As a part of a page (the first start): without the popover's border and shadow. */
  flat?: boolean;
  /** Done: keeps the look; what went wrong, or null. */
  onsave: (look: MarkLook) => Promise<string | null> | string | null;
  /** Cancel or Escape: the look stays as it was. */
  oncancel: () => void;
  /** Every change of the draft, for a press outside that keeps it (`MarkEdit`). */
  ondraft?: (look: MarkLook) => void;
}
