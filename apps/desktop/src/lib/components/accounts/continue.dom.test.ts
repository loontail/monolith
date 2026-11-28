// Continue in another account in a DOM, over the dev mocks: the chat's menu is one list of the
// accounts and gates by the account a continue starts from (a pending move's source, which the core
// takes back first), a hand-off row says a limit before what it does, New chat's menu opens on its
// pick, the dialog's focus follows its lines once they are in, and a chat that said nothing moves
// without a dialog.

import { afterEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ACCOUNT, CHAT } from '$lib/dev/mocks/reference';
import { accounts, app, continuing, limits, sessions } from '$lib/stores';
import { $, all, cleanup, click, focused, settle, show } from '../ui/dom';
import AccountChip from './AccountChip.svelte';
import ContinueDialog from './ContinueDialog.svelte';
import DraftAccountChip from './DraftAccountChip.svelte';

async function world(flags: string): Promise<void> {
  await installDevMocks(`ref${flags}`);
  await Promise.all([app.load(), accounts.load(), limits.load()]);
}

afterEach(async () => {
  continuing.dismiss();
  await cleanup();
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
  it('is one list of the accounts as linked, its own checked, and the way to link one', async () => {
    await world('');
    await openChip(CHAT.limit);
    const labels = all('[data-overlay="menu"] [role="presentation"]').map(text);
    expect(labels).toEqual(['Account']);
    const picks = all('[data-overlay="menu"] [role="menuitemradio"]');
    expect(
      picks.map((r) => accounts.live.find((v) => r.textContent?.includes(v.profile.label))?.profile.id),
    ).toEqual(accounts.live.map((v) => v.profile.id));
    expect(picks.filter((r) => r.getAttribute('aria-checked') === 'true').map(text)).toEqual([
      expect.stringContaining('Claude Work'),
    ]);
    expect(text(rows().at(-1) as HTMLElement)).toBe('Link an AI account');
    expect(document.querySelector('[data-overlay="menu"]')?.textContent).not.toMatch(/Continue in/u);
    // Another account's row asks first: the check does not move.
    await click(row('Claude Personal'));
    await until(() => continuing.asked !== null);
    expect(app.chat(CHAT.limit)?.session.profileId).toBe(ACCOUNT.W);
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

  it('says a limit before "New chat with a summary" on a removed account’s chat', async () => {
    // Claude Personal was removed; its chat's rows lead to a summary. Claude Work is at its limit.
    await world(',acc-removed');
    await openChip(CHAT.done);
    const work = row('Claude Work').querySelector('.text-label');
    expect(work?.textContent?.replace(/\s+/gu, ' ').trim()).toMatch(
      /^Limit until .+ · New chat with a summary$/u,
    );
    expect(work?.querySelector('.text-attention')?.textContent).toMatch(/^Limit until /u);
    expect(text(row('Claude Client'))).toContain('New chat with a summary');
  });
});

describe('New chat’s account menu', () => {
  it('opens on the account that is picked', async () => {
    await world('');
    const client = accounts.view(ACCOUNT.C);
    if (!client) throw new Error('no Claude Client');
    show(DraftAccountChip, { value: client, onpick: () => {} });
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
