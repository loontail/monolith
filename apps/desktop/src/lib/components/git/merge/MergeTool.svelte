<script lang="ts" module>
  import type { ConflictView } from '$lib/git/api';
  import type { FileVersion } from '$lib/ipc/bindings';

  const versionOf = (v: FileVersion | null | undefined): string =>
    v ? `${v.size}:${v.mtimeMs}:${v.sha256 ?? v.tag}` : '';

  /** The same file as it was read: what the tool holds of it stays. */
  const same = (a: ConflictView, b: ConflictView): boolean =>
    a.kind === b.kind &&
    a.tooLarge === b.tooLarge &&
    versionOf(a.version) === versionOf(b.version) &&
    a.current.exists === b.current.exists &&
    a.incoming.exists === b.incoming.exists &&
    a.current.label === b.current.label &&
    a.incoming.label === b.incoming.label &&
    JSON.stringify(a.merge) === JSON.stringify(b.merge);
</script>

<script lang="ts">
  // The merge tool of a file in conflict. Over its upper half A (current) and B (incoming), each the
  // side's whole text with its conflicts' hunks; under them the output, the merged file to edit: what
  // merged as it is, and in each conflict's place the lines ticked in A and B, or what was typed
  // there. The bar goes from conflict to conflict, takes all of A or B, resets the file to its
  // conflict, saves (writes the output and stages it: the file is resolved) and closes. A file with
  // no text of two sides gets a card with its two ways out instead. What was picked and typed and not
  // saved waits in a draft over the same version of the file (lib/git/conflict/kept.ts).
  import { mount, onMount, unmount, untrack } from 'svelte';
  import {
    Bar,
    Button,
    ConfirmDialog,
    CutText,
    EmptyState,
    ErrorState,
    IconButton,
    LoadingState,
    Menu,
    ResizeHandle,
  } from '@monolith/design-system';
  import { ChevronDown, ChevronUp, RotateCcw, X } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git } from '$lib/git';
  import { gitApi, type GitError } from '$lib/git/api';
  import { split } from '$lib/git/changes';
  import { conflictKeeper, type ConflictPlace } from '$lib/git/conflict/kept';
  import { errorOf } from '$lib/git/errors';
  import { modelOf, readKept, type KeptTool, type Side } from '$lib/git/merge/model';
  import { MergeTool } from '$lib/git/merge/tool.svelte';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { PANES } from '$lib/stores/layout.svelte';
  import MergeCard from './MergeCard.svelte';
  import MergeHead from './MergeHead.svelte';

  interface Props {
    repoId: string;
    /** The file's path in the repository. */
    path: string;
    /** The project of the file's tab; else the one that lists the checkout. */
    project?: string | null;
    /** The Git tab's: the file's name and folder, and Close. */
    header?: boolean;
    visible?: boolean;
    /** Esc, or the close mark. */
    onclose?: () => void;
    /** The file was resolved and staged. */
    onresolved?: () => void;
    /** Its file was read: the tool, or why there is none. */
    onshown?: () => void;
  }

  let {
    repoId,
    path,
    project = null,
    header = false,
    visible = true,
    onclose,
    onresolved,
    onshown,
  }: Props = $props();
  const t = i18n.t;
  /** What a block holds, by the sides picked in their order. */
  const HOLDS: Readonly<Record<string, MessageKey>> = {
    a: 'git.merge.holds.a',
    b: 'git.merge.holds.b',
    ab: 'git.merge.holds.ab',
    ba: 'git.merge.holds.ba',
  };

  let repo = $derived(git.repo(repoId) ?? null);
  $effect(() => {
    if (visible && repo) return repo.look('panel');
  });

  let read = $state.raw<ConflictView | null>(null);
  let error = $state.raw<GitError | null>(null);
  /** It is read and has nothing to show meanwhile. */
  let reading = $state(false);
  let busy = $state(false);
  /** Saved: what the tool held was written, nothing of it is kept. */
  let resolved = false;
  /** What was kept over this read of the file. */
  let kept: KeptTool | null = null;
  let turn = 0;
  /** The checkout's read the conflict was read after. */
  let seen = -1;

  let place = $derived(split(path));
  /** Whose draft it is: the checkout's folder and the file's path in it. */
  let owner = $derived<ConflictPlace | null>(
    repo ? { project: project ?? git.projectOf(repoId), folder: repo.view.path, path } : null,
  );

  // ---- The editors ----

  /** The heads over the hunks: components of their own, following the picks. */
  function head(target: HTMLElement, side: Side, index: number): () => void {
    const component = mount(MergeHead, { target, props: { tool, side, index } });
    return () => void unmount(component);
  }

  const tool = new MergeTool(
    {
      label: (which) =>
        t(which === 'a' ? 'git.merge.paneA' : which === 'b' ? 'git.merge.paneB' : 'git.merge.paneOut', {
          file: visibleText(place.name),
        }),
      lineLabel: (n) => t('git.merge.line', { n }),
      head: (index, block) => ({
        name: t('git.merge.conflict', { n: index + 1 }),
        holds: t(
          block.typed
            ? 'git.merge.holds.typed'
            : (HOLDS[block.picks.order.join('')] ?? 'git.merge.holds.nothing'),
        ),
      }),
      hole: () => t('git.merge.hole'),
      empty: () => t('git.merge.empty'),
    },
    head,
    keep,
  );

  let hostA = $state<HTMLElement>();
  let hostB = $state<HTMLElement>();
  let hostOut = $state<HTMLElement>();

  /**
   * What the tool holds, to the keeper at once (a draft: written a moment later, and by a quit); the
   * tool as it opened over the file keeps nothing.
   */
  function keep(text: string): void {
    const shown = read;
    if (resolved || !shown?.version || !owner) return;
    conflictKeeper().keep(owner, { text, version: shown.version, encoding: shown.encoding }, tool.untouched);
  }

  /** Saved, reset, or another text on disk: nothing of what was picked and typed is kept. */
  function forget(): void {
    kept = null;
    if (owner) conflictKeeper().drop(owner);
  }

  /** The three editors over the last read, with what was kept over the same version. */
  $effect(() => {
    const shown = read;
    const hosts = hostA && hostB && hostOut ? { a: hostA, b: hostB, out: hostOut } : null;
    untrack(() => {
      if (!shown?.merge || !hosts) {
        tool.close();
        return;
      }
      const model = modelOf(shown.merge);
      tool.open(model, hosts, place.name, kept);
      // At the first conflict that waits, or the first of all.
      const first = tool.holes[0] ?? 0;
      requestAnimationFrame(() => tool.go(first));
    });
  });

  onMount(() => () => tool.close());

  // ---- Reading ----

  /** Reads the conflict; `following`: the checkout changed while it showed. */
  async function load(following = false): Promise<void> {
    const mine = ++turn;
    reading = read === null;
    try {
      const r = await gitApi.gitConflict(repoId, path);
      if (mine !== turn) return;
      if (r.status === 'ok') {
        if (!read || !same(read, r.data)) {
          // Another text on disk: what was picked over the last one is not this file's any more.
          if (read) forget();
          const at = untrack(() => owner);
          const version = r.data.version;
          const found =
            !read && at && version && r.data.merge ? await conflictKeeper().find(at, version) : null;
          if (mine !== turn) return;
          const model = r.data.merge ? modelOf(r.data.merge) : null;
          kept = found && model ? readKept(found, model) : null;
          read = r.data;
        }
        error = null;
      } else if (following && r.error.code === 'gone') {
        // Resolved elsewhere (a row's Take, a terminal): the next one, or back.
        resolved = true;
        forget();
        onresolved?.();
      } else if (r.error.code !== 'cancelled') error = r.error;
    } catch (e) {
      if (mine === turn) error = errorOf(e);
    } finally {
      if (mine === turn) reading = false;
    }
  }

  $effect(() => {
    void [repoId, path];
    untrack(() => {
      read = null;
      error = null;
      resolved = false;
      kept = null;
      seen = repo?.version ?? -1;
      void load();
    });
    return () => void turn++;
  });

  $effect(() => {
    if (read || error) onshown?.();
  });

  // The checkout was read again (a watch, a row's Take, an outside edit): the conflict may be another
  // now. What is hidden is read when it shows.
  $effect(() => {
    const version = repo?.version ?? -1;
    const shown = visible;
    untrack(() => {
      if (!shown || version === seen || busy || resolved) return;
      seen = version;
      void load(true);
    });
  });

  // ---- The bar ----

  let count = $derived(tool.model?.conflicts.length ?? 0);
  let names = $derived({
    a: visibleText(read?.current.label ?? ''),
    b: visibleText(read?.incoming.label ?? ''),
  });
  let saveWhy = $derived.by((): string | undefined => {
    const holes = tool.holes;
    if (holes.length === 1) return t('git.merge.why.one', { n: (holes[0] ?? 0) + 1 });
    if (holes.length > 1) return t('git.merge.why.many', { n: holes.length });
    if (tool.markers) return t('git.merge.why.markers');
    return undefined;
  });
  let takeOpen = $state(false);
  let asking = $state(false);

  async function save(): Promise<void> {
    const text = tool.text();
    if (!repo || !read?.version || text === null || saveWhy || busy) return;
    busy = true;
    try {
      const result = await repo.act({
        op: 'resolve',
        path,
        how: { kind: 'text', text, version: read.version },
      });
      if (result?.kind === 'done') {
        resolved = true;
        forget();
        onresolved?.();
      } else if (result?.kind === 'failed' && result.failure.code === 'stale') {
        // The file changed on disk: what is there now is shown.
        forget();
        read = null;
        await load();
      }
    } finally {
      busy = false;
    }
  }

  /** Reset: the tool's picks and typing go, and the file gets its conflict markers again. */
  async function reset(): Promise<void> {
    asking = false;
    if (!repo || busy) return;
    busy = true;
    try {
      forget();
      const result = await repo.act({ op: 'resolveReset', path });
      if (result?.kind === 'done') {
        read = null;
        await load();
      }
    } finally {
      busy = false;
    }
  }

  async function resolveBy(how: 'current' | 'incoming' | 'keep' | 'delete'): Promise<void> {
    if (!repo || busy) return;
    busy = true;
    try {
      const result = await repo.act({ op: 'resolve', path, how: { kind: how } });
      if (result?.kind === 'done') {
        resolved = true;
        forget();
        onresolved?.();
      }
    } finally {
      busy = false;
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape' && !ctrl && !event.altKey && onclose && !asking) {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    } else if (event.key === 'F7' && count > 0) {
      event.preventDefault();
      tool.step(event.shiftKey ? -1 : 1);
    } else if (ctrl && !event.shiftKey && event.code === 'KeyS' && tool.model) {
      event.preventDefault();
      event.stopPropagation();
      void save();
    }
  }

  /** What the output holds now: how many wait for a pick. */
  let status = $derived(
    tool.holes.length === 0
      ? t('git.merge.allSet')
      : tool.holes.length === 1
        ? t('git.merge.left.one')
        : t('git.merge.left.many', { n: tool.holes.length }),
  );

  // ---- The parts' sizes ----

  let across = $state(0);
  let down = $state(0);
  /**
   * Px of the tool under which its bar says only "2 of 5" and leaves the folder out: the file's name
   * keeps its room beside the bar's buttons.
   */
  const NARROW = 600;
  let narrow = $derived(across > 0 && across < NARROW);
  let share = $derived(layout.paneWidth('mergeSplit') ?? PANES.mergeSplit.default);
  let lower = $derived(layout.paneWidth('mergeOutput') ?? PANES.mergeOutput.default);
  const px = (mille: number, of: number) => Math.round((of * mille) / 1000);
  const mille = (at: number, of: number, d: number) => (of > 0 ? Math.round((at / of) * 1000) : d);
</script>

{#snippet paneHead(letter: string, name: string, role: string, rebuilt: boolean)}
  <div class="flex h-8 min-w-0 shrink-0 items-center gap-2 border-b border-line px-glyph text-label">
    <span class="font-semibold">{letter}</span>
    <CutText text={name} tip class="font-semibold" data-merge-name />
    <span class="shrink-0 text-muted">{role}</span>
    {#if rebuilt}<CutText text={t('git.merge.rebuilt')} class="text-faint" />{/if}
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (F7, Ctrl+S and Esc of the tool) -->
<div
  class="flex min-h-0 min-w-0 flex-1 flex-col"
  data-git-conflict={path}
  data-git-merge={read?.merge ? 'text' : read ? 'card' : undefined}
  {onkeydown}
>
  <Bar inset="file" line>
    {#if header}
      <!-- The name stays whole while the folder gives way; it is cut only where it alone is too long.
           The folder has the room the name leaves, and cut it stands right after the name. -->
      <span class="flex min-w-0 flex-1 items-center gap-2.5">
        <CutText
          text={visibleText(place.name)}
          tip
          class="max-w-full shrink-0 font-semibold"
          data-merge-file
        />
        {#if !narrow}
          <CutText
            text={visibleText(place.folder)}
            at="start"
            align="start"
            tip
            class="flex-[1_1_0%] text-muted"
          />
        {/if}
      </span>
    {:else}
      <span class="flex-1"></span>
    {/if}
    {#if read?.merge}
      <!-- Where it is and the steps to the other conflicts: one group, its arrows a pair. -->
      <div class="flex shrink-0 items-center gap-0.5">
        <span class="mr-1 text-label text-muted tabular-nums" data-merge-position>
          {count === 0
            ? t('git.merge.none')
            : t(narrow ? 'git.merge.positionShort' : 'git.merge.position', { n: tool.current + 1, count })}
        </span>
        <IconButton
          label={t('git.merge.previous')}
          keys={['Shift', 'F7']}
          icon={ChevronUp}
          disabled={count === 0}
          onclick={() => tool.step(-1)}
        />
        <IconButton
          label={t('git.merge.next')}
          keys={['F7']}
          icon={ChevronDown}
          disabled={count === 0}
          onclick={() => tool.step(1)}
          data-merge-next
        />
      </div>
      <Menu.Root kind="action" bind:open={takeOpen}>
        <Menu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="sm" chevron disabled={count === 0} data-merge-take-all>
              {t('git.merge.takeAll')}
            </Button>
          {/snippet}
        </Menu.Trigger>
        <Menu.Content align="end" label={t('git.merge.takeAll')}>
          <Menu.Item detail={names.a} onselect={() => tool.takeAll('a')}>{t('git.merge.takeAllA')}</Menu.Item>
          <Menu.Item detail={names.b} onselect={() => tool.takeAll('b')}>{t('git.merge.takeAllB')}</Menu.Item>
        </Menu.Content>
      </Menu.Root>
      <IconButton
        label={t('git.merge.reset')}
        icon={RotateCcw}
        disabled={busy}
        onclick={() => (tool.touched ? (asking = true) : void reset())}
        data-merge-reset
      />
      <Button variant="primary" size="sm" {busy} why={saveWhy} onclick={() => void save()} data-merge-save>
        {t('git.merge.save')}
      </Button>
    {/if}
    {#if header}
      <!-- Close stands last, as in the header of every file in place of the graph: in the island's
           corner, 6 px from the edge as from the top, 32 high and the island's 14 less 6 round. -->
      <IconButton
        label={t('git.diff.back')}
        keys={['Esc']}
        icon={X}
        iconSize={16}
        size="lg"
        corner="nested"
        class="-mr-3"
        onclick={() => onclose?.()}
      />
    {/if}
  </Bar>
  {#if error && error.code === 'gone'}
    <EmptyState scale="page" text={t('git.merge.gone')} />
  {:else if error}
    <ErrorState
      scale="page"
      text={t('git.merge.failed', { reason: error.message })}
      actions={[{ label: t('git.tryAgain'), onclick: () => void load() }]}
    />
  {:else if !read}
    {#if reading}<LoadingState scale="page" />{/if}
  {:else if !read.merge}
    <MergeCard {read} name={place.name} {busy} onresolve={(how) => void resolveBy(how)} />
  {/if}
  <div
    class={['relative grid min-h-0 flex-1', !read?.merge && 'hidden']}
    style:grid-template-rows="minmax(0, 1fr) {lower / 10}%"
    style:--merge-gutters="0px"
    bind:clientHeight={down}
    data-merge-parts
  >
    <div
      class="relative grid min-h-0"
      style:grid-template-columns="{share / 10}% minmax(0, 1fr)"
      bind:clientWidth={across}
    >
      <section class="flex min-h-0 min-w-0 flex-col" aria-label={t('git.merge.a')} data-merge-pane="a">
        {@render paneHead(t('git.merge.a'), names.a, t('git.merge.current'), read?.merge?.rebuilt ?? false)}
        <div bind:this={hostA} class="min-h-0 flex-1 overflow-hidden" data-code-editor></div>
      </section>
      <section
        class="flex min-h-0 min-w-0 flex-col border-l border-line"
        aria-label={t('git.merge.b')}
        data-merge-pane="b"
      >
        {@render paneHead(t('git.merge.b'), names.b, t('git.merge.incoming'), read?.merge?.rebuilt ?? false)}
        <div bind:this={hostB} class="min-h-0 flex-1 overflow-hidden" data-code-editor></div>
      </section>
      {#if across > 0}
        <ResizeHandle
          axis="x"
          class="absolute inset-y-0 -translate-x-1/2"
          style="left: {share / 10}%"
          label={t('git.merge.widthA')}
          value={px(share, across)}
          min={px(PANES.mergeSplit.min, across)}
          max={px(PANES.mergeSplit.max, across)}
          default={px(PANES.mergeSplit.default, across)}
          onchange={(at) => layout.setPaneWidth('mergeSplit', mille(at, across, share), false)}
          onend={(at) => layout.setPaneWidth('mergeSplit', mille(at, across, share))}
          onreset={() => layout.setPaneWidth('mergeSplit', null)}
        />
      {/if}
    </div>
    <section
      class="flex min-h-0 min-w-0 flex-col border-t border-line"
      aria-label={t('git.merge.output')}
      data-merge-pane="out"
    >
      <div class="flex h-8 min-w-0 shrink-0 items-center gap-2 border-b border-line px-glyph text-label">
        <span class="font-semibold">{t('git.merge.output')}</span>
        <CutText
          text={status}
          class={tool.holes.length > 0 ? 'text-attention' : 'text-muted'}
          data-merge-status
        />
      </div>
      <div bind:this={hostOut} class="min-h-0 flex-1 overflow-hidden" data-code-editor></div>
    </section>
    {#if down > 0}
      <ResizeHandle
        axis="y"
        reverse
        class="absolute inset-x-0 -translate-y-1/2"
        style="top: {100 - lower / 10}%"
        label={t('git.merge.heightOut')}
        value={px(lower, down)}
        min={px(PANES.mergeOutput.min, down)}
        max={px(PANES.mergeOutput.max, down)}
        default={px(PANES.mergeOutput.default, down)}
        onchange={(at) => layout.setPaneWidth('mergeOutput', mille(at, down, lower), false)}
        onend={(at) => layout.setPaneWidth('mergeOutput', mille(at, down, lower))}
        onreset={() => layout.setPaneWidth('mergeOutput', null)}
      />
    {/if}
  </div>
</div>

<ConfirmDialog
  open={asking}
  title={t('git.merge.resetTitle', { file: visibleText(place.name) })}
  text={t('git.merge.resetText')}
  confirm={{ label: t('git.merge.reset'), danger: true }}
  onconfirm={() => void reset()}
  oncancel={() => (asking = false)}
/>
