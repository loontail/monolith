<script lang="ts">
  // More rows are on their way.
  import { i18n } from '$lib/i18n/index.svelte';
  import { pickOf } from './pick.svelte';
  import Spinner from './Spinner.svelte';

  let { text }: { text?: string } = $props();

  const { control } = pickOf();
  const t = i18n.t;

  $effect(() => control.wait());
</script>

<div class="flex min-h-9 items-center gap-[11px] px-2.5 text-muted" aria-live="polite">
  <Spinner />
  <span class="truncate">{text ?? t('ui.loading')}</span>
</div>
