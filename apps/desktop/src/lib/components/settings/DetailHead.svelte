<script lang="ts">
  // The head of a thing in Settings: its picture, its name and what it is,
  // and a menu. A path is copied with a click; a name or path that is cut shows whole on hover.
  // Renaming edits the name in place: a double click on it, F2 or the menu make the name itself take
  // the caret, at its end, the line under it staying. Enter or leaving it saves, Esc keeps the old one. What is wrong with the new one, or why
  // it was not saved, stands in the place of that line, and the field stays open with it, also when
  // the focus left it. After Enter or Esc the focus goes back to what started it (the list's row, or
  // the menu's button).
  import type { Snippet } from 'svelte';
  import { fullText, IconButton, InlineInput, inlinePlace, Menu, Pressable } from '$lib/components/ui';
  import { Ellipsis } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    media,
    title,
    sub,
    mono = false,
    rename,
    renaming = $bindable(false),
    menu,
    menuLabel,
  }: {
    media: Snippet;
    title: string;
    sub?: string;
    /** `sub` is a path. */
    mono?: boolean;
    rename?: {
      value: string;
      max: number;
      /** What is wrong with a name; null: nothing. */
      validate: (value: string) => string | null;
      /** Saves it: null, or why it could not be. */
      save: (value: string) => Promise<string | null>;
    };
    renaming?: boolean;
    /** Its rows. */
    menu?: Snippet;
    /** The name of the menu's button, where "More" says too little. */
    menuLabel?: string;
  } = $props();

  const t = i18n.t;
  const id = $props.id();

  let value = $state('');
  let problem = $state<string | null>(null);
  let saving = $state(false);
  let copied = $state(false);
  let head = $state<HTMLElement | null>(null);
  /** What had the focus when renaming began. */
  let back: HTMLElement | null = null;

  // Before the field comes and takes the focus.
  $effect.pre(() => {
    if (!renaming) return;
    // A menu's row goes with the menu: its button stands for it.
    const active = document.activeElement;
    back =
      active instanceof HTMLElement && active !== document.body && !active.closest('[role="menu"]')
        ? active
        : null;
  });

  $effect.pre(() => {
    if (!renaming || !rename) return;
    value = rename.value;
    problem = null;
  });

  /** The field closes; after Enter or Esc the focus goes back, before the field is gone. */
  function close(giveBack: boolean): void {
    renaming = false;
    const to = back?.isConnected ? back : head?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
    back = null;
    if (giveBack) to?.focus();
  }

  async function save(giveBack: boolean): Promise<void> {
    if (!renaming || !rename || saving) return;
    const next = value.trim();
    if (next === rename.value) {
      close(giveBack);
      return;
    }
    problem = rename.validate(next);
    if (problem !== null) return;
    saving = true;
    problem = await rename.save(next);
    saving = false;
    if (problem === null) close(giveBack);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void save(true);
    } else if (event.key === 'Escape') {
      // The field's, not the window's.
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  }

  /** Leaving the field saves it; a name that cannot be, or was not, keeps the field and says why. */
  function leave(): void {
    void save(false);
  }

  function edited(): void {
    // What was wrong is said until the next change.
    problem = null;
  }

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(sub ?? '');
      copied = true;
      setTimeout(() => (copied = false), 1400);
    } catch {
      // No clipboard access.
    }
  }
</script>

<div bind:this={head} class="flex min-w-0 items-center gap-2" data-detail-head>
  <span class="flex shrink-0">{@render media()}</span>
  <div class="grid min-w-0 flex-1">
    {#if renaming && rename}
      <!-- The name's own size and height: nothing below moves. The line is the field's place. -->
      <div class="flex min-w-0 text-page" {@attach inlinePlace}>
        <InlineInput
          bind:value
          maxlength={rename.max}
          disabled={saving}
          invalid={problem !== null}
          aria-label={t('settings.state.name')}
          aria-describedby={problem === null ? undefined : `${id}-problem`}
          {onkeydown}
          oninput={edited}
          onblur={leave}
        />
      </div>
      <!-- The line under the name keeps its height; what is wrong takes its place. -->
      {#if problem !== null || sub !== undefined}
        <div class="grid min-h-[1lh] min-w-0 items-center">
          {#if problem !== null}
            <span id="{id}-problem" class="text-label wrap-anywhere text-error" role="alert">{problem}</span>
          {:else}
            <span class={['min-w-0 truncate text-muted', mono && 'font-mono text-code']} use:fullText>
              {sub}
            </span>
          {/if}
        </div>
      {/if}
    {:else}
      <h3
        class="min-w-0 truncate text-page"
        ondblclick={rename ? () => (renaming = true) : undefined}
        use:fullText
      >
        {title}
      </h3>
      {#if sub !== undefined && mono}
        <Pressable
          class="flex min-w-0 text-left font-mono text-code text-muted select-text over:text-fg"
          aria-label="{t('ui.copy')}: {sub}"
          onclick={() => void copy()}
        >
          <span class="min-w-0 truncate" use:fullText={sub}>{copied ? t('ui.copied') : sub}</span>
        </Pressable>
      {:else if sub !== undefined}
        <span class="min-w-0 truncate text-muted" use:fullText>{sub}</span>
      {/if}
    {/if}
  </div>
  {#if menu}
    <Menu.Root kind="action">
      <Menu.Trigger>
        {#snippet child({ props })}
          <IconButton {...props} label={menuLabel ?? t('ui.more')} icon={Ellipsis} iconSize={16} />
        {/snippet}
      </Menu.Trigger>
      <Menu.Content align="end">{@render menu()}</Menu.Content>
    </Menu.Root>
  {/if}
</div>
