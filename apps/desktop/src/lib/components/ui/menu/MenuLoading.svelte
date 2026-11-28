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
  aria-disabled="true"
  data-disabled
  class="flex min-h-8 items-center gap-2.5 px-2 text-muted"
>
  <Spinner />
  <span class="truncate">{text ?? t('ui.loading')}</span>
</div>
