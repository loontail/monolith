<script lang="ts">
  // The rows could not be read: the reason, and a row that reads them again.
  import { i18n } from '$lib/i18n/index.svelte';
  import PickListItem from './PickListItem.svelte';

  let { text, onretry }: { text: string; onretry: () => void } = $props();

  const t = i18n.t;
</script>

<div role="alert" class="px-2.5 pt-2 pb-1 text-label wrap-anywhere text-error">{text}</div>
<PickListItem value="ui.tryAgain" label={t('ui.tryAgain')} onselect={onretry} />
