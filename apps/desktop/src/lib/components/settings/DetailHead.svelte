<script lang="ts">
  // The head of a thing in Settings (accounts-settings.md 2.1): its picture, its name and what it is,
  // and a menu. A path is copied with a click. Renaming puts a field in the place of the name: Enter
  // or leaving it saves, Esc keeps the old one, and what is wrong with the new one stands below.
  import { tick, type Snippet } from 'svelte';
  import { IconButton, Input, Menu, Pressable } from '$lib/components/ui';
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

  let field = $state<HTMLInputElement | null>(null);
  let value = $state('');
  let problem = $state<string | null>(null);
  let saving = $state(false);
  let copied = $state(false);

  $effect(() => {
    if (!renaming || !rename) return;
    value = rename.value;
    problem = null;
    void tick().then(() => {
      field?.focus();
      field?.select();
    });
  });

  async function save(): Promise<void> {
    if (!renaming || !rename || saving) return;
    const next = value.trim();
    if (next === rename.value) {
      renaming = false;
      return;
    }
    problem = rename.validate(next);
    if (problem !== null) return;
    saving = true;
    problem = await rename.save(next);
    saving = false;
    if (problem === null) renaming = false;
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void save();
    } else if (event.key === 'Escape') {
      // The field's, not the window's.
      event.preventDefault();
      event.stopPropagation();
      renaming = false;
    }
  }

  /** Leaving the field saves it; a name that cannot be is given up. */
  async function leave(): Promise<void> {
    await save();
    if (problem !== null && !saving) renaming = false;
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

<div class="flex min-w-0 items-center gap-3" data-detail-head>
  <span class="flex shrink-0">{@render media()}</span>
  <div class="grid min-w-0 flex-1">
    {#if renaming && rename}
      <Input
        bind:ref={field}
        bind:value
        maxlength={rename.max}
        spellcheck={false}
        disabled={saving}
        invalid={problem !== null}
        aria-label={t('settings.state.name')}
        aria-describedby={problem === null ? undefined : `${id}-problem`}
        {onkeydown}
        onblur={() => void leave()}
      />
      {#if problem !== null}
        <span id="{id}-problem" class="text-label text-error" role="alert">{problem}</span>
      {/if}
    {:else}
      <h3 class="min-w-0 truncate text-page">{title}</h3>
      {#if sub !== undefined && mono}
        <Pressable
          class="min-w-0 truncate text-left font-mono text-code text-muted select-text over:text-fg"
          aria-label="{t('ui.copy')}: {sub}"
          onclick={() => void copy()}
        >
          {copied ? t('ui.copied') : sub}
        </Pressable>
      {:else if sub !== undefined}
        <span class="min-w-0 truncate text-muted">{sub}</span>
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
