// How an AI account looks, in a DOM over the dev mocks: the link form offers its icon and colour,
// drawn as the account will show them, and the account is linked so; its page in Settings changes
// them later, and every mark of the account follows, the chat's row in the side bar too.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountLetter } from '$lib/accounts/names';
import { installDevMocks } from '$lib/dev/mocks';
import { ACCOUNT, CHAT } from '$lib/dev/mocks/reference';
import { AVATAR_COLORS, MARK_GLYPHS } from '$lib/identity';
import { runtime } from '$lib/runtime';
import { accounts, app, cli, link } from '$lib/stores';
import AccountsPage from '../settings/accounts/AccountsPage.svelte';
import ChatRow from '../shell/ChatRow.svelte';
import { tileOf } from '../shell/side';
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
    expect(mark('[data-link-look] [data-glyph-tile="rocket"]').style.cssText).toContain('--fill-from');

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
    show(ChatRow, { row: tileOf(chat), stop: false });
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

  it('shows a change at once and saves the last of quick changes, one save at a time', async () => {
    show(AccountsPage, {});
    await vi.waitFor(() => expect(all('[data-settings-group="look"] [data-glyph-tile]')).not.toEqual([]));
    expect(accounts.view(ACCOUNT.P)?.glyph).toBe('initial');
    const color = accounts.view(ACCOUNT.P)?.profile.color;
    const real = runtime().profiles.setLook.bind(runtime().profiles);
    const answers: (() => void)[] = [];
    const setLook = vi.spyOn(runtime().profiles, 'setLook').mockImplementation(async (id, look) => {
      await new Promise<void>((resolve) => answers.push(resolve));
      return real(id, look);
    });
    const reload = vi.spyOn(app, 'reloadSessions');
    const checked = () =>
      all('[data-settings-group="look"] [aria-checked="true"]').map(
        (r) => r.dataset.glyphTile ?? r.getAttribute('aria-label'),
      );
    try {
      // An icon, and before its answer a colour and two more icons.
      await click('[data-settings-group="look"] [data-glyph-tile="heart"]');
      expect(checked()).toEqual(['heart', expect.any(String)]);
      await click(colour('[data-settings-group="look"]', 'Teal'));
      await click('[data-settings-group="look"] [data-glyph-tile="moon"]');
      await click('[data-settings-group="look"] [data-glyph-tile="leaf"]');
      expect(checked()).toEqual(['leaf', 'Teal']);
      expect(setLook).toHaveBeenCalledOnce();
      expect(setLook).toHaveBeenLastCalledWith(ACCOUNT.P, { color, glyph: 'heart' });
      // The icon alone: the chats are not read again.
      answers.shift()?.();
      await vi.waitFor(() => expect(setLook).toHaveBeenCalledTimes(2));
      expect(reload).not.toHaveBeenCalled();
      expect(setLook).toHaveBeenLastCalledWith(ACCOUNT.P, { color: AVATAR_COLORS[2], glyph: 'leaf' });
      expect(checked()).toEqual(['leaf', 'Teal']);
      answers.shift()?.();
      await vi.waitFor(() => expect(accounts.view(ACCOUNT.P)?.glyph).toBe('leaf'));
      expect(accounts.view(ACCOUNT.P)?.profile.color).toBe(AVATAR_COLORS[2]);
      // The colour changed: the chats, which carry it, are read again.
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
      await settle();
      expect(setLook).toHaveBeenCalledTimes(2);
      expect(checked()).toEqual(['leaf', 'Teal']);
    } finally {
      setLook.mockRestore();
      reload.mockRestore();
    }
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
