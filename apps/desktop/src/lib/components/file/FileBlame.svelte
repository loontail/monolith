<script lang="ts">
  // A file's Blame: the editor as in Edit, with who wrote each line of the saved file last in a
  // gutter left of the numbers (workspace/editor/blame.ts), each run of one commit headed by its
  // author's ring (`AuthorMark`), first word and age. The text is there at once; so is the
  // column, empty until git tells its lines, which fill in as it does, the newest changes first. A
  // blame read before for the file as it is (the tab reads it ahead, $lib/git/blames) shows at once.
  // The pointer over a line's mark brings its commit's card after 300 ms; a click opens the commit
  // in the Git tab. The text's menu brings
  // the card of the caret's line with the focus in it, Open commit there. What keeps the lines
  // from being told (no repository, a file git does not track, one too long, lines git counts
  // otherwise, a failure) is a strip over the text, which stays editable.
  import { mount, unmount, untrack } from 'svelte';
  import { Button, Strip } from '@monolith/design-system';
  import { CircleX, Info } from '@monolith/design-system/icons';
  import { git } from '$lib/git';
  import type { BlameCommit, GitError } from '$lib/git/api';
  import { commitsOf, gitLinesOf, keptLines } from '$lib/git/blame';
  import { type BlameRead, blameState, blames } from '$lib/git/blames.svelte';
  import { LocatedFile } from '$lib/git/located.svelte';
  import { minute } from '$lib/git/minute.svelte';
  import { openCommit } from '$lib/git/open';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import {
    type BlamedLine,
    blameGutter,
    blameLines,
    blameNow,
    blameSlot,
    FACE_PX,
  } from '$lib/workspace/editor/blame';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { kindOf } from '$lib/workspace/eol';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import BlameCard from '../git/BlameCard.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';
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
    // The ring of the commit's card and the Git tab: the user's profile, the host's picture of the
    // author where it has one, else the picture their address makes. The editor draws it while it
    // shows the line, maybe while another view updates: nothing of that view is read for it.
    face: (commit: BlameCommit, at: HTMLElement) =>
      untrack(() => {
        const ring = mount(AuthorMark, {
          target: at,
          props: {
            name: commit.author.name,
            email: commit.author.email,
            size: FACE_PX,
            bare: true,
            repo: found?.repo.id,
            commit: commit.id,
          },
        });
        return () => void unmount(ring);
      }),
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
  // No repository git reads the file in: no lines are coming, and none that were stay.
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

  /**
   * git's lines laid on the editor's text: the saved one, and where each of its lines is now. A line
   * of git's with a lone `\r` is several of the editor's, each told the same commit. `count`: git's
   * whole answer has that many lines, which the saved text must have too; null: what git told so far.
   */
  function lay(commitOf: (line: number) => BlameCommit | null, count: number | null): boolean {
    const saved = buffer.saved;
    const ends = Array.from(buffer.savedBreaks, (code) => kindOf(code) !== 'cr');
    const of = gitLinesOf(saved.lines, saved.line(saved.lines).text, ends);
    if (count !== null && of.reduce((most, g) => Math.max(most, g + 1), 0) !== count) return false;
    const before = Array.from({ length: saved.lines }, (_, i) => saved.line(i + 1).text);
    const now = buffer.state.doc;
    const after = now.eq(saved) ? before : Array.from({ length: now.lines }, (_, i) => now.line(i + 1).text);
    const at = after === before ? before.map((_, i) => i + 1) : keptLines(before, after);
    const lines: BlamedLine[] = [];
    of.forEach((g, i) => {
      const [commit, line] = [g < 0 ? null : commitOf(g), at[i]];
      if (commit && line) lines.push({ line, commit, text: before[i] ?? '' });
    });
    buffer.apply({ effects: blameLines(lines, minute.now) });
    return true;
  }

  const clear = () => buffer.apply({ effects: blameLines([], minute.now) });

  /** The file's state in its checkout: another state is another read. */
  let stateKey = $derived(found && repo ? blameState(repo, found.path) : null);
  /** The read on the text; one that was read before (or ahead) is there at once. */
  let read = $state.raw<BlameRead | null>(null);
  /** The read that was asked for again, its file having changed under git's read. */
  let again: BlameRead | null = null;
  /** The whole answer of a read is on the text: a newer read shows once it is whole too. */
  let whole = false;
  $effect(() => {
    const [at, s, shown] = [found, stateKey, visible];
    if (!at || s === null || !shown) return;
    untrack(() => (read = blames.read(at.repo.id, at.path, s)));
  });
  $effect(() => {
    const r = read;
    if (!r) return;
    void r.told;
    untrack(() => show(r));
  });

  function show(r: BlameRead): void {
    const { answer, error } = r;
    if (error) {
      // Nobody looked for a moment (the checkout's last view went): what is on the text stays, and
      // a Blame that shows reads again; a hidden one does when it shows.
      if (error.code === 'cancelled') {
        if (visible && found && stateKey !== null) read = blames.read(found.repo.id, found.path, stateKey);
        return;
      }
      got =
        error.code === 'notTracked'
          ? { kind: 'said', text: 'git.blame.notTracked' }
          : { kind: 'failed', error };
      whole = false;
      clear();
      return;
    }
    if (answer) {
      if (answer.truncated) {
        got = { kind: 'said', text: 'git.blame.long' };
        whole = false;
        clear();
        return;
      }
      const commits = commitsOf(answer);
      if (lay((g) => commits[g] ?? null, commits.length)) {
        got = { kind: 'ok' };
        whole = true;
        return;
      }
      // The file changed between its save and git's read: once more; then it is said.
      if (again !== r && found && stateKey !== null) {
        again = read = blames.again(found.repo.id, found.path, stateKey);
        return;
      }
      got = { kind: 'said', text: 'git.blame.unlaid' };
      whole = false;
      clear();
      return;
    }
    // What git told so far, the newest changes first, where no whole answer is on the text.
    if (whole || r.commits.length === 0) return;
    got = { kind: 'reading' };
    lay((g) => {
      const at = r.lines[g];
      const commit = at === undefined ? undefined : r.commits[at];
      return commit && !commit.uncommitted ? commit : null;
    }, null);
  }

  function retry(): void {
    if (found && stateKey !== null) read = blames.again(found.repo.id, found.path, stateKey);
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
        <Button size="strip" variant="quiet" onclick={retry}>{t('file.do.retry')}</Button>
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
