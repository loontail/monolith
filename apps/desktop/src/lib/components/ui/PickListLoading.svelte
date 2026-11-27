<script lang="ts">
  // More rows are on their way. Under rows the list is a list box, which holds options only: the
  // words are one that cannot be chosen.
  import { i18n } from '$lib/i18n/index.svelte';
  import { pickOf } from './pick.svelte';
  import Spinner from './Spinner.svelte';

  let { text }: { text?: string } = $props();

  const { control } = pickOf();
  const t = i18n.t;

  $effect(() => control.wait());
</script>

<div
  {...control.hasRows ? { role: 'option', 'aria-selected': 'false', 'aria-disabled': 'true' } : {}}
  class="flex min-h-9 items-center gap-[11px] px-2.5 text-muted"
  aria-live="polite"
>
  <Spinner />
  <span class="truncate">{text ?? t('ui.loading')}</span>
</div>
