<script lang="ts" module>
  import type { FileVersion } from '$lib/ipc/bindings';

  const versionOf = (v: FileVersion | null | undefined): string =>
    v ? `${v.size}:${v.mtimeMs}:${v.sha256 ?? v.tag}` : '';
</script>

<script lang="ts">
  // A file in conflict: its text with every block of markers as a card
  // of its two sides, or, for a file without markers, one sentence and the two ways out. Mark resolved
  // writes the text (checked against the version that was read) and stages it. In the Git tab it has
  // its own header; the file tab brings its own. What is typed and not marked resolved is kept as a
  // draft (lib/git/conflict/kept.ts) and comes back while the file is the same.
  import { indentUnit, syntaxHighlighting } from '@codemirror/language';
  import { history, historyKeymap, defaultKeymap, redo } from '@codemirror/commands';
  import { EditorState, Prec, StateEffect } from '@codemirror/state';
  import { drawSelection, EditorView, highlightSpecialChars, keymap } from '@codemirror/view';
  import { mount, onMount, unmount, untrack } from 'svelte';
  import { Bar, Button, EmptyState, ErrorState, IconButton, LoadingState } from '$lib/components/ui';
  import { ChevronDown, ChevronUp, X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { gitApi, type ConflictView, type GitError } from '$lib/git/api';
  import { split } from '$lib/git/changes';
  import {
    blockAtCaret,
    blocksField,
    conflictCards,
    goToBlock,
    takeAll,
    takeBlock,
    type CardHost,
  } from '$lib/git/conflict/editor';
  import { conflictKeeper, type ConflictPlace } from '$lib/git/conflict/kept';
  import { eolOf, splitLines } from '$lib/git/conflict/markers';
  import { errorOf } from '$lib/git/errors';
  import { i18n } from '$lib/i18n/index.svelte';
  import { gap, numbers } from '$lib/workspace/editor/gutters';
  import { languageFor, loadLanguage } from '$lib/workspace/editor/languages';
  import { pageNonce } from '$lib/workspace/editor/setup';
  import { appHighlight, darkExtension, editorTheme, textTheme } from '$lib/workspace/editor/theme';
  import ConflictCard from './ConflictCard.svelte';
  import LineStrip from './LineStrip.svelte';

  interface Props {
    repoId: string;
    /** The file's path in the repository. */
    path: string;
    /** The project of the file's tab; else the one that lists the checkout. */
    project?: string | null;
    /** The Git tab's header: back, the name, the folder and the way between conflicts. */
    header?: boolean;
    visible?: boolean;
    /** Esc, or the header's close mark. */
    onclose?: () => void;
    /** The file was resolved and staged. */
    onresolved?: () => void;
  }

  let { repoId, path, project = null, header = false, visible = true, onclose, onresolved }: Props = $props();
  const t = i18n.t;
  const LATE_MS = 150;

  let repo = $derived(git.repo(repoId) ?? null);
  $effect(() => {
    if (visible && repo) return repo.look('panel');
  });

  let read = $state.raw<ConflictView | null>(null);
  let error = $state.raw<GitError | null>(null);
  let late = $state(false);
  let busy = $state(false);
  /** Marked resolved: what the view holds was written, nothing of it is kept. */
  let resolved = false;
  /** What was typed into this read of the file and not resolved, while it is not the file's text. */
  let typed: string | null = null;
  let turn = 0;
  /** The checkout's read the conflict was read after. */
  let seen = -1;

  /** Whose text is kept: the checkout's folder and the file's path in it. */
  let owner = $derived<ConflictPlace | null>(
    repo ? { project: project ?? git.projectOf(repoId), folder: repo.view.path, path } : null,
  );

  /** The same file as it was read: what the editor holds of it stays. */
  const same = (a: ConflictView, b: ConflictView) =>
    a.kind === b.kind &&
    a.text === b.text &&
    a.markers === b.markers &&
    versionOf(a.version) === versionOf(b.version) &&
    a.current.exists === b.current.exists &&
    a.incoming.exists === b.incoming.exists &&
    a.current.label === b.current.label &&
    a.incoming.label === b.incoming.label;

  /** Reads the conflict; `following`: the checkout changed while it showed. */
  async function load(following = false): Promise<void> {
    const mine = ++turn;
    const timer = setTimeout(() => {
      if (mine === turn && read === null) late = true;
    }, LATE_MS);
    try {
      const r = await gitApi.gitConflict(repoId, path);
      if (mine !== turn) return;
      if (r.status === 'ok') {
        if (!read || !same(read, r.data)) {
          // Another text on disk: what was typed into the last one is not this file's any more.
          if (read) forget();
          // The first read: what was typed over this version before (this run, or a draft).
          const at = untrack(() => owner);
          const version = r.data.version;
          const kept =
            !read && at && version && r.data.text !== null ? await conflictKeeper().find(at, version) : null;
          if (mine !== turn) return;
          typed = kept;
          read = r.data;
        }
        error = null;
      } else if (following && r.error.code === 'gone') {
        // Resolved elsewhere (the row's menu, a terminal): the next one, or back.
        resolved = true;
        forget();
        onresolved?.();
      } else if (r.error.code !== 'cancelled') error = r.error;
    } catch (e) {
      if (mine === turn) error = errorOf(e);
    } finally {
      clearTimeout(timer);
      if (mine === turn) late = false;
    }
  }

  $effect(() => {
    void [repoId, path];
    untrack(() => {
      read = null;
      error = null;
      resolved = false;
      typed = null;
      seen = repo?.version ?? -1;
      void load();
    });
    return () => void turn++;
  });

  // The checkout was read again (a watch, the row's Take or Start over, an outside edit): the conflict may
  // be another now. What is hidden is read when it shows.
  $effect(() => {
    const version = repo?.version ?? -1;
    const shown = visible;
    untrack(() => {
      if (!shown || version === seen || busy || resolved) return;
      seen = version;
      void load(true);
    });
  });

  let place = $derived(split(path));
  let names = $derived({ current: read?.current.label ?? '', incoming: read?.incoming.label ?? '' });

  // ---- The editor ----

  let host = $state<HTMLElement>();
  let view = $state.raw<EditorView | null>(null);
  /** Blocks left in the text: Mark resolved waits for none. */
  let left = $state(0);

  const cards: CardHost = {
    mount(target, card) {
      const component = mount(ConflictCard, {
        target,
        props: { ...card, current: names.current, incoming: names.incoming },
      });
      return () => void unmount(component);
    },
  };

  function make(text: string): EditorView | null {
    if (!host) return null;
    const { breaks } = splitLines(text);
    const nonce = pageNonce();
    const state = EditorState.create({
      doc: text,
      extensions: [
        nonce ? EditorView.cspNonce.of(nonce) : [],
        EditorView.contentAttributes.of({
          'aria-label': t('git.conflict.label', { file: visibleText(path) }),
        }),
        EditorState.lineSeparator.of(eolOf(breaks)),
        numbers(),
        // The numbers stand apart from the text as in the editor.
        gap(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        indentUnit.of('  '),
        syntaxHighlighting(appHighlight),
        conflictCards(cards),
        Prec.high(
          keymap.of([
            { key: 'F7', run: (v) => goToBlock(v, 1), shift: (v) => goToBlock(v, -1), preventDefault: true },
            {
              key: 'Alt-1',
              run: (v) => takeBlock(v, blockAtCaret(v.state), 'current'),
              preventDefault: true,
            },
            {
              key: 'Alt-2',
              run: (v) => takeBlock(v, blockAtCaret(v.state), 'incoming'),
              preventDefault: true,
            },
            { key: 'Alt-3', run: (v) => takeBlock(v, blockAtCaret(v.state), 'both'), preventDefault: true },
          ]),
        ),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          { key: 'Mod-Shift-z', run: redo, preventDefault: true },
        ]),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          left = u.state.field(blocksField).length;
          keepTyped(u.state.sliceDoc());
        }),
        darkExtension(),
        textTheme,
        editorTheme,
      ],
    });
    const editor = new EditorView({ state, parent: host });
    left = state.field(blocksField).length;
    // Colours of the language, once it is there.
    const language = languageFor(place.name);
    if (language)
      void loadLanguage(language).then((support) => {
        if (support && view === editor) editor.dispatch({ effects: StateEffect.appendConfig.of(support) });
      });
    return editor;
  }

  /**
   * What is typed goes to the keeper at once (FE's draft: written half a second later, and by a
   * quit), in the file's own line breaks; the file's own text again keeps nothing.
   */
  function keepTyped(text: string): void {
    const shown = read;
    if (resolved || !shown || shown.text === null) return;
    typed = text === shown.text ? null : text;
    if (owner && shown.version)
      conflictKeeper().keep(owner, { text, version: shown.version, encoding: shown.encoding }, shown.text);
  }

  /** Resolved, or another text on disk: nothing of what was typed is kept. */
  function forget(): void {
    typed = null;
    if (owner) conflictKeeper().drop(owner);
  }

  /** The editor goes; what was typed into it is with the keeper already. */
  function close(): void {
    view?.destroy();
    view = null;
  }

  /** The text of the last read; what the user typed over the same version, when there is any. */
  $effect(() => {
    const shown = read;
    const at = host;
    const on = editing;
    untrack(() => {
      if (!on || !shown || shown.text === null || !at) {
        if (!on) close();
        return;
      }
      view?.destroy();
      view = make(typed ?? shown.text);
    });
  });

  onMount(() => () => close());

  // The cards are as wide as what is seen of the text, after its numbers, wherever a long line scrolls it.
  $effect(() => {
    const editor = view;
    if (!editor) return;
    const measure = () => {
      const numbers = editor.dom.querySelector<HTMLElement>('.cm-gutters')?.offsetWidth ?? 0;
      editor.dom.style.setProperty('--conflict-numbers', `${numbers}px`);
      editor.dom.style.setProperty(
        '--conflict-width',
        `${Math.max(0, editor.scrollDOM.clientWidth - numbers)}px`,
      );
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(editor.scrollDOM);
    const gutters = editor.dom.querySelector('.cm-gutters');
    if (gutters) sizes.observe(gutters);
    return () => sizes.disconnect();
  });

  // ---- What the strip and the keys do ----

  async function resolveText(): Promise<void> {
    if (!repo || !view || !read?.version || left > 0 || busy) return;
    // In the file's own line breaks: the document alone joins its lines with LF.
    const text = view.state.sliceDoc();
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
    if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && onclose) {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    } else if (event.key === 'F7' && view && !view.hasFocus) {
      event.preventDefault();
      goToBlock(view, event.shiftKey ? -1 : 1);
    }
  }

  /**
   * The sentence of a file that has no text of two sides to edit, and its two ways out. A side that is
   * not there (deleted, or only added on the other side) leaves the work tree with the other side's
   * version, without markers: it is kept or deleted. Two sides that are no text are taken whole.
   */
  let plain = $derived.by(() => {
    if (!read) return null;
    const file = visibleText(place.name);
    if (!read.current.exists || !read.incoming.exists) {
      const text = t(read.kind === 'bothDeleted' ? 'git.conflict.deletedBoth' : 'git.conflict.deletedFile', {
        file,
      });
      return { text, ways: ['keep', 'delete'] as const };
    }
    if (read.text !== null) return null;
    if (read.kind === 'bothAdded')
      return { text: t('git.conflict.addedFile', { file }), ways: ['current', 'incoming'] as const };
    return { text: t('git.conflict.notText', { file }), ways: ['current', 'incoming'] as const };
  });
  /** The text of both sides with its blocks, in the editor. */
  let editing = $derived(read !== null && read.text !== null && plain === null);
  const WAY = {
    keep: 'git.conflict.keep',
    delete: 'git.conflict.delete',
    current: 'git.conflict.takeCurrent',
    incoming: 'git.conflict.takeIncoming',
  } as const;
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (Esc and F7 of the view) -->
<div class="flex min-h-0 min-w-0 flex-1 flex-col" data-git-conflict={path} {onkeydown}>
  {#if header}
    <Bar inset="file" top={false}>
      <span class="min-w-0 truncate font-semibold">{visibleText(place.name)}</span>
      <span class="min-w-0 shrink-[999] truncate text-muted">{visibleText(place.folder)}</span>
      <span class="flex-1"></span>
      {#if editing}
        <IconButton
          label={t('git.conflict.previous')}
          keys={['Shift', 'F7']}
          icon={ChevronUp}
          disabled={left === 0}
          onclick={() => view && goToBlock(view, -1)}
        />
        <IconButton
          label={t('git.conflict.next')}
          keys={['F7']}
          icon={ChevronDown}
          disabled={left === 0}
          onclick={() => view && goToBlock(view, 1)}
        />
      {/if}
      <!-- Close stands last, as in the header of every file in place of the graph. -->
      <IconButton
        label={t('git.diff.back')}
        keys={['Esc']}
        icon={X}
        iconSize={16}
        onclick={() => onclose?.()}
      />
    </Bar>
  {/if}
  {#if editing}
    <LineStrip>
      <Button
        variant="ghost"
        size="sm"
        disabled={left === 0}
        onclick={() => view && takeAll(view, 'current')}
      >
        {t('git.conflict.takeAllCurrent')}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={left === 0}
        onclick={() => view && takeAll(view, 'incoming')}
      >
        {t('git.conflict.takeAllIncoming')}
      </Button>
      <Button
        variant="quiet"
        size="sm"
        {busy}
        why={left > 0 ? t('git.conflict.left') : undefined}
        onclick={() => void resolveText()}
        data-git-resolve
      >
        {t('git.conflict.markResolved')}
      </Button>
    </LineStrip>
  {/if}
  {#if error && error.code === 'gone'}
    <EmptyState scale="page" text={t('git.conflict.gone')} />
  {:else if error}
    <ErrorState
      scale="page"
      text={t('git.conflict.failed', { reason: error.message })}
      actions={[{ label: t('git.tryAgain'), onclick: () => void load() }]}
    />
  {:else if !read}
    {#if late}<LoadingState scale="page" text={t('git.conflict.reading')} />{/if}
  {:else if plain}
    <EmptyState
      scale="page"
      text={plain.text}
      actions={plain.ways.map((way) => ({ label: t(WAY[way]), busy, onclick: () => void resolveBy(way) }))}
    />
  {/if}
  <div
    bind:this={host}
    class={['min-h-0 flex-1 overflow-hidden', !editing && 'hidden']}
    data-code-editor
  ></div>
</div>
