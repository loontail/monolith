<script lang="ts">
  // A row of data the page reads itself (accounts-settings.md 2.1): on its way it has a spinner in the
  // control's place, and where it could not be read it says so, with the reason and "Try again".
  import type { Snippet } from 'svelte';
  import { Button, SettingRow, Spinner } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import Late from './Late.svelte';

  let {
    label,
    row,
    busy = false,
    failed,
    onretry,
    detail,
    children,
  }: {
    label: string;
    row?: string;
    busy?: boolean;
    /** Why it could not be read. */
    failed?: string | null;
    onretry?: () => void;
    detail?: string;
    children?: Snippet;
  } = $props();

  const t = i18n.t;
</script>

<SettingRow
  label={failed ? t('settings.state.notRead', { what: label }) : label}
  detail={failed ?? detail}
  detailTone={failed ? 'error' : 'muted'}
  data-setting-row={row}
  data-row-state={failed ? 'failed' : busy ? 'busy' : 'ready'}
>
  {#if failed}
    <!-- Busy while it reads again: the button stays, and so does the focus. -->
    {#if onretry}
      <Button variant="ghost" size="sm" {busy} onclick={onretry}>{t('ui.tryAgain')}</Button>
    {/if}
  {:else if busy}
    <Late><Spinner /></Late>
  {:else}
    {@render children?.()}
  {/if}
</SettingRow>
