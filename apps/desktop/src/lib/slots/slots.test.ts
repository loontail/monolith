import type { Component } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import ChatRow from '$lib/components/ChatRow.svelte';
import Composer from '$lib/components/Composer.svelte';
import ProjectRow from '$lib/components/ProjectRow.svelte';
import TitleBar from '$lib/components/TitleBar.svelte';
import ChatComposer from '$lib/components/chat/ChatComposer.svelte';
import ChatTab from '$lib/components/layout/ChatTab.svelte';
import { HEADER_BADGES, HEADER_MENU_ITEMS } from '$lib/components/chat/header/slots';
import { CHAT_COMPOSER_CHIPS, HOME_COMPOSER_CHIPS } from '$lib/components/composer/slots';
import { CHAT_ROW_SLOTS, PROJECT_COUNTS, projectCounts } from '$lib/components/sidebar/slots';
import AccountsSection from '$lib/components/accounts/AccountsSection.svelte';
import { ACCOUNT_ROW_BADGES } from '$lib/components/accounts/slots';
import { viewFromProfile } from '$lib/accounts/model';
import { accounts } from '$lib/stores';
import { profile } from '$lib/testing';
import { TITLEBAR_BADGES } from '$lib/components/titlebar/slots';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import { duplicateIds } from './index';
import SlotHarness from './SlotHarness.svelte';
import SlotProbe from './SlotProbe.svelte';

const probe = (id: string) => ({ id, component: SlotProbe });
/** The props each probe got, in document order. */
const probes = (html: string) => [...html.matchAll(/data-slot-probe="([^"]*)"/g)].map((m) => m[1]);
const strip = (html: string) => html.replace(/<!--[^>]*-->/g, '');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;

describe('slots (W2-00b)', () => {
  it('have unique ids, and the built-in entries stay in their order', () => {
    for (const slot of [
      CHAT_COMPOSER_CHIPS,
      HOME_COMPOSER_CHIPS,
      HEADER_BADGES,
      HEADER_MENU_ITEMS,
      CHAT_ROW_SLOTS.leading,
      CHAT_ROW_SLOTS.glyphs,
      CHAT_ROW_SLOTS.trailing,
      PROJECT_COUNTS,
      TITLEBAR_BADGES,
      ACCOUNT_ROW_BADGES,
    ])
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
    // W3-04: the account avatar leads each chat row.
    expect(CHAT_ROW_SLOTS.leading.map((e) => e.id)).toEqual(['account']);
    // W2-11 registers its parts through the slots only.
    expect(HOME_COMPOSER_CHIPS.map((e) => e.id)).toEqual(['worktree']);
    // W3-01b: background work on the chat tab, the chat rows, the projects and the title bar.
    expect(HEADER_BADGES.map((e) => e.id)).toEqual(['worktreeBranch', 'bypass', 'background']);
    expect(CHAT_ROW_SLOTS.glyphs.map((e) => e.id)).toEqual(['worktree', 'branch']);
    // W3-03 marks a bypass chat in the header, the sidebar row and the title bar.
    expect(CHAT_ROW_SLOTS.trailing.map((e) => e.id)).toEqual(['bypass', 'background']);
    expect(TITLEBAR_BADGES.map((e) => e.id)).toEqual(['bypass', 'policy', 'background', 'inbox', 'warnings']);
    expect(ACCOUNT_ROW_BADGES.map((e) => e.id)).toEqual(['policy']);
    expect(PROJECT_COUNTS.map((e) => e.id)).toEqual(['waiting', 'working', 'failed', 'background']);
  });

  it('chat row: leading, glyph and trailing entries render around the state and title', () => {
    const item = chat('c1', 'p1', { title: 'The title' });
    const plain = show(ChatRow, { item });
    expect(probes(plain)).toEqual([]);
    const html = show(ChatRow, {
      item,
      slots: { leading: [probe('lead')], glyphs: [probe('glyph')], trailing: [probe('trail')] },
    });
    expect(probes(html)).toEqual(['item', 'item', 'item']);
    const at = (s: string) => html.indexOf(s);
    const first = at('data-slot-probe');
    const title = at('The title');
    expect(first).toBeLessThan(at('role="img"'));
    expect(html.lastIndexOf('data-slot-probe')).toBeGreaterThan(title);
    expect(html.indexOf('data-slot-probe', first + 1)).toBeLessThan(title);
  });

  it('project counts: only non-zero counts render, in list order', () => {
    const chats = [
      chat('a', 'p1', { status: { state: 'working' } }),
      chat('b', 'p1', { status: { state: 'working' } }),
      chat('c', 'p1', {}, 0, { openInteractions: 1 }),
      chat('d', 'p1'),
    ];
    expect(projectCounts(chats).map((c) => [c.id, c.value])).toEqual([
      ['waiting', 1],
      ['working', 2],
    ]);
    expect(projectCounts([chat('d', 'p1')])).toEqual([]);
    const props = { project: project('p1', 'proj'), chats, totalChats: chats.length };
    const html = show(ProjectRow, props);
    expect(html).toContain('data-project-counts');
    expect(html).toContain('1 need you');
    expect(html).toContain('2 working');
    expect(html.indexOf('1 need you')).toBeLessThan(html.indexOf('2 working'));
    const custom = show(ProjectRow, {
      ...props,
      counts: [{ id: 'all', count: (c: unknown[]) => c.length, component: SlotProbe }],
    });
    expect(probes(custom)).toEqual(['count']);
    expect(show(ProjectRow, { ...props, chats: [chat('d', 'p1')] })).not.toContain('data-project-counts');
  });

  it('title bar: its badges render in the badge slot', () => {
    expect(strip(show(TitleBar))).toContain('aria-label="Inbox"');
    const html = show(TitleBar, { badges: [probe('one'), probe('two')] });
    expect(probes(html)).toEqual(['', '']);
    expect(html).not.toContain('aria-label="Inbox"');
  });

  it('account rows: badges render after the label with the account', () => {
    accounts.views = [profile('work1234', 'Work'), profile('home1234', 'Personal')].map(viewFromProfile);
    const html = show(AccountsSection, { badges: [probe('b')] });
    expect(probes(html)).toEqual(['view', 'view']);
    expect(html.indexOf('data-slot-probe')).toBeGreaterThan(html.indexOf('Work'));
    expect(html.indexOf('data-slot-probe')).toBeLessThan(html.indexOf('Personal'));
    accounts.views = [];
  });

  it('chat tab (the header row since W3-13 phase B): badges render compact with the chat and its session', () => {
    const item = chat('c1', 'p1');
    const session = new LiveSession('c1');
    const tab = { id: 'chat:c1', kind: 'chat' as const, title: '', chatId: 'c1' };
    const props = { tab, chat: item, session, active: true, alone: false, onactivate: () => {} };
    const html = show(ChatTab, { ...props, badges: [probe('b')] });
    expect(probes(html)).toEqual(['chat,compact,session']);
    expect(html).toContain('role="tab"');
    expect(probes(show(ChatTab, { ...props, badges: [] }))).toEqual([]);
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
