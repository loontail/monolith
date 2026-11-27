// The rows of General that are settings and nothing else (docs/design/redesign/accounts-settings.md
// 2.2): the groups "Notify when", "Chats" and "Git", in their order. A row is here once its effect
// is: Pull is what the Git area's Pull does (git.md 6.4), Fetch in the background its fetcher (6.14).

import type { SettingKey } from '$lib/ipc/client';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { SettingsOf, SettingValue, StartMode } from '$lib/stores/settings.svelte';

export interface SwitchRow {
  readonly kind: 'switch';
  readonly row: string;
  readonly setting: SettingsOf<boolean>;
  readonly label: MessageKey;
  /** Other words Search finds it by. */
  readonly words?: string;
  /** It works only with a CLI that takes a flag. */
  readonly flag?: 'thinkingDisplay';
}

export interface ChoiceRow<K extends SettingKey = SettingKey> {
  readonly kind: 'select' | 'segmented';
  readonly row: string;
  readonly setting: K;
  readonly label: MessageKey;
  /** Other words Search finds it by. */
  readonly words?: string;
  readonly items: readonly {
    readonly value: SettingValue<K>;
    readonly label: MessageKey;
    readonly detail?: MessageKey;
  }[];
}

export type GeneralRow = SwitchRow | ChoiceRow;

/** A row whose items are checked against its setting. */
const choice = <K extends SettingKey>(row: ChoiceRow<K>): GeneralRow => row as unknown as ChoiceRow;

export const NOTIFY_ROWS: readonly SwitchRow[] = [
  {
    kind: 'switch',
    row: 'notify-needs-you',
    setting: 'notifications.needsYou',
    label: 'notify.needsYou',
    words: 'notifications notify',
  },
  {
    kind: 'switch',
    row: 'notify-finished',
    setting: 'notifications.finished',
    label: 'notify.finished',
    words: 'notifications notify',
  },
  {
    kind: 'switch',
    row: 'notify-limit-resets',
    setting: 'notifications.limitResets',
    label: 'notify.limitResets',
    words: 'notifications notify',
  },
];

/** The words of the modes a new chat may start in. */
export const MODE_WORDS: Readonly<Record<StartMode, { label: MessageKey; detail: MessageKey }>> = {
  default: { label: 'settings.general.mode.default', detail: 'settings.general.mode.default.detail' },
  acceptEdits: {
    label: 'settings.general.mode.acceptEdits',
    detail: 'settings.general.mode.acceptEdits.detail',
  },
  plan: { label: 'settings.general.mode.plan', detail: 'settings.general.mode.plan.detail' },
  auto: { label: 'settings.general.mode.auto', detail: 'settings.general.mode.auto.detail' },
};

export const CHAT_ROWS: readonly GeneralRow[] = [
  choice({
    kind: 'select',
    row: 'permissions',
    setting: 'chat.defaultPermission',
    label: 'settings.general.permissions',
    items: [
      { value: 'default', ...MODE_WORDS.default },
      { value: 'acceptEdits', ...MODE_WORDS.acceptEdits },
      { value: 'plan', ...MODE_WORDS.plan },
      { value: 'auto', ...MODE_WORDS.auto },
    ],
  }),
  {
    kind: 'switch',
    row: 'thinking-summaries',
    setting: 'chat.thinkingSummaries',
    label: 'settings.general.thinking',
    flag: 'thinkingDisplay',
  },
  {
    kind: 'switch',
    row: 'checklist',
    setting: 'chat.checklist',
    label: 'settings.general.checklist',
  },
];

export const GIT_ROWS: readonly GeneralRow[] = [
  choice({
    kind: 'segmented',
    row: 'git-pull',
    setting: 'git.pull',
    label: 'settings.general.pull',
    words: 'git rebase merge',
    items: [
      { value: 'merge', label: 'settings.general.pull.merge' },
      { value: 'rebase', label: 'settings.general.pull.rebase' },
    ],
  }),
  {
    kind: 'switch',
    row: 'git-background-fetch',
    setting: 'git.backgroundFetch',
    label: 'settings.general.backgroundFetch',
    words: 'git remote fetch',
  },
];
