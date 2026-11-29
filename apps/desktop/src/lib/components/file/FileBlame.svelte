<script lang="ts">
  // A file's Blame: the editor as in Edit, with who wrote each line of the saved file last in a
  // gutter left of the numbers (workspace/editor/blame.ts), its placeholders until git answers. The
  // pointer over a line's mark brings its commit's card after 300 ms; a click opens the commit in
  // the Git tab. The text's menu brings
  // the card of the caret's line with the focus in it, Open commit there. What keeps the lines
  // from being told (no repository, a file git does not track, one too long, lines git counts
  // otherwise, a failure) is a strip over the text, which stays editable.
  import { untrack } from 'svelte';
  import { Button, Strip } from '$lib/components/ui';
  import { CircleX, Info } from '$lib/components/ui/icons';
  import { git } from '$lib/git';
  import { gitApi, type BlameCommit, type GitError } from '$lib/git/api';
  import { commitsOf, gitLinesOf, keptLines } from '$lib/git/blame';
  import { errorOf } from '$lib/git/errors';
  import { LocatedFile } from '$lib/git/located.svelte';
  import { minute } from '$lib/git/minute.svelte';
  import { openCommit } from '$lib/git/open';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { type BlamedLine, blameGutter, blameLines, blameNow, blameSlot } from '$lib/workspace/editor/blame';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { kindOf } from '$lib/workspace/eol';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import BlameCard from '../git/BlameCard.svelte';
  import { FOLDER_TEXT } from './GitState.svelte';

  interface Props {
    tab: TabRef;
    doc: FileDoc;
    buffer: Buffer;
    visible: boolean;
  }

  let { tab, doc, buffer, visible }: Props = $props();
  const t = i18n.t;

  const HOVER_MS = 300;

  const file = new LocatedFile(() => ({
    target: tab.target ?? null,
    projectId: tab.projectId,
    visible,
    touched: doc.touched,
  }));
  let found = $derived(file.located?.kind === 'found' ? file.located : null);
  let repo = $derived(found?.repo ?? null);
  $effect(() => {
    if (visible && repo) return repo.look('panel');
  });
  $effect(() => {
    if (visible) return minute.follow();
  });

  // ---- The gutter ----

  const hooks = {
    enter: (commit: BlameCommit, at: HTMLElement) => soon(commit, at),
    leave: () => leave(),
    open: (commit: BlameCommit) => {
      const project = found ? git.projectOf(found.repo.id) : null;
      stop();
      cardOpen = false;
      if (found && project) openCommit(project, found.repo.id, commit.id);
    },
    show: (commit: BlameCommit, anchor: HTMLElement) => {
      stop();
      card = { commit, anchor, focus: true };
      cardOpen = true;
    },
  };

  $effect(() => {
    const b = buffer;
    untrack(() => b.apply({ effects: blameSlot.reconfigure(blameGutter(hooks)) }));
    return () => b.apply({ effects: blameSlot.reconfigure([]) });
  });
  $effect(() => {
    const now = minute.now;
    untrack(() => buffer.apply({ effects: blameNow(now) }));
  });
  // No repository git reads the file in: no answer is coming, the placeholders go.
  $effect(() => {
    const at = file.located;
    if (at && at.kind !== 'found') untrack(() => buffer.apply({ effects: blameLines([], minute.now) }));
  });

  // ---- Reading git's blame ----

  type Got =
    | { kind: 'reading' }
    | { kind: 'ok' }
    | { kind: 'said'; text: MessageKey }
    | { kind: 'failed'; error: GitError };

  let got = $state.raw<Got>({ kind: 'reading' });
  let turn = 0;

  /**
   * git's lines laid on the editor's text: the saved one, and where each of its lines is now. A line
   * of git's with a lone `\r` is several of the editor's, each told the same commit.
   */
  function lay(commits: readonly (BlameCommit | null)[]): boolean {
    const saved = buffer.saved;
    const ends = Array.from(buffer.savedBreaks, (code) => kindOf(code) !== 'cr');
    const of = gitLinesOf(saved.lines, saved.line(saved.lines).text, ends);
    if (of.reduce((most, g) => Math.max(most, g + 1), 0) !== commits.length) return false;
    const before = Array.from({ length: saved.lines }, (_, i) => saved.line(i + 1).text);
    const now = buffer.state.doc;
    const after = now.eq(saved) ? before : Array.from({ length: now.lines }, (_, i) => now.line(i + 1).text);
    const at = after === before ? before.map((_, i) => i + 1) : keptLines(before, after);
    const lines: BlamedLine[] = [];
    of.forEach((g, i) => {
      const [commit, line] = [commits[g], at[i]];
      if (commit && line) lines.push({ line, commit, text: before[i] ?? '' });
    });
    buffer.apply({ effects: blameLines(lines, minute.now) });
    return true;
  }

  async function read(repoId: string, path: string): Promise<void> {
    const mine = ++turn;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await gitApi
        .gitBlame(repoId, path, null)
        .catch((e: unknown) => ({ status: 'error' as const, error: errorOf(e) }));
      if (mine !== turn) return;
      if (r.status === 'error') {
        if (r.error.code === 'notTracked') got = { kind: 'said', text: 'git.blame.notTracked' };
        else if (r.error.code !== 'cancelled') got = { kind: 'failed', error: r.error };
        buffer.apply({ effects: blameLines([], minute.now) });
        return;
      }
      if (r.data.truncated) {
        got = { kind: 'said', text: 'git.blame.long' };
        buffer.apply({ effects: blameLines([], minute.now) });
        return;
      }
      // The file changed between its save and git's read: once more; then it is said.
      if (lay(commitsOf(r.data))) {
        got = { kind: 'ok' };
        return;
      }
      if (attempt === 1) {
        got = { kind: 'said', text: 'git.blame.unlaid' };
        buffer.apply({ effects: blameLines([], minute.now) });
        return;
      }
    }
  }

  /**
   * What makes the blame another: HEAD, this file's entries in the state; and while the saved file
   * differs from HEAD, every read of the state, since a write may keep its counts.
   */
  let key = $derived.by(() => {
    if (!found || !repo) return null;
    const path = found.path;
    const entries = repo.detail?.files.filter((e) => e.path === path) ?? [];
    const head = repo.detail?.brief.head.oid ?? '';
    const changes = entries.map((e) => `${e.group}${e.letter}${e.added}:${e.removed}`).join();
    const written = entries.length > 0 ? repo.version : '';
    return `${repo.id}|${path}|${head}|${changes}|${written}`;
  });
  let readKey: string | null = null;
  $effect(() => {
    const k = key;
    const shown = visible;
    untrack(() => {
      if (!shown || k === null || k === readKey || !found) return;
      readKey = k;
      void read(found.repo.id, found.path);
    });
  });
  $effect(() => () => void turn++);

  function again(): void {
    readKey = null;
    if (found) void read(found.repo.id, found.path);
    else void file.find();
  }

  // ---- What keeps the lines from being told ----

  let creating = $state(false);
  /** Only a file of the project's own folder is in the repository `git init` makes. */
  let canCreate = $derived(tab.projectId !== null && doc.root?.kind === 'project');

  async function create(): Promise<void> {
    const project = tab.projectId;
    if (creating || !project) return;
    creating = true;
    const made = await git.createRepository(project);
    creating = false;
    if (made) void file.find();
  }

  let said = $derived.by(
    (): { text: string; tone: 'muted' | 'error'; act: 'create' | 'retry' | null } | null => {
      const at = file.located;
      if (at?.kind === 'state') {
        const state = at.folder.state;
        const none = state === 'none' || state === 'ok';
        if (state === 'missing' || state === 'refused') return null;
        return {
          text: t(FOLDER_TEXT[state]),
          tone: 'muted',
          act: none ? (canCreate ? 'create' : null) : 'retry',
        };
      }
      if (at?.kind === 'failed') return { text: t('file.git.failed'), tone: 'error', act: 'retry' };
      if (!found) return null;
      if (got.kind === 'said') return { text: t(got.text), tone: 'muted', act: null };
      if (got.kind === 'failed')
        return { text: t('git.blame.failed', { reason: got.error.message }), tone: 'error', act: 'retry' };
      return null;
    },
  );

  // ---- The card ----

  /** `focus`: asked for by the keys, the focus goes into it. */
  let card = $state.raw<{ commit: BlameCommit; anchor: HTMLElement; focus: boolean } | null>(null);
  let cardOpen = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  function soon(commit: BlameCommit, anchor: HTMLElement): void {
    stop();
    timer = setTimeout(() => {
      card = { commit, anchor, focus: false };
      cardOpen = true;
    }, HOVER_MS);
  }

  function leave(): void {
    stop();
    // Room to reach the card; one the keys asked for stays until it is left by them.
    if (card?.focus) return;
    timer = setTimeout(() => (cardOpen = false), HOVER_MS);
  }

  $effect(() => () => stop());
</script>

{#if said}
  {@const shown = said}
  <Strip icon={shown.tone === 'error' ? CircleX : Info} tone={shown.tone} data-file-blame-strip>
    {shown.text}
    {#snippet actions()}
      {#if shown.act === 'create'}
        <Button size="strip" variant="quiet" busy={creating} onclick={() => void create()}>
          {t('file.git.create')}
        </Button>
      {:else if shown.act === 'retry'}
        <Button size="strip" variant="quiet" onclick={again}>{t('file.do.retry')}</Button>
      {/if}
    {/snippet}
  </Strip>
{/if}
{#if card && found}
  <!-- The pointer's card moves from line to line; one the keys ask for opens anew, to take the focus. -->
  {#key card.focus ? card : 'pointer'}
    <BlameCard
      repoId={found.repo.id}
      commit={card.commit}
      anchor={card.anchor}
      focus={card.focus}
      bind:open={cardOpen}
      onpointerenter={stop}
      onpointerleave={leave}
    />
  {/key}
{/if}
