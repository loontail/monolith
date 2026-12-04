<script lang="ts">
  // The head of a thing in Settings: its picture, its name and what it is,
  // and a menu. A path is copied with a click; a name or path that is cut shows whole on hover.
  // Renaming edits the name in place: a double click on it, F2 or the menu make the name itself take
  // the caret, all of it selected, the line under it staying. Enter or leaving it saves, Esc keeps the old one. What is wrong with the new one, or why
  // it was not saved, stands in the place of that line, and the field stays open with it, also when
  // the focus left it. After Enter or Esc the focus goes back to what started it (the list's row, or
  // the menu's button).
  import type { Snippet } from 'svelte';
  import { CopyButton, CutText, IconButton, InlineInput, inlinePlace, Menu } from '$lib/components/ui';
  import { Ellipsis } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    media,
    title,
    sub,
    mono = false,
    rename,
    renaming = $bindable(false),
    actions,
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
    /** Buttons before the menu ("Edit author"). */
    actions?: Snippet;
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
</script>

<div bind:this={head} class="flex min-w-0 items-center gap-2" data-detail-head>
  <!-- A pencil at the picture's corner stands 5 px out of it: the name keeps its 8 px from that too. -->
  <span class="flex shrink-0 has-[[data-mark-pen]]:mr-[5px]">{@render media()}</span>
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
      <!-- The line under the name keeps its height; what is wrong takes its place. Under glass the
           field's plate reaches 2 px into that line, its ring red as the words: they are drawn 3 px
           lower there, clear of it, and nothing round them moves. -->
      {#if problem !== null || sub !== undefined}
        <div class={['grid min-h-[1lh] min-w-0 items-center', problem === null && 'h-[1lh]']}>
          {#if problem !== null}
            <span
              id="{id}-problem"
              class="text-label wrap-anywhere text-error glass:relative glass:top-[3px]"
              role="alert"
            >
              {problem}
            </span>
          {:else}
            <CutText
              text={sub ?? ''}
              tip
              at={mono ? 'start' : 'end'}
              class={mono ? 'font-mono text-code text-muted' : 'text-muted'}
            />
          {/if}
        </div>
      {/if}
    {:else}
      <h3 class="min-w-0 text-page" ondblclick={rename ? () => (renaming = true) : undefined}>
        <CutText text={title} tip />
      </h3>
      {#if sub !== undefined && mono}
        <!-- Its own tooltip is the whole path, where it is cut. -->
        <span class="flex h-[1lh] min-w-0 items-center">
          <CopyButton text={sub} tip={false}>
            <CutText text={sub} tip at="start" class="font-mono text-code text-muted select-text" />
          </CopyButton>
        </span>
      {:else if sub !== undefined}
        <CutText text={sub} tip class="text-muted" />
      {/if}
    {/if}
  </div>
  {@render actions?.()}
  {#if menu}
    <Menu.Root kind="action">
      <Menu.Trigger>
        {#snippet child({ props })}
          <IconButton
            {...props}
            label={menuLabel ?? t('ui.more')}
            icon={Ellipsis}
            iconSize={16}
            tip={false}
          />
        {/snippet}
      </Menu.Trigger>
      <Menu.Content align="end">{@render menu()}</Menu.Content>
    </Menu.Root>
  {/if}
</div>
