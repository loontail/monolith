<script lang="ts">
  // The message box of New chat and of a chat, one card in both: the draft's files over its text,
  // the text growing to ten lines (New chat's, `tall`, starts taller), and inside the card at its foot
  // the row of what acts on the message: Attach, at its right the caller's end (Stop, Send). Under
  // the card, outside it, the rail of the caller's plates (where New chat starts, the model with its
  // effort and Ultracode, the mode), at its right the caller's aside (the context).
  // Send and New line are the keymap's; Up in an empty box edits the last queued message.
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
  import { primaryKey } from '$lib/platform';
  import { keymap } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { keepsClear } from '../shell/notices';
  import DraftFiles from './DraftFiles.svelte';
  import MentionList from './MentionList.svelte';
  import SlashList from './SlashList.svelte';
  import { provideWidth } from './width';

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
    tall = false,
    onInput,
    onAttach,
    onRemoveFile,
    onProblem,
    onSend,
    onEditQueued,
    onFocused,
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
    /** Its text starts taller, a page's one task (New chat's). */
    tall?: boolean;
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
    /** The rail under the card: its plates. */
    chips?: Snippet;
    /** The rail's right end: the context figure. */
    aside?: Snippet;
    /** The card's row, its right end: Stop, Send. */
    end?: Snippet;
  } = $props();

  const t = i18n.t;
  let box = $state<HTMLTextAreaElement | null>(null);
  /** The composer: the card and the rail of its settings under it. */
  let root = $state<HTMLElement | null>(null);
  /** The field: the lists open over or under it, as wide as it is. */
  let field = $state<HTMLElement | null>(null);
  /** The composer's content box: the rail's plates give way in a narrow one. */
  let rect = $state.raw<DOMRectReadOnly | undefined>();
  // The plates and the context figure have the rail less its insets (8 + 8): they give way in steps
  // instead of being cut, and Stop coming and going in the card moves none of them.
  provideWidth(() => (rect?.width ?? Number.POSITIVE_INFINITY) - 16);
  let caret = $state(0);
  let dragging = $state(false);
  /** The lists stay inside the tab's view: they never cover the tab strip. */
  let bounds = $derived(field?.closest('[data-tab-view]') ?? null);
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
    const el = box;
    untrack(() => {
      if (free() && !modalOpen()) el.focus({ preventScroll: true });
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
    pasteAsImage = primaryKey(e) && e.shiftKey && !e.altKey && e.code === 'KeyV';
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

<div
  bind:this={root}
  bind:contentRect={rect}
  class="@container/composer grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5"
  role="group"
  aria-label={label}
  data-composer-root
  data-measure="composer"
  {@attach keepsClear}
  {ondragover}
  {ondragleave}
  {ondrop}
>
  <!-- One card, the app's main field: a field's edge, which lights while the text has the focus, not
       while a button of it has. A drag: the edge dashed, the hover tint, and "Drop to attach" in
       place of the text. Under glass it floats over the transcript, the denser frost with a field's
       ring (theme.css `glass-composer`), 16 round; Attach and Send, 32 each, stand 8 px from its
       side and its foot in its corners, its 16 less those 8 round (`nested-2`), Stop beside Send as
       Send. -->
  <div
    bind:this={field}
    class={cn(
      'relative min-w-0 rounded-float border border-edge surface-card transition-colors corner-float glass-composer',
      dragging
        ? 'border-dashed veil-hover'
        : 'has-[textarea:focus]:border-edge-focus keys:has-[textarea:focus]:border-focus',
    )}
    data-composer
    data-composer-card
    data-dragging={dragging || undefined}
    data-disabled={disabled || undefined}
    data-measure="composer-field"
  >
    <div class="relative">
      <div
        class={[
          'grid min-w-0 gap-2.5 px-[17px] glass:px-[18px]',
          tall ? 'pb-2' : 'pb-1.5',
          // Its files over the text are plates in the card's top corner: as far from its top as
          // from its side, not a line's 13.
          files.length > 0
            ? 'pt-[17px] glass:pt-[18px]'
            : tall
              ? 'pt-3.5 glass:pt-[15px]'
              : 'pt-3 glass:pt-[13px]',
          dragging && 'opacity-0',
        ]}
      >
        {@render text(tall ? 82 : 20)}
      </div>
      {#if dragging}{@render drop()}{/if}
    </div>
    <div class="flex min-w-0 items-center gap-1 pr-2 pb-2 pl-[9px] nested-2 glass:pl-2" data-composer-row>
      <FilePick accept={ACCEPT} multiple onpick={(picked) => void attach(picked)}>
        {#snippet children({ open })}
          <IconButton
            size="lg"
            label={t('composer.attach')}
            icon={Paperclip}
            {disabled}
            corner="nested"
            tip="top"
            onclick={open}
            data-attach
          />
        {/snippet}
      </FilePick>
      <span class="min-w-2 flex-1"></span>
      {#if end}<div class="flex shrink-0 items-center gap-1.5">{@render end()}</div>{/if}
    </div>
  </div>
  {#if chips || aside}
    <!-- The rail, 6 px under the card: the plates from 8 px in, so their words start on the text's
         line, the context figure ending under Send. It never wraps: the plates give way (width.ts). -->
    <div
      class="flex h-7 min-w-0 items-center gap-1 pr-[9px] pl-2 glass:pr-2"
      data-composer-rail
      data-measure="composer-rail"
    >
      {@render chips?.()}
      <span class="min-w-2 flex-1"></span>
      {@render aside?.()}
    </div>
  {/if}
</div>

<Popover.Root bind:open={() => slashOpen, (open) => !open && (slashDone = slashWord)}>
  <Popover.Content
    label={t('composer.slash')}
    width="anchor"
    side="top"
    initialFocus="none"
    anchor={field}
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
    initialFocus="none"
    anchor={field}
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
