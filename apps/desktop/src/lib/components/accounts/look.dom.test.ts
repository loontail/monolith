// How an AI account looks, in a DOM over the dev mocks: the link form's mark opens the icon editor
// at its pencil, and the account is linked so; its page in Settings changes the look the same way
// later (a sign, an emoji, a colour, Reset), and every mark of the account follows, the chat's row
// in the side bar too. What is chosen stays in the editor until Done; Escape leaves it, a press
// outside keeps it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountLetter } from '$lib/accounts/names';
import { installDevMocks } from '$lib/dev/mocks';
import { ACCOUNT, CHAT } from '$lib/dev/mocks/reference';
import { AVATAR_COLORS } from '@monolith/design-system/identity';
import { runtime } from '$lib/runtime';
import { accounts, app, cli, link } from '$lib/stores';
import AccountsPage from '../settings/accounts/AccountsPage.svelte';
import ChatRow from '../shell/ChatRow.svelte';
import { tileOf } from '../shell/side';
import { $, all, cleanup, click, measureCuts, press, settle, show } from '@monolith/design-system/dom';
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
const editor = '[data-icon-editor="account"]';
/** Opens the icon editor at the pencil under `root`. */
async function openEditor(root: string): Promise<void> {
  await click(`${root} [data-mark-pen]`);
  await vi.waitFor(() => expect(all(editor)).toHaveLength(1));
}
/** A tab of the signs: Glyphs, Emoji or Letters. */
const tab = (name: string): HTMLElement => {
  const found = all(`${editor} [data-sign-tabs] [role="radio"]`).find((r) => r.textContent?.trim() === name);
  if (!found) throw new Error(`no tab ${name}`);
  return found;
};
/** Types into the editor's search. */
async function search(text: string): Promise<void> {
  const field = $(`${editor} [role="searchbox"]`) as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

describe('the look of an account', () => {
  it('is chosen when it is linked, at the pencil on its mark', async () => {
    show(LinkAccountDialog, {});
    link.open();
    await vi.waitFor(() => expect(all('[data-link-look] [data-mark-pen]')).toHaveLength(1));
    // The letter of the name in the colour it would get next, as large as every mark with the
    // corner pencil: its 22 px hide a smaller one.
    expect(mark('[data-link-look]').dataset.letters).toBe(accountLetter(link.label));
    expect(mark('[data-link-look]').style.width).toBe('44px');
    expect(link.look.color).toBe(AVATAR_COLORS[2]);
    await openEditor('[data-link-look]');
    await click(tab('Glyphs'));
    await click(`${editor} [data-tile="briefcase"]`);
    await click(`${editor} [data-step="color"]`);
    await click(`${editor} [data-color="${AVATAR_COLORS[4]}"]`);
    await click(`${editor} [data-editor-done]`);
    expect(all(editor)).toHaveLength(0);
    expect(link.look).toEqual({ color: AVATAR_COLORS[4], glyph: 'briefcase', emoji: null, letters: null });
    expect(mark('[data-link-look]').dataset.glyph).toBe('briefcase');

    const before = new Set(accounts.live.map((v) => v.profile.id));
    await click('[data-link-sign-in]');
    await vi.waitFor(() => expect(accounts.live.length).toBe(before.size + 1), { timeout: 8000 });
    const made = accounts.live.find((v) => !before.has(v.profile.id));
    expect([made?.profile.color, made?.glyph]).toEqual([AVATAR_COLORS[4], 'briefcase']);
  });

  it('changes in Settings, an emoji and a colour, and every mark of the account follows', async () => {
    show(AccountsPage, {});
    const chat = app.chat(CHAT.done);
    if (!chat) throw new Error('no chat');
    show(ChatRow, { row: tileOf(chat), stop: false });
    await vi.waitFor(() => expect(all('[data-detail-head] [data-mark-pen]')).toHaveLength(1));
    expect(chat.session.profileId).toBe(ACCOUNT.P);
    expect(mark('[data-detail-head]').dataset.letters).toBe('P');

    // An emoji, found by its name.
    await openEditor('[data-detail-head]');
    await click(tab('Emoji'));
    await vi.waitFor(() => expect(all(`${editor} [data-sign-grid]`)).toHaveLength(1), { timeout: 8000 });
    await search('fox');
    await click(`${editor} [data-tile="fox"]`);
    await click(`${editor} [data-editor-done]`);
    await vi.waitFor(() => expect(accounts.view(ACCOUNT.P)?.emoji).toBe('fox'));
    await settle();
    expect(mark('[data-detail-head]').dataset.emoji).toBe('fox');
    expect($(`[data-account-avatar="${ACCOUNT.P}"]`).dataset.emoji).toBe('fox');

    // A colour; the chats carry their account's colour: they were read again.
    await openEditor('[data-detail-head]');
    await click(`${editor} [data-step="color"]`);
    await click(`${editor} [data-color="${AVATAR_COLORS[2]}"]`);
    await click(`${editor} [data-editor-done]`);
    await vi.waitFor(() => expect(accounts.view(ACCOUNT.P)?.profile.color).toBe(AVATAR_COLORS[2]));
    await vi.waitFor(() => expect(app.chat(CHAT.done)?.profileColor).toBe(AVATAR_COLORS[2]));
    expect(accounts.view(ACCOUNT.P)?.emoji).toBe('fox');

    // Reset: its letter again, in the colour it has.
    await openEditor('[data-detail-head]');
    await click(`${editor} [data-editor-reset]`);
    await click(`${editor} [data-editor-done]`);
    await vi.waitFor(() => expect(accounts.view(ACCOUNT.P)?.emoji).toBeNull());
    await settle();
    expect(accounts.view(ACCOUNT.P)?.glyph).toBe('initial');
    expect(mark('[data-detail-head]').dataset.letters).toBe('P');
  });

  it('is the editor’s until Done; Escape leaves it, a press outside keeps it', async () => {
    show(AccountsPage, {});
    await vi.waitFor(() => expect(all('[data-detail-head] [data-mark-pen]')).toHaveLength(1));
    const setLook = vi.spyOn(runtime().profiles, 'setLook');
    try {
      await openEditor('[data-detail-head]');
      await click(tab('Glyphs'));
      // Chosen: the sign's button shows it, not the account.
      await click(`${editor} [data-tile="landmark"]`);
      expect(mark(`${editor} [data-step="sign"]`).dataset.glyph).toBe('landmark');
      expect(mark('[data-detail-head]').dataset.letters).toBe('P');
      await press('Escape');
      expect(all(editor)).toHaveLength(0);
      expect(setLook).not.toHaveBeenCalled();
      expect(accounts.view(ACCOUNT.P)?.glyph).toBe('initial');

      await openEditor('[data-detail-head]');
      await click(tab('Glyphs'));
      await click(`${editor} [data-tile="landmark"]`);
      await click('[data-detail-head] h3');
      await vi.waitFor(() => expect(accounts.view(ACCOUNT.P)?.glyph).toBe('landmark'));
      expect(setLook).toHaveBeenCalledOnce();
      expect(setLook).toHaveBeenLastCalledWith(ACCOUNT.P, {
        color: accounts.view(ACCOUNT.P)?.profile.color,
        glyph: 'landmark',
        emoji: null,
        letters: null,
      });
    } finally {
      setLook.mockRestore();
    }
  });

  it('keeps a colour the list has no more, where only the icon changes', async () => {
    // Claude Client has the rings' teal, which no account gets any more.
    show(AccountsPage, {});
    await settle();
    const own = accounts.view(ACCOUNT.C)?.profile.color;
    expect(AVATAR_COLORS).not.toContain(own);
    expect(
      await accounts.setLook(ACCOUNT.C, { color: own ?? '', glyph: 'leaf', emoji: null, letters: null }),
    ).toBeNull();
    expect([accounts.view(ACCOUNT.C)?.profile.color, accounts.view(ACCOUNT.C)?.glyph]).toEqual([own, 'leaf']);
    expect(
      (await accounts.setLook(ACCOUNT.C, { color: '#123456', glyph: 'leaf', emoji: null, letters: null }))
        ?.code,
    ).toBe('lookInvalid');
  });
});

describe('what is known of an account', () => {
  it('cuts its folder at its start, where a path says least, whole in its tooltip', async () => {
    // The folder's line has the room of 20 characters; its name is cut text too, the path is the mono one.
    measureCuts((el) => (el.closest('[data-account-fact="folder"]') ? 140 : 1000));
    show(AccountsPage, {});
    await vi.waitFor(() => expect(all('[data-account-fact="folder"] [data-cut-text].mono')).toHaveLength(1));
    const path = $('[data-account-fact="folder"] [data-cut-text].mono');
    await vi.waitFor(() => expect(path.dataset.cut).toBe('start'));
    const whole = path.textContent?.trim() ?? '';
    expect(whole).toMatch(/Monolith/u);
    expect(path.dataset.tip).toBe(whole);
  });
});
