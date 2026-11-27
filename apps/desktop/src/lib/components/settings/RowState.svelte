<script lang="ts">
  // A row of data the page reads itself (accounts-settings.md 2.1): on its way it has a spinner in the
  // control's place, and where it could not be read it says so, with the reason and "Try again".
  import { tick, type Snippet } from 'svelte';
  import { Button, SettingRow, Spinner } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { CONTROL } from './focus';
  import Late from './Late.svelte';

  let {
    label,
    row,
    busy = false,
    failed,
    onretry,
    detail,
    detailTone = 'muted',
    children,
  }: {
    label: string;
    row?: string;
    busy?: boolean;
    /** Why it could not be read; empty: it is not known. */
    failed?: string | null;
    onretry?: () => void;
    detail?: string;
    /** The second line's tone while the row was read (`error`: a change was not stored). */
    detailTone?: 'muted' | 'error';
    children?: Snippet;
  } = $props();

  const t = i18n.t;
  let bad = $derived(failed !== undefined && failed !== null);

  let retry = $state<HTMLButtonElement | null>(null);
  /** "Try again" has the focus. A button that is taken away says no blur, so this outlives it. */
  let held = false;
  // Read at last, the row's control takes the focus "Try again" had once it is drawn; a row that
  // went hands it to the first control of its card, so that a key goes on from where it was.
  $effect(() => {
    const button = retry;
    if (!button) return;
    const own = button.closest<HTMLElement>('[data-row-state]');
    const card = button.closest<HTMLElement>('[data-settings-group]');
    return () => {
      if (!held) return;
      held = false;
      void tick().then(() => {
        const at = document.activeElement;
        if (at !== null && at !== document.body) return;
        const there = own?.isConnected ? own.querySelector<HTMLElement>(CONTROL) : null;
        (there ?? card?.querySelector<HTMLElement>(CONTROL))?.focus();
      });
    };
  });
</script>

<SettingRow
  label={bad ? t('settings.state.notRead', { what: label }) : label}
  detail={bad ? failed || undefined : detail}
  detailTone={bad ? 'error' : detailTone}
  data-setting-row={row}
  data-row-state={bad ? 'failed' : busy ? 'busy' : 'ready'}
>
  {#if bad}
    <!-- Busy while it reads again: the button stays, and so does the focus. -->
    {#if onretry}
      <Button
        bind:ref={retry}
        variant="ghost"
        size="sm"
        {busy}
        onclick={onretry}
        onfocus={() => (held = true)}
        onblur={() => (held = false)}
      >
        {t('ui.tryAgain')}
      </Button>
    {/if}
  {:else if busy}
    <Late><Spinner /></Late>
  {:else}
    {@render children?.()}
  {/if}
</SettingRow>
