// English UI strings: the reference dictionary and, for now, the only one. A future locale must have
// exactly these keys and the same {placeholders} (checked by i18n.test.ts and by the type).
//
// One file per area, each owning its key prefixes (area.ts). A new area is one
// import and one line in EN_AREAS; `en` and MessageKey follow from it.

import { accounts } from './accounts';
import { activity } from './activity';
import { agents } from './agents';
import { app } from './app';
import { attachments } from './attachments';
import { browser } from './browser';
import { bypass } from './bypass';
import { cards } from './cards';
import { chat } from './chat';
import { composer } from './composer';
import { context } from './context';
import { documents } from './documents';
import { editor } from './editor';
import { extensions } from './extensions';
import { files } from './files';
import { git } from './git';
import { gitRefs } from './gitRefs';
import { gitProfiles } from './gitProfiles';
import { home } from './home';
import { inbox } from './inbox';
import { intel } from './intel';
import { layout } from './layout';
import { lifecycle } from './lifecycle';
import { lifetime } from './lifetime';
import { mark } from './mark';
import { permissions } from './permissions';
import { policy } from './policy';
import { previews } from './previews';
import { session } from './session';
import { settings } from './settings';
import { shell } from './shell';
import { sidebar } from './sidebar';
import { tools } from './tools';
import { trust } from './trust';
import { ui } from './ui';
import { updates } from './updates';
import { usage } from './usage';
import { viewers } from './viewers';
import { worktrees } from './worktrees';

export const EN_AREAS = {
  app,
  sidebar,
  home,
  settings,
  accounts,
  gitProfiles,
  cards,
  composer,
  chat,
  session,
  usage,
  trust,
  policy,
  attachments,
  worktrees,
  activity,
  agents,
  bypass,
  extensions,
  context,
  lifecycle,
  tools,
  layout,
  editor,
  intel,
  previews,
  documents,
  permissions,
  lifetime,
  git,
  gitRefs,
  files,
  viewers,
  browser,
  shell,
  mark,
  inbox,
  updates,
  ui,
};

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void
  ? I
  : never;
type Strings = UnionToIntersection<(typeof EN_AREAS)[keyof typeof EN_AREAS]['strings']>;

export const en: Strings = Object.assign({}, ...Object.values(EN_AREAS).map((a) => a.strings));

export type MessageKey = keyof typeof en;
export type Dictionary = Readonly<Record<MessageKey, string>>;
