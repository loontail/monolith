import type { Component } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import Composer from '$lib/components/Composer.svelte';
import ChatComposer from '$lib/components/chat/ChatComposer.svelte';
import { HEADER_MENU_ITEMS } from '$lib/components/chat/header/slots';
import { CHAT_COMPOSER_CHIPS, HOME_COMPOSER_CHIPS } from '$lib/components/composer/slots';
import AccountsSection from '$lib/components/accounts/AccountsSection.svelte';
import { ACCOUNT_ROW_BADGES } from '$lib/components/accounts/slots';
import { viewFromProfile } from '$lib/accounts/model';
import { accounts } from '$lib/stores';
import { profile } from '$lib/testing';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { duplicateIds } from './index';
import SlotHarness from './SlotHarness.svelte';
import SlotProbe from './SlotProbe.svelte';

const probe = (id: string) => ({ id, component: SlotProbe });
/** The props each probe got, in document order. */
const probes = (html: string) => [...html.matchAll(/data-slot-probe="([^"]*)"/g)].map((m) => m[1]);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;

describe('slots (W2-00b)', () => {
  it('have unique ids, and the built-in entries stay in their order', () => {
    for (const slot of [CHAT_COMPOSER_CHIPS, HOME_COMPOSER_CHIPS, HEADER_MENU_ITEMS, ACCOUNT_ROW_BADGES])
      expect(duplicateIds(slot)).toEqual([]);
    expect(duplicateIds([{ id: 'a' }, { id: 'b' }, { id: 'a' }])).toEqual(['a']);
    expect(HEADER_MENU_ITEMS.map((e) => e.id)).toEqual([
      'rename',
      'stop',
      'worktreeOpenFolder',
      'worktreeRemove',
      // W3-12: Branch chat, through the menu item list.
      'branch',
      'continueAccount',
      'terminal',
      // W3-08: the lifecycle part of the chat menu.
      'lifecycle',
    ]);
    // W2-11 registers its parts through the slots only.
    expect(HOME_COMPOSER_CHIPS.map((e) => e.id)).toEqual(['worktree']);
    expect(ACCOUNT_ROW_BADGES.map((e) => e.id)).toEqual(['policy']);
  });

  it('account rows: badges render after the label with the account', () => {
    accounts.views = [profile('work1234', 'Work'), profile('home1234', 'Personal')].map(viewFromProfile);
    const html = show(AccountsSection, { badges: [probe('b')] });
    expect(probes(html)).toEqual(['view', 'view']);
    expect(html.indexOf('data-slot-probe')).toBeGreaterThan(html.indexOf('Work'));
    expect(html.indexOf('data-slot-probe')).toBeLessThan(html.indexOf('Personal'));
    accounts.views = [];
  });

  it('composers: chips render after the option chips', () => {
    const session = new LiveSession('c1');
    const chatHtml = show(ChatComposer, { session, chips: [probe('x')] });
    expect(probes(chatHtml)).toEqual(['compact,session']);
    expect(chatHtml.indexOf('data-slot-probe')).toBeGreaterThan(chatHtml.indexOf('Permission mode'));
    const homeHtml = show(Composer, { homeChips: [probe('y')] });
    expect(probes(homeHtml)).toEqual(['profileId,projectId']);
    expect(probes(show(Composer))).toEqual([]);
  });
});
