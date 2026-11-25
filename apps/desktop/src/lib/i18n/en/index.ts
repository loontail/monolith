// English UI strings: the reference dictionary and, for now, the only one (docs/design/ui-v2.md
// R12). A future locale must have exactly these keys and the same {placeholders} (checked by
// i18n.test.ts and by the type).
//
// One file per area (W2-00b), each owning its key prefixes (area.ts). A new area is one
// import and one line in EN_AREAS; `en` and MessageKey follow from it.

import { accounts } from './accounts';
import { activity } from './activity';
import { app } from './app';
import { attention } from './attention';
import { attachments } from './attachments';
import { branch } from './branch';
import { browser } from './browser';
import { bypass } from './bypass';
import { cards } from './cards';
import { chat } from './chat';
import { composer } from './composer';
import { documents } from './documents';
import { editor } from './editor';
import { extensions } from './extensions';
import { git } from './git';
import { home } from './home';
import { intel } from './intel';
import { layout } from './layout';
import { library } from './library';
import { lifecycle } from './lifecycle';
import { lifetime } from './lifetime';
import { lsp } from './lsp';
import { mark } from './mark';
import { mcp } from './mcp';
import { panel } from './panel';
import { permissions } from './permissions';
import { policy } from './policy';
import { previews } from './previews';
import { review } from './review';
import { search } from './search';
import { session } from './session';
import { settings } from './settings';
import { shell } from './shell';
import { sidebar } from './sidebar';
import { terminal } from './terminal';
import { tools } from './tools';
import { trust } from './trust';
import { ui } from './ui';
import { usage } from './usage';
import { viewers } from './viewers';
import { worktrees } from './worktrees';

export const EN_AREAS = {
  app,
  sidebar,
  home,
  settings,
  accounts,
  cards,
  composer,
  chat,
  session,
  panel,
  usage,
  trust,
  policy,
  attachments,
  worktrees,
  activity,
  bypass,
  extensions,
  lifecycle,
  branch,
  terminal,
  tools,
  layout,
  editor,
  lsp,
  library,
  mcp,
  intel,
  previews,
  documents,
  permissions,
  attention,
  lifetime,
  review,
  git,
  search,
  viewers,
  browser,
  shell,
  mark,
  ui,
};

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void
  ? I
  : never;
type Strings = UnionToIntersection<(typeof EN_AREAS)[keyof typeof EN_AREAS]['strings']>;

export const en: Strings = Object.assign({}, ...Object.values(EN_AREAS).map((a) => a.strings));

export type MessageKey = keyof typeof en;
export type Dictionary = Readonly<Record<MessageKey, string>>;
