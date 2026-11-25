<script lang="ts">
  // The rest of the rows is on its way.
  import { i18n } from '$lib/i18n/index.svelte';
  import Spinner from '../Spinner.svelte';
  import { menuOf } from './state';

  let { text }: { text?: string } = $props();

  const t = i18n.t;
  menuOf('Loading');
</script>

<div
  role="menuitem"
  tabindex="-1"
  aria-disabled="true"
  class="flex min-h-9 items-center gap-3 px-2.5 text-muted outline-none"
>
  <Spinner />
  <span class="truncate">{text ?? t('ui.loading')}</span>
</div>
