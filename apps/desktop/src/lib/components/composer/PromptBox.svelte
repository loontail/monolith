<script lang="ts">
  // The message box of New chat and of a chat: on top the field, the draft's files over its text,
  // both from the field's inset, the text growing to ten lines, and the caller's end (Stop, Send);
  // under it, apart, the row: Attach, the caller's plates (the model with its effort and Ultracode,
  // the mode) and at its right the caller's aside (the context). With a `head` (New chat's: where
  // the chat starts and its account) it is one card: the head over a line, the text, taller, and
  // the row inside the card at its foot, the end after the aside. Send and New line are the keymap's; Up in an empty box edits the last queued message.
  // `/` at the start opens the command list, `@` the file list; an open list owns Esc, and Esc never
  // does anything else here. Files come by Attach, paste and drop. Every send is the user's key or
  // click.
  import { untrack, type Snippet } from 'svelte';
  import { FilePick, IconButton, Popover, PickControl, Textarea } from '$lib/components/ui';
  import { Paperclip } from '$lib/components/ui/icons';
  import {
    composerKey,
    MAX_ATTACHMENTS,
    pasteAction,
    pickSlash,
    slashMenu,
    slashQuery,
    type DraftAttachment,
    type SlashItem,
  } from '$lib/chat/composer';
  import { draftProblem, NotText, readDraft } from '$lib/chat/drafts';
  import type { SlashCommand } from '$lib/chat/events';
  import { atQuery, pickMention } from '$lib/chat/mentions';
  import { MentionError, type MentionItem, type MentionSource } from '$lib/chat/mentionSource';
  import { recentCommands } from '$lib/chat/recentCommands.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import { keymap } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { keepsClear } from '../shell/notices';
  import DraftFiles from './DraftFiles.svelte';
  import MentionList from './MentionList.svelte';
  import SlashList from './SlashList.svelte';
  import { provideField, provideWidth } from './width';

  /** What the `/` list offers. */
  export interface Commands {
    items: readonly SlashCommand[];
    /** Commands that need the terminal: never listed. */
    hidden?: readonly string[];
    /** Init's skills: a bare name among them is the project's. */
    skills?: readonly string[];
    /** The CLI has not said its commands yet. */
    loading?: boolean;
  }

  let {
    value,
    files,
    placeholder,
    label,
    disabled = false,
    autofocus = false,
    focus = null,
    commands = null,
    mentions = null,
    queued = false,
    onInput,
    onAttach,
    onRemoveFile,
    onProblem,
    onSend,
    onEditQueued,
    onFocused,
    head,
    chips,
    aside,
    end,
  }: {
    value: string;
    files: readonly DraftAttachment[];
    placeholder: string;
    label: string;
    /** The box and its row take nothing (a start on its way, no runtime). */
    disabled?: boolean;
    /** The box takes the focus when it comes, unless something else has it. */
    autofocus?: boolean;
    /** A request for the focus, the caret at a place (Edit of a queued message): taken once. */
    focus?: { caret: number; n: number } | null;
    /** The `/` list; null: none. */
    commands?: Commands | null;
    /** Where the `@` list's matches come from; null: no list. */
    mentions?: MentionSource | null;
    /** A message waits in the queue (Up in an empty box edits it). */
    queued?: boolean;
    onInput: (text: string) => void;
    onAttach: (added: DraftAttachment[]) => void;
    onRemoveFile: (id: string) => void;
    /** A file that cannot be attached: one sentence for the composer's notice. */
    onProblem: (text: string) => void;
    /** The send key (the caller decides whether it sends). */
    onSend: () => void;
    onEditQueued?: () => void;
    /** The focus request was taken: the caller lets it go. */
    onFocused?: () => void;
    /** The card's head row over the text; with it the composer is one card. */
    head?: Snippet;
    /** The row under the field: its plates. */
    chips?: Snippet;
    /** The row's right end: the context figure, New chat's keys. */
    aside?: Snippet;
    /** The field's right end, in a card the row's: Stop, Send. */
    end?: Snippet;
  } = $props();

  const t = i18n.t;
  let box = $state<HTMLTextAreaElement | null>(null);
  /** The composer: the field and the row of its settings under it. */
  let root = $state<HTMLElement | null>(null);
  /** The field: the lists open over or under it, as wide as it is. */
  let card = $state<HTMLElement | null>(null);
  /** The composer's content box: the row's plates give way in a narrow one. */
  let rect = $state.raw<DOMRectReadOnly | undefined>();
  provideWidth(() => rect?.width ?? Number.POSITIVE_INFINITY);
  provideField(() => card);
  let caret = $state(0);
  let dragging = $state(false);
  /** The lists stay inside the tab's view: they never cover the tab strip. */
  let bounds = $derived(card?.closest('[data-tab-view]') ?? null);
  /** The next paste comes from Ctrl+Shift+V: its picture attaches. */
  let pasteAsImage = false;

  // ---- Focus ----

  /** Nothing else has the focus: no field, dialog or menu would lose it. */
  function free(): boolean {
    const at = document.activeElement;
    return at === null || at === document.body || (root?.contains(at) ?? false);
  }

  // The box takes the focus when it comes, or comes back, and nothing else: what the focus handlers
  // read while it moves (a tooltip's) is no reason to take it again. Behind a modal window or dialog it
  // leaves the focus where that has it.
  $effect(() => {
    if (!autofocus || !box || disabled) return;
    const field = box;
    untrack(() => {
      if (free() && !modalOpen()) field.focus({ preventScroll: true });
    });
  });

  // A request is taken once: what is typed after it is no new request, nor is the box coming back.
  let focusTaken: object | null = null;
  $effect(() => {
    const request = focus;
    const el = box;
    if (!request || !el || request === focusTaken) return;
    focusTaken = request;
    untrack(() => {
      const to = Math.min(request.caret, value.length);
      queueMicrotask(() => {
        el.focus({ preventScroll: true });
        el.setSelectionRange(to, to);
        caret = to;
        onFocused?.();
      });
    });
  });

  function setText(text: string, at: number): void {
    onInput(text);
    queueMicrotask(() => {
      if (!box) return;
      box.setSelectionRange(at, at);
      caret = at;
    });
  }

  // ---- The `/` list ----

  const slash = new PickControl({ tab: true });
  /** The word whose list Esc or a pick closed: it stays closed until the word changes. */
  let slashDone = $state<string | null>(null);
  let slashWord = $derived(commands ? slashQuery(value, caret) : null);
  let slashView = $derived(
    slashWord === null || !commands
      ? { sections: [], matches: [], more: 0 }
      : slashMenu(commands.items, slashWord, {
          recents: recentCommands.list,
          hidden: commands.hidden ?? [],
          skills: commands.skills ?? [],
        }),
  );
  let slashOpen = $derived(
    slashWord !== null &&
      slashWord !== slashDone &&
      !disabled &&
      ((commands?.items.length ?? 0) > 0 || commands?.loading === true),
  );

  function pickCommand(item: SlashItem): void {
    const next = pickSlash(value, item.name);
    slashDone = next.text.match(/^\/(\S*)/u)?.[1] ?? '';
    setText(next.text, next.caret);
    box?.focus();
  }

  // ---- The `@` list ----

  const at = new PickControl({ tab: true });
  let atDone = $state<string | null>(null);
  let atWord = $derived(mentions && !slashOpen ? atQuery(value, caret) : null);
  let atOpen = $derived(atWord !== null && atWord.query !== atDone && !disabled);
  let atItems = $state.raw<MentionItem[]>([]);
  let atLoading = $state(false);
  let atFailed = $state<string | null>(null);
  let atTry = $state(0);

  $effect(() => {
    const source = mentions;
    const query = atOpen ? atWord?.query : undefined;
    void atTry;
    if (!source || query === undefined) {
      atItems = [];
      atFailed = null;
      return;
    }
    atLoading = true;
    let alive = true;
    // Asked when the typing pauses.
    const timer = setTimeout(() => {
      source.suggest(query).then(
        (items) => {
          if (!alive) return;
          atItems = items;
          atFailed = null;
          atLoading = false;
        },
        (e: unknown) => {
          if (!alive) return;
          atItems = [];
          atFailed = e instanceof MentionError ? e.message : String(e);
          atLoading = false;
        },
      );
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });

  function pickFile(item: MentionItem): void {
    const word = atWord;
    if (!word) return;
    if (item.isDir) {
      // A folder: its contents next.
      setText(
        `${value.slice(0, word.start)}@${item.path}${value.slice(caret)}`,
        word.start + item.path.length + 1,
      );
    } else {
      const next = pickMention(value, caret, word.start, item.path);
      atDone = null;
      setText(next.text, next.caret);
    }
    box?.focus();
  }

  // ---- Keys and text ----

  function onkeydown(e: KeyboardEvent): void {
    pasteAsImage = e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyV';
    const key = composerKey(e, {
      action: keymap.match(e, { terminal: false, modal: false, chat: true }),
      empty: value === '' && files.length === 0,
      queued,
    });
    if (!key) return;
    e.preventDefault();
    if (key === 'send') {
      if (value.startsWith('/')) recentCommands.note(value, [...(commands?.items ?? [])]);
      onSend();
    } else if (key === 'newline' && box) {
      const { selectionStart: s, selectionEnd: end } = box;
      setText(`${value.slice(0, s)}\n${value.slice(end)}`, s + 1);
    } else if (key === 'editQueued') onEditQueued?.();
  }

  function oninput(e: Event & { currentTarget: HTMLTextAreaElement }): void {
    caret = e.currentTarget.selectionStart;
    onInput(e.currentTarget.value);
    slash.typed();
    at.typed();
  }

  function where(): void {
    if (box) caret = box.selectionStart;
  }

  /**
   * The words of the open lists, as the last update drew them. The blur reads these, not the lists'
   * deriveds: a box whose chat goes is blurred while its view comes down, when those are no longer
   * read (Svelte's `derived_inert`).
   */
  let openWords: { slash: string | null; at: string | null } = { slash: null, at: null };
  $effect.pre(() => {
    openWords = { slash: slashOpen ? slashWord : null, at: atOpen ? (atWord?.query ?? null) : null };
  });

  /**
   * The focus left the box for another control (Tab, a click elsewhere): the open lists close. A
   * press in a list keeps the focus in the box; the window losing the focus is no leaving.
   */
  function onblur(): void {
    if (!document.hasFocus()) return;
    if (openWords.slash !== null) slashDone = openWords.slash;
    if (openWords.at !== null) atDone = openWords.at;
  }

  /** A press in a list never takes the focus from the box. */
  function keepFocus(e: MouseEvent): void {
    e.preventDefault();
  }

  // ---- Files ----

  /** Images, PDFs and text files the user picked, pasted or dropped. */
  async function attach(picked: readonly File[]): Promise<void> {
    const added: DraftAttachment[] = [];
    let bytes = files.reduce((n, a) => n + a.size, 0);
    let problem: string | null = null;
    for (const file of picked) {
      const name = file.name || t('composer.file.unnamed');
      const why = draftProblem(file, files.length + added.length, bytes);
      if (why === 'type') problem = t('composer.file.type', { name });
      else if (why === 'size') problem = t('composer.file.size', { name });
      else if (why === 'count') problem = t('composer.file.count', { max: MAX_ATTACHMENTS });
      else if (why === 'total') problem = t('composer.file.total');
      if (why) continue;
      try {
        added.push(await readDraft(file));
        bytes += file.size;
      } catch (e) {
        problem =
          e instanceof NotText ? t('composer.file.notText', { name }) : t('composer.file.type', { name });
      }
    }
    if (added.length > 0) onAttach(added);
    if (problem) onProblem(problem);
  }

  function onpaste(e: ClipboardEvent): void {
    const asImage = pasteAsImage;
    pasteAsImage = false;
    const pasted = [...(e.clipboardData?.files ?? [])];
    if (pasted.length === 0) return;
    const action = pasteAction({
      files: pasted.length,
      text: e.clipboardData?.getData('text/plain') ?? '',
      asImage,
    });
    // Text with a picture of it (Excel, Word, OneNote) pastes as text.
    if (action === 'text') return;
    e.preventDefault();
    void attach(pasted);
  }

  function ondrop(e: DragEvent): void {
    dragging = false;
    const dropped = [...(e.dataTransfer?.files ?? [])];
    if (dropped.length === 0 || disabled) return;
    e.preventDefault();
    void attach(dropped);
  }

  function ondragover(e: DragEvent): void {
    if (disabled || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    dragging = true;
  }

  function ondragleave(e: DragEvent): void {
    if (!(e.relatedTarget instanceof Node) || !root?.contains(e.relatedTarget)) dragging = false;
  }

  const ACCEPT =
    'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,application/json,.md,.txt,.json,.jsonl,.csv,.tsv,.log,.yaml,.yml,.toml,.xml,.rs,.ts,.tsx,.js,.py,.go,.java,.cs,.c,.cpp,.h,.sh,.ps1,.sql,.html,.css';
</script>

<!-- The draft's files over its text, which grows to ten lines from `min` px. -->
{#snippet text(min: number)}
  {#if files.length > 0}
    <DraftFiles {files} {disabled} onremove={onRemoveFile} />
  {/if}
  <Textarea
    bind:ref={box}
    bare
    {value}
    {placeholder}
    aria-label={label}
    spellcheck="true"
    {disabled}
    minHeight={min}
    maxHeight={203}
    {oninput}
    {onkeydown}
    {onpaste}
    onkeyup={where}
    onclick={where}
    onselect={where}
    {onblur}
    {@attach slash.field}
    {@attach at.field}
  />
{/snippet}

<!-- A drag: "Drop to attach" in place of what the field holds. -->
{#snippet drop()}
  <div
    class="pointer-events-none absolute inset-0 grid place-items-center text-fg"
    aria-hidden="true"
    data-drop
  >
    {t('composer.drop')}
  </div>
{/snippet}

{#snippet row()}
  <FilePick accept={ACCEPT} multiple onpick={(picked) => void attach(picked)}>
    {#snippet children({ open })}
      <!-- In the card of New chat it stands 9 px into the card's 14: 4 round. -->
      <IconButton
        size="sm"
        label={t('composer.attach')}
        icon={Paperclip}
        {disabled}
        corner={head ? 'xs' : undefined}
        tip="top"
        onclick={open}
        data-attach
      />
    {/snippet}
  </FilePick>
  {@render chips?.()}
  <span class="min-w-2 flex-1"></span>
  {@render aside?.()}
{/snippet}

<div
  bind:this={root}
  bind:contentRect={rect}
  class="@container/composer grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5"
  role="group"
  aria-label={label}
  data-measure="composer"
  {@attach keepsClear}
  {ondragover}
  {ondragleave}
  {ondrop}
>
  {#if head}
    <!-- One card: its edge lights while the text has the focus, not while a plate of it has. -->
    <div
      bind:this={card}
      class={cn(
        'relative min-w-0 rounded-xl border border-edge surface-card transition-colors',
        dragging
          ? 'border-dashed veil-hover'
          : 'has-[textarea:focus]:border-edge-focus keys:has-[textarea:focus]:border-focus',
      )}
      data-composer
      data-composer-card
      data-measure="composer-field"
    >
      <div class="flex h-11 min-w-0 items-center border-b border-line pr-2 pl-[9px]" data-composer-head>
        {@render head()}
      </div>
      <div class="relative">
        <div class={['grid min-w-0 gap-2.5 px-[17px] pt-3.5 pb-2', dragging && 'opacity-0']}>
          {@render text(82)}
        </div>
        {#if dragging}{@render drop()}{/if}
      </div>
      <div class="flex min-w-0 items-center gap-1 pr-2 pb-2 pl-[9px]" data-composer-row>
        {@render row()}
        {#if end}<div class="flex shrink-0 items-center gap-1.5">{@render end()}</div>{/if}
      </div>
    </div>
  {:else}
    <div
      bind:this={card}
      class={cn(
        // The app's main field: a field's edge. The draft and Send are in it, the draft from the
        // field's own inset; Attach and the settings are the row under it.
        'relative flex min-w-0 items-end gap-1 rounded-xl border border-edge surface-card p-[7px] transition-colors',
        // A drag: the edge dashed, also while the box has the focus, the hover tint, and "Drop to
        // attach" in place of what the field holds.
        dragging
          ? 'border-dashed veil-hover'
          : 'focus-within:border-edge-focus keys:focus-within:border-focus',
      )}
      data-composer
      data-measure="composer-field"
    >
      <div class={['grid min-w-0 flex-1 gap-2 py-1.5 pr-1 pl-[5px]', dragging && 'opacity-0']}>
        {@render text(20)}
      </div>
      {#if end}
        <div class={['flex shrink-0 items-center gap-1.5', dragging && 'opacity-0']}>{@render end()}</div>
      {/if}
      {#if dragging}{@render drop()}{/if}
    </div>
    <div class="flex h-7 min-w-0 items-center gap-1" data-composer-row>
      {@render row()}
    </div>
  {/if}
</div>

<Popover.Root bind:open={() => slashOpen, (open) => !open && (slashDone = slashWord)}>
  <Popover.Content
    label={t('composer.slash')}
    width="anchor"
    side="top"
    offset={6}
    initialFocus="none"
    anchor={card}
    boundary={bounds}
    onmousedown={keepFocus}
  >
    <SlashList
      control={slash}
      view={slashView}
      query={slashWord ?? ''}
      loading={commands?.loading}
      onpick={pickCommand}
    />
  </Popover.Content>
</Popover.Root>

<Popover.Root bind:open={() => atOpen, (open) => !open && (atDone = atWord?.query ?? null)}>
  <Popover.Content
    label={t('composer.mention')}
    width="anchor"
    side="top"
    offset={6}
    initialFocus="none"
    anchor={card}
    boundary={bounds}
    onmousedown={keepFocus}
  >
    <MentionList
      control={at}
      query={atWord?.query ?? ''}
      items={atItems}
      loading={atLoading}
      failed={atFailed}
      onpick={pickFile}
      onretry={() => atTry++}
    />
  </Popover.Content>
</Popover.Root>
