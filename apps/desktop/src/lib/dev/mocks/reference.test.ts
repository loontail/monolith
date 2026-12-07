// The world of the approved picture (flag `ref`): what its screens say about the chats comes out of
// the same stores that show them.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { needsYouChats, waitingCard } from '$lib/attention/inbox';
import { chatMark } from '$lib/attention/marks';
import { composerProject } from '$lib/chats';
import { projectMarks } from '$lib/components/shell/side';
import { gitApi } from '$lib/git/api';
import type { SessionListItem } from '$lib/ipc/client';
import { lspPort } from '$lib/lsp/port';
import { ui } from '$lib/stores';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { kTokens, shortTokens } from '$lib/usage/tokens';
import { hostPort } from '$lib/workspace/lsp/port';
import { MOCK_AREAS } from './areas';
import { ACCOUNT, ADMIN, ATLAS, BILLING, CHAT, LOONTAIL } from './reference';
import { MockWorld } from './world';

// Half past seven in the evening, as the pictures have it.
const NOW = new Date(2026, 10, 24, 19, 30).getTime();

async function open() {
  const world = new MockWorld(new Set(['ref']), Object.values(MOCK_AREAS));
  const runtime = world.runtime();
  const store = new SessionsStore(
    () => runtime,
    { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => ATLAS },
    (run) => run(),
  );
  const listed = await world.api().listSessions(true);
  const chats = (listed.status === 'ok' ? listed.data : []) as SessionListItem[];
  for (const chat of chats) await store.open(chat.session.id);
  await vi.advanceTimersByTimeAsync(100);
  const item = (id: string) => chats.find((c) => c.session.id === id) as SessionListItem;
  const live = (id: string) => store.get(id);
  return { world, store, chats, item, live };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  ui.unseen.clear();
});
afterEach(() => {
  vi.useRealTimers();
  ui.unseen.clear();
});

describe('the world of the approved picture', () => {
  it('has its projects, accounts and chats, and no others', async () => {
    const { world, chats, item } = await open();
    expect(world.projects.map((p) => p.name)).toEqual([ATLAS, LOONTAIL, BILLING, ADMIN]);
    expect(world.views.map((v) => v.profile.label)).toEqual([
      'Claude Personal',
      'Claude Work',
      'Claude Client',
    ]);
    expect(chats).toHaveLength(8);
    expect(item(CHAT.done).session).toMatchObject({ title: 'Clamp terminal resize', projectId: ATLAS });
    expect(item(CHAT.invoice).session).toMatchObject({ profileId: ACCOUNT.W, projectId: BILLING });
    // New chat starts in the project of the latest chat.
    expect(composerProject(world.projects, chats, null)?.id).toBe(ATLAS);
  });

  it('marks its chats and projects as the side bar shows them', async () => {
    const { chats, item, live } = await open();
    const mark = (id: string) => chatMark(item(id), live(id), ui.unseen.has(id));
    expect(Object.fromEntries(chats.map((c) => [c.session.id, mark(c.session.id)]))).toEqual({
      [CHAT.working]: 'working',
      [CHAT.decide]: 'needsYou',
      [CHAT.done]: 'result',
      // Its last turn was refused at the limit and nothing was sent since.
      [CHAT.limit]: 'failed',
      [CHAT.sketch]: null,
      [CHAT.tray]: 'working',
      [CHAT.invoice]: 'needsYou',
      [CHAT.audit]: 'working',
    });
    const projects = projectMarks(chats, (c) => mark(c.session.id));
    expect([LOONTAIL, BILLING, ADMIN].map((p) => projects.get(p) ?? null)).toEqual([
      'working',
      'needsYou',
      null,
    ]);
  });

  it('has two chats that need the user, the longer wait first, with their cards', async () => {
    const { chats, live, store } = await open();
    const waiting = needsYouChats(chats, live).map((c) => c.session.id);
    expect(waiting).toEqual([CHAT.decide, CHAT.invoice]);
    const card = (id: string) => store.card(waitingCard(live(id))?.id ?? '')?.request;
    expect(card(CHAT.decide)).toMatchObject({ kind: { type: 'permission' } });
    expect(card(CHAT.decide)?.payload).toMatchObject({
      toolInput: { command: 'cargo test -p bridge -- --nocapture' },
    });
    expect(card(CHAT.invoice)).toMatchObject({ kind: { type: 'question' } });
  });

  it('counts the tokens the Inbox, the Agents panel and Usage show', async () => {
    const { live } = await open();
    const total = (id: string) => kTokens(live(id)?.timeline.tokens.total);
    expect([CHAT.working, CHAT.tray, CHAT.audit].map(total)).toEqual(['214k', '61k', '388k']);
    expect(live(CHAT.done)?.timeline.tokens.models.map((m) => kTokens(m.tokens))).toEqual([
      '125k',
      '79k',
      '10k',
    ]);
    const usage = live(CHAT.done)?.timeline.usage;
    expect(Math.round(((usage?.contextTokens ?? 0) / (usage?.contextWindow ?? 1)) * 100)).toBe(21);

    const activity = live(CHAT.working)?.parts.activity;
    const agents = [...(activity?.tasks.values() ?? [])].map((task) => {
      const seconds = Math.round((NOW - task.startedAt) / 1000);
      return [task.title, task.status, shortTokens(task.usage?.tokens), task.model, seconds];
    });
    expect(agents).toEqual([
      ['Start the dev server', 'running', '', null, 79],
      ['Draft the fix', 'completed', '33k', 'claude-opus-5-5', 79],
      ['Trace how a session starts', 'running', '48k', 'claude-sonnet-5-5', 48],
      ['Check resize callers', 'running', '31k', 'claude-sonnet-5-5', 41],
      ['Read the manifests', 'running', '9.6k', 'claude-haiku-5-5', 22],
      ['Find the tests', 'running', '6.2k', 'claude-haiku-5-5', 12],
    ]);
    const fires = activity?.schedule.map((job) => new Date(job.nextFireAt ?? 0).toTimeString().slice(0, 5));
    expect(fires).toEqual(['20:15']);
  });

  it('says what is left of the plans', async () => {
    const { world } = await open();
    const used = (id: string) => world.limits.get(id)?.map((w) => w.usedPercent);
    expect([ACCOUNT.P, ACCOUNT.W, ACCOUNT.C].map(used)).toEqual([
      [38, 91],
      [100, 34],
      [4, 12],
    ]);
    expect(new Date(world.limits.get(ACCOUNT.W)?.[0]?.resetsAt ?? 0)).toEqual(new Date(2026, 10, 24, 21));
  });

  it('has the language servers the picture has', async () => {
    await open();
    const read = await lspPort().overview();
    const languages = read.status === 'ok' ? read.data.languages : [];
    expect(languages.map((l) => [l.id, l.state, l.on])).toEqual([
      ['rust', 'installed', true],
      ['typescript', 'installed', true],
      ['svelte', 'installed', true],
      ['python', 'notInstalled', false],
      ['go', 'notInstalled', false],
    ]);

    const atlas = { projectId: ATLAS, worktreeId: null };
    const preview = await hostPort().preview('rust', atlas);
    // A trusted folder: the server starts without a question.
    expect(preview).toMatchObject({ data: { folder: 'C:\\src\\atlas', trusted: true, needsConfirm: false } });
    const replies: unknown[] = [];
    const started = await hostPort().start(
      'rust',
      atlas,
      (body) => replies.push(JSON.parse(new TextDecoder().decode(body))),
      () => undefined,
    );
    const id = started.status === 'ok' ? started.data.hostId : '';
    await hostPort().send(id, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }));
    await hostPort().send(id, JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }));
    expect(replies).toEqual([
      {
        jsonrpc: '2.0',
        id: 1,
        result: {
          capabilities: {
            textDocumentSync: 1,
            referencesProvider: true,
            hoverProvider: true,
            // rust-analyzer's.
            completionProvider: { triggerCharacters: [':', '.', "'", '('] },
          },
        },
      },
    ]);
    expect(await hostPort().start('python', atlas, vi.fn(), vi.fn())).toMatchObject({
      error: { code: 'notInstalled' },
    });
  });

  it('hovers and completes a Rust file’s items as rust-analyzer answers them', async () => {
    await open();
    const replies: { id?: number; result?: unknown }[] = [];
    const started = await hostPort().start(
      'rust',
      { projectId: ATLAS, worktreeId: null },
      (body) => replies.push(JSON.parse(new TextDecoder().decode(body))),
      () => undefined,
    );
    const id = started.status === 'ok' ? started.data.hostId : '';
    const uri = 'file:///C:/src/atlas/crates/runtime/src/session.rs';
    const text = [
      '/// What a console without a window gets.',
      'const FALLBACK: (u16, u16) = (80, 24);',
      '',
      '/// A size inside the runtime limits.',
      'pub fn size_for(cols: u16, rows: u16) -> (u16, u16) {',
      '    si',
      '}',
    ].join('\n');
    const ask = async (n: number, method: string, params: unknown) => {
      await hostPort().send(id, JSON.stringify({ jsonrpc: '2.0', id: n, method, params }));
      return replies.find((r) => r.id === n)?.result;
    };
    await hostPort().send(
      id,
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'textDocument/didOpen',
        params: { textDocument: { uri, languageId: 'rust', version: 1, text } },
      }),
    );
    // Its module, its signature, a rule and its docs, over the word.
    expect(
      await ask(2, 'textDocument/hover', { textDocument: { uri }, position: { line: 1, character: 8 } }),
    ).toEqual({
      contents: {
        kind: 'markdown',
        value: [
          '```rust\natlas_runtime::session\n```',
          '```rust\nconst FALLBACK: (u16, u16) = (80, 24)\n```',
          '---',
          'What a console without a window gets.',
        ].join('\n\n'),
      },
      range: { start: { line: 1, character: 6 }, end: { line: 1, character: 14 } },
    });
    // Nothing over a word that declares nothing.
    expect(
      await ask(3, 'textDocument/hover', { textDocument: { uri }, position: { line: 4, character: 18 } }),
    ).toBe(null);
    // "si": the function, as a snippet of its parameters that replaces what was typed.
    const listed = (await ask(4, 'textDocument/completion', {
      textDocument: { uri },
      position: { line: 5, character: 6 },
    })) as { isIncomplete: boolean; items: Record<string, unknown>[] };
    expect(listed.isIncomplete).toBe(true);
    expect(listed.items).toEqual([
      {
        label: 'size_for(…)',
        kind: 3,
        detail: 'fn(u16, u16) -> (u16, u16)',
        documentation: { kind: 'markdown', value: 'A size inside the runtime limits.' },
        sortText: 'ffffffef',
        filterText: 'size_for',
        textEdit: {
          range: { start: { line: 5, character: 4 }, end: { line: 5, character: 6 } },
          newText: 'size_for(${1:cols}, ${2:rows})$0',
        },
        insertTextFormat: 2,
      },
    ]);
  });

  it('has the repositories its Git tabs draw: atlas, and billing-api of its own (tabs)', async () => {
    await open();
    const read = async <T>(call: Promise<T>): Promise<T> => {
      await vi.advanceTimersByTimeAsync(100);
      return call;
    };
    const names = async (project: string) => {
      const listed = await read(gitApi.gitRepos(project, false));
      return listed.status === 'ok'
        ? [listed.data.folder.state, listed.data.repos.map((r) => r.name)]
        : listed;
    };
    expect(await names(ATLAS)).toEqual(['ok', ['atlas']]);
    expect(await names(BILLING)).toEqual(['ok', ['billing-api']]);
    expect(await names(LOONTAIL)).toEqual(['none', []]);
    const repo = await read(gitApi.gitRepo('billing-api', 'full'));
    expect(repo.status === 'ok' && [repo.data.brief.head.branch, repo.data.files.map((f) => f.path)]).toEqual(
      ['fix/rounding', ['src/round.ts']],
    );
    const graph = await read(gitApi.gitRefs('billing-api'));
    expect(graph.status === 'ok' && graph.data.locals.map((b) => b.name)).toEqual(['fix/rounding', 'main']);
    expect(await read(gitApi.gitLocate(`root-${BILLING}`, 'src/round.ts'))).toMatchObject({
      data: { kind: 'found', repo: 'billing-api', path: 'src/round.ts' },
    });
  });
});
