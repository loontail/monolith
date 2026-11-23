// English UI strings: the reference dictionary and, for now, the only one (docs/design/ui-v2.md
// R12). A future locale must have exactly these keys and the same {placeholders} (checked by
// i18n.test.ts and by the type). One file per area (W2-00b).

import { accounts } from './accounts';
import { app } from './app';
import { cards } from './cards';
import { chat } from './chat';
import { composer } from './composer';
import { home } from './home';
import { panel } from './panel';
import { session } from './session';
import { settings } from './settings';
import { sidebar } from './sidebar';
import { trust } from './trust';
import { usage } from './usage';

export const en = {
  ...app,
  ...sidebar,
  ...home,
  ...settings,
  ...accounts,
  ...cards,
  ...composer,
  ...chat,
  ...session,
  ...panel,
  ...usage,
  ...trust,
} as const satisfies Record<string, string>;

export type MessageKey = keyof typeof en;
export type Dictionary = Readonly<Record<MessageKey, string>>;
