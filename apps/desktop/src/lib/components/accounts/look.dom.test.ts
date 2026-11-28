// How an AI account looks, in a DOM over the dev mocks: the link form offers its icon and colour,
// drawn as the account will show them, and the account is linked so; its page in Settings changes
// them later, and every mark of the account follows, the chat's row in the side bar too.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountLetter } from '$lib/accounts/names';
import { installDevMocks } from '$lib/dev/mocks';
import { ACCOUNT, CHAT } from '$lib/dev/mocks/reference';
import { AVATAR_COLORS, MARK_GLYPHS } from '$lib/identity';
import { accounts, app, cli, link } from '$lib/stores';
import AccountsPage from '../settings/accounts/AccountsPage.svelte';
import ChatRow from '../shell/ChatRow.svelte';
import { $, all, cleanup, click, settle, show } from '../ui/dom';
import LinkAccountDialog from './LinkAccountDialog.svelte';

beforeEach(async () => {
  await installDevMocks('ref');
  await Promise.all([app.load(), accounts.load(), cli.load()]);
}, 60_000);

afterEach(async () => {
  link.cancel();
  await cleanup();
});

const mark = (root: string) => $(`${root} [data-identity]`);
/** The colour of that name, under `root`. */
const colour = (root: string, name: string): HTMLElement => {
  const found = all(`${root} [data-account-look] [role="radio"]`).find(
    (r) => r.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`no colour ${name}`);
  return found;
};

describe('the look of an account', () => {
  it('is chosen when it is linked, each icon drawn as the account will show it', async () => {
    show(LinkAccountDialog, {});
    link.open();
    await vi.waitFor(() =>
      expect(all('[data-link-look] [data-glyph-tile]')).toHaveLength(MARK_GLYPHS.length),
    );
    const tiles = all('[data-link-look] [data-glyph-tile]');
    // The letter of the name in the colour it would get next, checked; then every sign.
    expect(tiles.map((t) => t.dataset.glyphTile)).toEqual([...MARK_GLYPHS]);
    expect(tiles[0]?.getAttribute('aria-checked')).toBe('true');
    expect(tiles[0]?.querySelector('[data-identity]')?.getAttribute('data-letters')).toBe(
      accountLetter(link.label),
    );
    expect(link.look.color).toBe(AVATAR_COLORS[2]);
    await click('[data-link-look] [data-glyph-tile="rocket"]');
    await click(colour('[data-link-look]', 'Magenta'));
    expect(link.look).toEqual({ color: AVATAR_COLORS[4], glyph: 'rocket' });
    expect(mark('[data-link-look] [data-glyph-tile="rocket"]').style.cssText).toContain('--mark-dark');

    const before = new Set(accounts.live.map((v) => v.profile.id));
    await click('[data-link-sign-in]');
    await vi.waitFor(() => expect(accounts.live.length).toBe(before.size + 1), { timeout: 8000 });
    const made = accounts.live.find((v) => !before.has(v.profile.id));
    expect([made?.profile.color, made?.glyph]).toEqual([AVATAR_COLORS[4], 'rocket']);
  });

  it('changes in Settings, and every mark of the account follows', async () => {
    show(AccountsPage, {});
    const chat = app.chat(CHAT.done);
    if (!chat) throw new Error('no chat');
    show(ChatRow, { item: chat, stop: false });
    await vi.waitFor(() => expect(all('[data-settings-group="look"] [data-glyph-tile]')).not.toEqual([]));
    expect(chat.session.profileId).toBe(ACCOUNT.P);
    expect(mark('[data-detail-head]').dataset.letters).toBe('P');

    await click('[data-settings-group="look"] [data-glyph-tile="heart"]');
    await vi.waitFor(() => expect(accounts.view(ACCOUNT.P)?.glyph).toBe('heart'));
    await settle();
    expect(mark('[data-detail-head]').dataset.glyph).toBe('heart');
    expect($(`[data-account-avatar="${ACCOUNT.P}"]`).dataset.glyph).toBe('heart');
    const checked = all('[data-settings-group="look"] [data-glyph-tile][aria-checked="true"]');
    expect(checked.map((t) => t.dataset.glyphTile)).toEqual(['heart']);

    await click(colour('[data-settings-group="look"]', 'Teal'));
    await vi.waitFor(() => expect(accounts.view(ACCOUNT.P)?.profile.color).toBe(AVATAR_COLORS[2]));
    // The chats carry their account's colour: they were read again.
    await vi.waitFor(() => expect(app.chat(CHAT.done)?.profileColor).toBe(AVATAR_COLORS[2]));
    // Back to the letter.
    await click('[data-settings-group="look"] [data-glyph-tile="initial"]');
    await vi.waitFor(() => expect(accounts.view(ACCOUNT.P)?.glyph).toBe('initial'));
    await settle();
    expect(mark('[data-detail-head]').dataset.letters).toBe('P');
  });

  it('keeps a colour the list has no more, where only the icon changes', async () => {
    // Claude Client has the rings' teal, which no account gets any more.
    show(AccountsPage, {});
    await settle();
    const own = accounts.view(ACCOUNT.C)?.profile.color;
    expect(AVATAR_COLORS).not.toContain(own);
    expect(await accounts.setLook(ACCOUNT.C, { color: own ?? '', glyph: 'leaf' })).toBeNull();
    expect([accounts.view(ACCOUNT.C)?.profile.color, accounts.view(ACCOUNT.C)?.glyph]).toEqual([own, 'leaf']);
    expect((await accounts.setLook(ACCOUNT.C, { color: '#123456', glyph: 'leaf' }))?.code).toBe(
      'lookInvalid',
    );
  });
});
