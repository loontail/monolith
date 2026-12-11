// Continue in another account in a DOM, over the dev mocks: the chat's menu has its own account as
// the card at its head, the others as linked, and gates by the account a continue starts from (a pending move's source, which the core
// takes back first), a hand-off row says a limit before what it does, New chat's menu opens on its
// pick, the dialog's focus follows its lines once they are in, and a chat that said nothing moves
// without a dialog. The clock stands at 14:00 local time: the reference's windows reset at fixed
// hours (the five-hour one at 21:00), which a test run late in the day would see tomorrow.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ACCOUNT, CHAT } from '$lib/dev/mocks/reference';
import { accounts, app, continuing, limits, link, sessions, ui } from '$lib/stores';
import { $, all, cleanup, click, focused, settle, show } from '@monolith/design-system/dom';
import AccountChip from './AccountChip.svelte';
import ContinueDialog from './ContinueDialog.svelte';

async function world(flags: string): Promise<void> {
  await installDevMocks(`ref${flags}`);
  await Promise.all([app.load(), accounts.load(), limits.load()]);
}

beforeEach(() => {
  // Only the date: the mocks' waits and the DOM's settling keep their real timers.
  vi.useFakeTimers({ now: new Date(2026, 10, 24, 14, 0, 0), toFake: ['Date'] });
});
afterEach(async () => {
  continuing.dismiss();
  await cleanup();
  vi.useRealTimers();
});

const until = async (what: () => boolean) => {
  for (let i = 0; i < 100 && !what(); i++) await settle();
  expect(what()).toBe(true);
};
const rows = () => all('[data-overlay="menu"] [role^="menuitem"]');
const row = (label: string) => {
  const found = rows().find((r) => r.textContent?.includes(label));
  if (!found) throw new Error(`no row ${label}`);
  return found;
};
const text = (el: HTMLElement) => el.textContent.replace(/\s+/gu, ' ').trim();
const openChip = async (chat: string) => {
  show(AccountChip, { sessionId: chat });
  show(ContinueDialog, {});
  await settle();
  await click('[data-account-chip]');
  await until(() => rows().length > 0);
};

describe('the account menu of a chat', () => {
  it('has its own account as the card at its head, the others as linked, and the way to link one', async () => {
    await world('');
    await openChip(CHAT.limit);
    // Its plan, its e-mail and its own figures, with when each resets.
    const card = $('[data-overlay="menu"] [data-account-card]');
    expect(card.getAttribute('data-account-card')).toBe(ACCOUNT.W);
    expect(card.getAttribute('role')).toBe('menuitem');
    expect(text($('[data-account-about]'))).toBe('Team · polina@atlas.example.com');
    expect(all('[data-account-limits] [role="meter"]').map((m) => m.getAttribute('aria-label'))).toEqual([
      '5 hours',
      'Week',
    ]);
    // A few words to see, the whole sentence to hear and in the tooltip; amber where it is reached.
    expect(text($('[data-account-limits]'))).toMatch(
      /^5 hours 100% until 21:00 Resets at 21:00, in .+Week 34% resets Sat Resets on Saturday at 09:00$/u,
    );
    const resets = all('[data-account-limits] [data-limit-resets]');
    expect(
      resets.map((r) => [r.getAttribute('data-limit-resets'), r.classList.contains('text-attention')]),
    ).toEqual([
      ['until', true],
      ['resets', false],
    ]);
    expect(resets[1]?.getAttribute('data-tip')).toBe('Resets on Saturday at 09:00');
    // Its few words are cut with the ellipsis against them where the column is narrower.
    expect(resets.map((r) => r.querySelector('[data-cut-text]')?.getAttribute('aria-hidden'))).toEqual([
      'true',
      'true',
    ]);
    expect(text($('[data-account-limits-foot]'))).toBe('Used of each limit · updated 4 min ago');
    // A menu's card, which glass frosts as a plate of its own (theme.css `frost-pop`); on it what is
    // said quietly is in the secondary tone, never the faintest, which the frost would not hold.
    expect(card.hasAttribute('data-menu-card')).toBe(true);
    expect($('[data-overlay="menu"]').classList.contains('frost-pop')).toBe(true);
    for (const quiet of [resets[1], $('[data-account-limits-foot]')]) {
      expect(quiet?.classList.contains('text-muted')).toBe(true);
      expect(quiet?.classList.contains('text-faint')).toBe(false);
    }
    expect(card.querySelector('.text-faint')).toBeNull();
    // No other account's figures, and it is no row again; another's word names its window.
    expect(all('[data-overlay="menu"] [role="meter"]')).toHaveLength(2);
    expect(row('Claude Personal').querySelector('[data-account-word="low"]')?.textContent?.trim()).toBe(
      'Week: 9% left',
    );
    const picks = all('[data-overlay="menu"] [role="menuitemradio"]');
    expect(
      picks.map((r) => accounts.live.find((v) => r.textContent?.includes(v.profile.label))?.profile.id),
    ).toEqual(accounts.live.map((v) => v.profile.id).filter((id) => id !== ACCOUNT.W));
    expect(picks.filter((r) => r.getAttribute('aria-checked') === 'true')).toEqual([]);
    expect(text(rows().at(-1) as HTMLElement)).toBe('Link an AI account');
    expect(document.querySelector('[data-overlay="menu"]')?.textContent).not.toMatch(/Continue in/u);
    // Another account's row asks first: the account does not change.
    await click(row('Claude Personal'));
    await until(() => continuing.asked !== null);
    expect(app.chat(CHAT.limit)?.session.profileId).toBe(ACCOUNT.W);
  });

  it('shows its models’ windows in the card, as the stream reports them', async () => {
    await world(',acc-limits-model');
    await openChip(CHAT.limit);
    expect(all('[data-account-limits] [role="meter"]').map((m) => m.getAttribute('aria-label'))).toEqual([
      '5 hours',
      'Week',
      'Week, Fable',
    ]);
    expect(text($('[data-account-limits]'))).toMatch(
      /Week, Fable 12% resets Sat Resets on Saturday at 09:00$/u,
    );
    // A model's window makes no word on another account's row.
    expect(row('Claude Personal').querySelector('[data-account-word]')?.textContent?.trim()).toBe(
      'Week: 9% left',
    );
  });

  it('leads from the card to the account’s page in Settings', async () => {
    await world('');
    await openChip(CHAT.limit);
    expect($('[data-overlay="menu"] [data-account-card] svg.lucide-settings')).not.toBeNull();
    await click('[data-overlay="menu"] [data-account-card]');
    await until(() => ui.settings.open);
    expect(ui.settings.section).toBe('aiAccounts');
    expect(ui.settings.focus?.account).toBe(ACCOUNT.W);
    ui.closeSettings();
  });

  it('offers its own account’s sign-in under the card, where it needs one', async () => {
    await world(',acc-signedout,open:done');
    await openChip(CHAT.done);
    expect($('[data-account-state="signedOut"]').textContent?.trim()).toBe('Signed out');
    expect(all('[data-account-limits]')).toEqual([]);
    expect(rows().map(text)).toContain('Sign in');
  });

  it('gates by where a continue starts: a pending move’s source', async () => {
    // "Fix flaky migration" went on in Claude Personal, from Claude Work, whose switches are off.
    await world(',moved-pending,cont-off');
    await openChip(CHAT.limit);
    expect(text(row('Claude Client'))).toContain('Off for Claude Work chats');
    expect(row('Claude Client').hasAttribute('data-dim')).toBe(true);
    // Back to where it came from is the undo: no gate.
    expect(text(row('Claude Work'))).not.toContain('Off for');
    expect(row('Claude Work').hasAttribute('data-dim')).toBe(false);
  });

  it('says a limit beside "New chat with a summary" on a removed account’s chat', async () => {
    // Claude Personal was removed; its chat's rows lead to a summary. Claude Work is at its limit.
    await world(',acc-removed');
    await openChip(CHAT.done);
    expect($('[data-account-state="removed"]').textContent?.trim()).toBe('Removed');
    const work = row('Claude Work');
    expect(work.querySelector('[data-account-word="reached"]')?.textContent).toMatch(/^Limit until /u);
    expect(work.querySelector('[data-account-word]')?.classList.contains('text-attention')).toBe(true);
    expect(text(work)).toMatch(/New chat with a summary$/u);
    expect(text(row('Claude Client'))).toContain('New chat with a summary');
  });

  it('shows a removed account’s card, which leads nowhere: it has no page in Settings', async () => {
    await world(',acc-removed');
    await openChip(CHAT.done);
    const card = $('[data-overlay="menu"] [data-account-card]');
    expect(card.getAttribute('aria-disabled')).toBe('true');
    expect(card.hasAttribute('aria-description')).toBe(false);
    expect(card.querySelector('svg.lucide-settings')).toBeNull();
    await click(card);
    await settle();
    expect(ui.settings.open).toBe(false);
  });

  it('brings its own sign-in forward while it runs, rather than offering another', async () => {
    await world(',acc-signedout,open:done,link-wait');
    show(AccountChip, { sessionId: CHAT.done });
    await settle();
    const id = app.chat(CHAT.done)?.session.profileId;
    if (!id) throw new Error('no account');
    await accounts.signInAgain(id, 'card');
    await until(() => link.busy(id));
    await click('[data-account-chip]');
    await until(() => rows().length > 0);
    expect($('[data-account-state="signingIn"]').textContent?.trim()).toBe('Signing in');
    expect(rows().map(text)).not.toContain('Sign in');
    await click(row('Show the sign-in'));
    await until(() => link.place === 'dialog');
    link.cancel();
  });
});

describe('New chat’s account menu', () => {
  it('opens on the account that is picked', async () => {
    await world('');
    const client = accounts.view(ACCOUNT.C);
    if (!client) throw new Error('no Claude Client');
    show(AccountChip, { value: client, onpick: () => {} });
    await settle();
    await click('[data-draft-account]');
    await until(() => rows().length > 0);
    expect(focused()).toContain('Claude Client');
    expect(row('Claude Client').getAttribute('aria-checked')).toBe('true');
  });
});

describe('the Continue dialog', () => {
  it('puts the focus on Continue once lines without an amber one are in', async () => {
    // From Claude Personal to Claude Client: both personal plans; the preview takes longer than the
    // dialog waits, so it opens on its loading lines first.
    await world(',open:done');
    await openChip(CHAT.done);
    await click(row('Claude Client'));
    await until(() => all('[data-continue-yes]').length > 0 && all('[data-continue-line]').length > 0);
    await settle();
    expect(document.activeElement).toBe($('[data-continue-yes]'));
  });

  it('keeps Cancel focused beside an amber line', async () => {
    await world('');
    await openChip(CHAT.limit);
    await click(row('Claude Personal'));
    await until(() => all('[data-continue-line="toPersonal"]').length > 0);
    await settle();
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    // The chat is in Claude Work: its card is "Now"; the arrow stands between the two.
    expect(text($('[data-continue-side="from"]'))).toMatch(/^Now Claude Work/u);
    expect($('[data-continue-arrow]').getAttribute('aria-hidden')).toBe('true');
  });

  it('says "From" where a pending move started: the chat is in another account by now', async () => {
    // "Fix flaky migration" went on in Claude Personal, from Claude Work, which the core takes back first.
    await world(',moved-pending');
    await openChip(CHAT.limit);
    await click(row('Claude Client'));
    await until(() => all('[data-continue-side="from"]').length > 0);
    expect(app.chat(CHAT.limit)?.session.profileId).toBe(ACCOUNT.P);
    expect(text($('[data-continue-side="from"]'))).toMatch(/^From Claude Work/u);
    expect(text($('[data-continue-side="to"]'))).toMatch(/^Continues in Claude Client/u);
  });

  it('never shows for a chat that said nothing: the account changes at once', async () => {
    await world(',cont-fresh');
    // Its conversation is open (its chip is in its header): read, with no message in it.
    await sessions.open(CHAT.limit);
    await until(() => sessions.get(CHAT.limit)?.loaded === true);
    await openChip(CHAT.limit);
    let seen = false;
    const watch = new MutationObserver(() => {
      if (document.querySelector('[data-continue-dialog]')) seen = true;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await click(row('Claude Personal'));
    await until(() => app.chat(CHAT.limit)?.session.profileId === ACCOUNT.P);
    watch.disconnect();
    expect(seen).toBe(false);
    expect(continuing.asked).toBeNull();
  });
});
