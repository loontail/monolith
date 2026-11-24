<script lang="ts">
  // The message box of the home screen and the chat (docs/design/chat-structured.md 5): it
  // grows with its text; Enter sends, Shift+Enter adds a line; pasted or dropped images
  // become attachments; `/` opens the command menu; while a turn runs, Send becomes Stop
  // and Esc interrupts. Every send and stop is the user's key or click.
  //
  // W2-07a: pasted text stays text, also when Office adds a picture of it, and Ctrl+Shift+V
  // pastes that picture as an image (CU-17); the `/` menu is an ARIA 1.2 combobox (CU-22)
  // that lists up to 200 commands with "N more, keep typing" (CU-10), in the layout above
  // the box so it does not cover the conversation's last answer (P2-10).
  //
  // W3-06b: `@` at the caret opens the file picker (AtPicker.svelte, its matches from
  // `mentions`, 150 ms after the typing pauses); a pick inserts `@path`. PDFs and UTF-8 text
  // files attach as documents beside images, and their chips say how they are sent.
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import Square from '@lucide/svelte/icons/square';
  import UserCheck from '@lucide/svelte/icons/user-check';
  import type { Snippet } from 'svelte';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import {
    COMPOSER_MAX_LINES,
    composerKey,
    MAX_ATTACHMENTS,
    pasteAction,
    pickSlash,
    slashMenu,
    slashQuery,
    type DraftAttachment,
  } from '$lib/chat/composer';
  import type { SlashCommand } from '$lib/chat/events';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { draftProblem, NotText, readDraft } from '$lib/chat/drafts';
  import { atQuery, pickMention } from '$lib/chat/mentions';
  import type { MentionItem, MentionSource } from '$lib/chat/mentionSource';
  import AttachmentChips from './AttachmentChips.svelte';

  let {
    value,
    attachments = [],
    commands = [],
    mentions = null,
    placeholder,
    label,
    disabled = false,
    working = false,
    canSend,
    busy = false,
    stopping = false,
    autofocus = false,
    large = false,
    onInput,
    onAttach,
    onRemove,
    onSend,
    onStop,
    chips,
    sendLabel,
    sendAction = null,
  }: {
    value: string;
    attachments?: DraftAttachment[];
    commands?: SlashCommand[];
    /** Where the `@` picker's matches come from (null: no picker). */
    mentions?: MentionSource | null;
    placeholder: string;
    label: string;
    disabled?: boolean;
    working?: boolean;
    canSend: boolean;
    busy?: boolean;
    stopping?: boolean;
    autofocus?: boolean;
    /** The home screen's taller box. */
    large?: boolean;
    onInput: (text: string) => void;
    onAttach?: (added: DraftAttachment[]) => void;
    onRemove?: (id: string) => void;
    onSend: () => void;
    onStop?: () => void;
    chips?: Snippet;
    sendLabel?: string;
    /**
     * Send replaced by a labelled action, run only by its click (W3-04: "Sign in to
     * <account>" while the chosen account is signed out; Enter does nothing then).
     */
    sendAction?: { label: string; run: () => void } | null;
  } = $props();

  const t = i18n.t;
  const uid = $props.id();
  const listId = `${uid}-commands`;
  const optionId = (i: number) => `${uid}-command-${i}`;
  let box: HTMLTextAreaElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();
  let caret = $state(0);
  let menuIndex = $state(0);
  let menuClosed = $state(false);
  let dragging = $state(false);
  let problem = $state<string | null>(null);
  /** A muted hint under the box (a text paste that also carried a picture). */
  let hint = $state<string | null>(null);
  /** The next paste comes from Ctrl+Shift+V: its picture attaches (CU-17). */
  let pasteAsImage = false;

  let query = $derived(menuClosed ? null : slashQuery(value, caret));
  let listed = $derived(
    query === null
      ? { matches: [], more: 0 }
      : slashMenu(
          commands.map((c) => c.name),
          query,
        ),
  );
  let matches = $derived(listed.matches);
  let described = $derived(new Map(commands.map((c) => [c.name.replace(/^\//u, ''), c])));
  let menu = $derived(query !== null && commands.length > 0);

  $effect(() => {
    if (autofocus && box && !disabled) box.focus();
  });

  // The `@` picker: open while the word at the caret starts with `@` (and no `/` menu).
  const atListId = `${uid}-mentions`;
  const atOptionId = (i: number) => `${uid}-mention-${i}`;
  let atClosed = $state(false);
  let atIndex = $state(0);
  let atItems = $state.raw<MentionItem[]>([]);
  let atLoading = $state(false);
  let at = $derived(mentions && !atClosed && !disabled ? atQuery(value, caret) : null);
  let atOpen = $derived(at !== null && !(query !== null && commands.length > 0));
  // The box is a combobox while the chat has commands for its `/` menu or the `@` picker
  // shows (ARIA 1.2).
  let combobox = $derived(commands.length > 0 || atOpen);
  $effect(() => {
    const source = mentions;
    const q = atOpen ? at?.query : null;
    if (!source || q === null || q === undefined) {
      atItems = [];
      return;
    }
    atLoading = true;
    let alive = true;
    // Asked when the typing pauses (D1: at most one request per pause).
    const timer = setTimeout(() => {
      void source.suggest(q).then((items) => {
        if (!alive) return;
        atItems = items;
        atIndex = 0;
        atLoading = false;
      });
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });

  function pickAt(item: MentionItem): void {
    if (!at) return;
    if (item.isDir) {
      // A folder: its contents next, without a space.
      const text = `${value.slice(0, at.start)}@${item.path}${value.slice(caret)}`;
      setText(text, at.start + item.path.length + 1);
    } else {
      const next = pickMention(value, caret, at.start, item.path);
      setText(next.text, next.caret);
      atClosed = true;
    }
    box?.focus();
  }

  // A new query starts at the first match.
  $effect(() => {
    void query;
    menuIndex = 0;
  });

  function setText(text: string, at?: number): void {
    onInput(text);
    queueMicrotask(() => {
      if (!box || at === undefined) return;
      box.setSelectionRange(at, at);
      caret = at;
    });
  }

  function pick(command: string): void {
    const next = pickSlash(value, command);
    setText(next.text, next.caret);
    menuClosed = true;
    box?.focus();
  }

  function onkeydown(event: KeyboardEvent): void {
    pasteAsImage = event.ctrlKey && event.shiftKey && !event.altKey && event.code === 'KeyV';
    const atKeys = atOpen && atItems.length > 0;
    const key = composerKey(event, { working, menu: (menu && matches.length > 0) || atKeys });
    if (!key) return;
    event.preventDefault();
    event.stopPropagation();
    if (atKeys && key.startsWith('menu')) {
      if (key === 'menuUp') atIndex = (atIndex - 1 + atItems.length) % atItems.length;
      else if (key === 'menuDown') atIndex = (atIndex + 1) % atItems.length;
      else if (key === 'menuPick') {
        const item = atItems[atIndex];
        if (item) pickAt(item);
      } else atClosed = true;
      return;
    }
    switch (key) {
      case 'send':
        if (canSend && !busy) onSend();
        break;
      case 'newline': {
        if (!box) return;
        const { selectionStart: s, selectionEnd: e } = box;
        setText(`${value.slice(0, s)}\n${value.slice(e)}`, s + 1);
        break;
      }
      case 'interrupt':
        onStop?.();
        break;
      case 'menuUp':
        menuIndex = (menuIndex - 1 + matches.length) % matches.length;
        break;
      case 'menuDown':
        menuIndex = (menuIndex + 1) % matches.length;
        break;
      case 'menuPick': {
        const command = matches[menuIndex];
        if (command) pick(command);
        break;
      }
      case 'menuClose':
        menuClosed = true;
        break;
    }
  }

  function oninput(event: Event & { currentTarget: HTMLTextAreaElement }): void {
    menuClosed = false;
    atClosed = false;
    hint = null;
    caret = event.currentTarget.selectionStart;
    onInput(event.currentTarget.value);
  }

  function onselect(): void {
    if (box) caret = box.selectionStart;
  }

  /** Images, PDFs and text files the user pasted, dropped or picked. */
  async function attach(files: readonly File[]): Promise<void> {
    if (!onAttach) return;
    problem = null;
    const added: DraftAttachment[] = [];
    let bytes = attachments.reduce((n, a) => n + a.size, 0);
    for (const file of files) {
      const why = draftProblem(file, attachments.length + added.length, bytes);
      if (why === 'type') problem = t('composer.attach.type');
      else if (why === 'size') problem = t('composer.attach.size', { name: file.name || 'file' });
      else if (why === 'count') problem = t('composer.attach.count', { max: MAX_ATTACHMENTS });
      else if (why === 'total') problem = t('composer.attach.total');
      if (why) continue;
      try {
        added.push(await readDraft(file));
        bytes += file.size;
      } catch (e) {
        problem =
          e instanceof NotText
            ? t('composer.attach.notText', { name: file.name })
            : t('composer.attach.type');
      }
    }
    if (added.length > 0) onAttach(added);
  }

  function onpaste(event: ClipboardEvent): void {
    const asImage = pasteAsImage;
    pasteAsImage = false;
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length === 0 || !onAttach) return;
    const action = pasteAction({
      files: files.length,
      text: event.clipboardData?.getData('text/plain') ?? '',
      asImage,
    });
    // Text with a picture of it (Excel, Word, OneNote): the text pastes as usual.
    if (action === 'text') {
      hint = t('composer.pasteImage');
      return;
    }
    event.preventDefault();
    hint = null;
    void attach(files);
  }

  function ondrop(event: DragEvent): void {
    dragging = false;
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length === 0 || !onAttach) return;
    event.preventDefault();
    void attach(files);
  }

  function ondragover(event: DragEvent): void {
    if (!onAttach || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragging = true;
  }

  const maxHeight = COMPOSER_MAX_LINES * 24 + 24;
</script>

<div class="@container/composer relative">
  {#if atOpen}
    {#await import('./AtPicker.svelte') then m}
      <m.default
        items={atItems}
        loading={atLoading}
        active={atIndex}
        listId={atListId}
        optionId={atOptionId}
        onHover={(i) => (atIndex = i)}
        onPick={pickAt}
      />
    {/await}
  {:else if menu}
    <!-- In the layout, not over it: the conversation's last answer stays above the menu. -->
    <div
      class="mb-2 overflow-hidden rounded-xl border border-border bg-popover shadow-popover"
      data-slash-menu
    >
      <p class="eyebrow px-3 pt-2.5 pb-1 text-faint" aria-hidden="true">{t('composer.commands')}</p>
      {#if matches.length === 0}
        <p class="px-3 pt-1 pb-3 text-[13px] text-muted-foreground" role="status">
          {t('composer.noCommands')}
        </p>
      {:else}
        <ul
          id={listId}
          class="max-h-56 overflow-y-auto p-1 pt-0"
          role="listbox"
          aria-label={t('composer.commands')}
        >
          {#each matches as command, i (command)}
            {@const info = described.get(command)}
            <li
              id={optionId(i)}
              role="option"
              tabindex="-1"
              aria-selected={i === menuIndex}
              class="flex min-h-8 w-full cursor-default items-baseline gap-3 rounded-md px-2.5 py-1.5 text-left text-[13px] text-body aria-selected:bg-hover aria-selected:text-foreground"
              onmouseenter={() => (menuIndex = i)}
              onmousedown={(e) => e.preventDefault()}
              onclick={() => pick(command)}
              onkeydown={() => {}}
            >
              <span class="shrink-0 font-mono">
                <span class="text-faint">/</span>{command}{#if info?.argumentHint}<span
                    class="ml-1.5 text-faint"
                  >
                    {info.argumentHint}
                  </span>{/if}
              </span>
              {#if info?.description}
                <span class="min-w-0 truncate text-[12px] text-muted-foreground">{info.description}</span>
              {/if}
            </li>
          {/each}
        </ul>
        {#if listed.more > 0}
          <p class="border-t border-border px-3 py-1.5 text-[12px] text-faint" data-slash-more>
            {t('composer.commandsMore', { count: listed.more })}
          </p>
        {/if}
      {/if}
    </div>
  {/if}

  <div
    class={cn(
      'relative rounded-[22px] border border-border bg-composer shadow-[0_1px_0_0_rgb(255_255_255/0.03)_inset,0_10px_32px_-12px_rgb(0_0_0/0.7)] transition-colors duration-150 focus-within:border-border-strong',
      dragging && 'border-foreground/40',
      disabled && 'opacity-60',
    )}
    role="group"
    aria-label={label}
    {ondragover}
    ondragleave={() => (dragging = false)}
    {ondrop}
  >
    {#if attachments.length > 0}
      <AttachmentChips {attachments} {onRemove} />
    {/if}

    <textarea
      bind:this={box}
      class={cn(
        'block w-full resize-none bg-transparent px-[18px] text-[14.5px] leading-6 text-foreground outline-none placeholder:text-faint focus-visible:outline-none disabled:cursor-not-allowed',
        large ? 'min-h-[84px] pt-4 pb-1' : 'min-h-[52px] pt-3.5 pb-1',
      )}
      style:max-height="{maxHeight}px"
      style="field-sizing: content"
      rows="1"
      {placeholder}
      aria-label={label}
      role={combobox ? 'combobox' : undefined}
      aria-autocomplete={combobox ? 'list' : undefined}
      aria-haspopup={combobox ? 'listbox' : undefined}
      aria-expanded={combobox ? (menu && matches.length > 0) || (atOpen && atItems.length > 0) : undefined}
      aria-controls={combobox && atOpen && atItems.length > 0
        ? atListId
        : combobox && menu && matches.length > 0
          ? listId
          : undefined}
      aria-activedescendant={combobox && atOpen && atItems.length > 0
        ? atOptionId(atIndex)
        : combobox && menu && matches.length > 0
          ? optionId(menuIndex)
          : undefined}
      {disabled}
      spellcheck="true"
      {value}
      {oninput}
      {onkeydown}
      {onpaste}
      onkeyup={onselect}
      onclick={onselect}></textarea>

    <!-- Home: the chips keep their labels and wrap to a second line (P2-5). -->
    <div class={cn('flex items-center gap-1 px-2.5 pt-1 pb-2.5', large && 'flex-wrap gap-y-1.5')}>
      {#if onAttach}
        <Tooltip.Root>
          <Tooltip.Trigger>
            {#snippet child({ props })}
              <button
                type="button"
                {...props}
                class="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:opacity-40"
                aria-label={t('composer.attach')}
                {disabled}
                onclick={() => fileInput?.click()}
              >
                <Paperclip class="size-4" />
              </button>
            {/snippet}
          </Tooltip.Trigger>
          <Tooltip.Content side="top">{t('composer.attach')}</Tooltip.Content>
        </Tooltip.Root>
        <input
          bind:this={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,application/json,.md,.txt,.json,.jsonl,.csv,.tsv,.log,.yaml,.yml,.toml,.xml,.rs,.ts,.tsx,.js,.py,.go,.java,.cs,.c,.cpp,.h,.sh,.ps1,.sql,.html,.css"
          multiple
          class="hidden"
          onchange={(e) => {
            const files = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = '';
            void attach(files);
          }}
        />
      {/if}
      {@render chips?.()}
      <span class="flex-1"></span>
      {#if working && onStop}
        <button
          type="button"
          class="ml-auto grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity duration-150 disabled:opacity-40"
          aria-label={t('composer.stop')}
          title={t('composer.stop')}
          disabled={stopping}
          onclick={onStop}
        >
          {#if stopping}<LoaderCircle class="size-4 animate-spin" />{:else}<Square
              class="size-3 fill-current"
            />{/if}
        </button>
      {:else if sendAction}
        <button
          type="button"
          class="ml-auto flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[12.5px] font-medium text-primary-foreground transition-opacity duration-150 disabled:opacity-25"
          disabled={busy || disabled}
          data-send-action
          onclick={sendAction.run}
        >
          <UserCheck class="size-3.5" strokeWidth={2.25} />{sendAction.label}
        </button>
      {:else}
        <button
          type="button"
          class="ml-auto grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity duration-150 disabled:opacity-25"
          aria-label={sendLabel ?? t('composer.send')}
          title={sendLabel ?? t('composer.send')}
          disabled={!canSend || busy || disabled}
          onclick={onSend}
        >
          {#if busy}<LoaderCircle class="size-4 animate-spin" />{:else}<ArrowUp
              class="size-4"
              strokeWidth={2.25}
            />{/if}
        </button>
      {/if}
    </div>

    {#if dragging}
      <div
        class="pointer-events-none absolute inset-0 grid place-items-center rounded-[22px] bg-background/70 text-[13px] text-foreground"
      >
        {t('composer.dropHint')}
      </div>
    {/if}
  </div>
  {#if problem}
    <p class="mt-1.5 px-4 text-[12px] text-state-attention" role="status">{problem}</p>
  {:else if hint}
    <p class="mt-1.5 px-4 text-[12px] text-muted-foreground" role="status" data-paste-hint>{hint}</p>
  {/if}
</div>
