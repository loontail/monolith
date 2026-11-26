<script lang="ts">
  // The rows could not be read: the reason, and a row that reads them again.
  import { i18n } from '$lib/i18n/index.svelte';
  import PickListItem from './PickListItem.svelte';
  import type { PickFailedProps } from './types';

  let { value = 'ui.tryAgain', text, onretry }: PickFailedProps = $props();

  const t = i18n.t;
</script>

<div role="alert" class="px-2.5 pt-2 pb-1 text-label wrap-anywhere text-error">{text}</div>
<PickListItem {value} label={t('ui.tryAgain')} onselect={onretry} />
