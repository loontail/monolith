// English UI strings for attention (W3-11, docs/design/attention.md): the status bar (accounts
// with their limits and sign-in expiry, the running work, the policy, the CLI version) and
// Settings › Notifications. The Windows notifications' own text is built by the core
// (notifications.rs). Limits and expiry only inform: no string offers or names another
// account (C5), and nothing answers a card from a notification (brief 8.4).

import { area } from './area';

// The key prefixes this area owns.
export const attention = area(['attention.'], {
  'attention.bar.label': 'Status bar',
  // Accounts, their limits and their sign-in.
  'attention.account.limit': '{window} {percent}%',
  'attention.account.limitReached': '{window} limit reached',
  'attention.account.limitsTitle': 'Plan limits',
  'attention.account.noLimits':
    'No limits reported yet. Claude Code reports them while chats of this account run.',
  'attention.account.windowLine': '{percent}% used',
  'attention.account.windowReached': 'Limit reached',
  'attention.account.windowNoFigure': 'Within the limit',
  'attention.account.resets': 'resets {time}',
  'attention.account.asOf': '· as of {time}',
  'attention.account.stale': 'reset since',
  'attention.account.note': 'Limits only inform',
  'attention.account.signedOut': '{count} signed out',
  'attention.account.signedOutTitle': 'Accounts that are not signed in',
  'attention.account.more': '+{count}',
  'attention.accounts.open': 'Open Settings › Accounts',
  'attention.expiry.warning': 'Sign in again by {date}',
  'attention.expiry.urgent': 'Sign-in may end any time',
  'attention.expiry.expired': 'Sign-in expired',
  'attention.expiry.range': 'The sign-in ends between {earliest} and {latest}. Sign in again by {earliest}.',
  'attention.expiry.rangeUrgent': 'The sign-in ends by {latest} at the latest and may end any time now.',
  'attention.expiry.rangeExpired': 'The sign-in reached its latest end on {latest}.',
  'attention.expiry.rangeOk': 'Signed in until between {earliest} and {latest}.',
  'attention.expiry.unknown': 'When the sign-in ends is not known.',
  'attention.expiry.advice': 'Sign in again to this account in Settings › Accounts.',
  // Running work, the CLI.
  'attention.running': '{count} running',
  'attention.running.label': 'Background work in all chats: {counts}',
  'attention.cli.version': 'CLI {version}',
  'attention.cli.versionLabel': 'Claude Code {version}. Open Settings › Command line',
  'attention.cli.none': 'No usable CLI',
  'attention.cli.updated': 'CLI updated · re-verify',
  'attention.cli.updatedTitle': 'Claude Code updated: re-verify',
  'attention.cli.updatedBody':
    'Claude Code is now {version}; Monolith was verified with {verified}. Chats keep working, but some details may differ until Monolith is checked with this version.',
  'attention.cli.gotIt': 'Got it',
  'attention.cli.open': 'Command line settings',
  // Settings › Notifications.
  'attention.section': 'Notifications',
  'attention.section.body': 'Windows notifications, shown only while Monolith is not the active window.',
  'attention.setting.needsYou': 'When a chat needs you',
  'attention.setting.needsYou.note': 'A permission, a question, a plan or a form waits for you.',
  'attention.setting.finished': 'When a chat finishes',
  'attention.setting.finished.note':
    'Once none of its agents works. A background command does not hold it back.',
  'attention.setting.badge': 'Count on the taskbar button',
  'attention.setting.badge.note': 'How many cards wait for you.',
  'attention.setting.privacy':
    'A notification names only the chat and the tool, never a command, a path or what you typed. Clicking it opens the chat or the card; it never answers anything.',
});
