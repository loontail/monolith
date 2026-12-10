<script lang="ts">
  // The rows could not be read: the reason, and a row that reads them again, its sign where the
  // other rows have theirs. A list box holds options only: the reason is one that cannot be chosen
  // (no key or pointer stops on it), and the row that reads again is described by it, so the keys
  // hear why.
  import { i18n } from '$lib/i18n/index.svelte';
  import { RotateCw } from './icons';
  import PickListItem from './PickListItem.svelte';
  import type { PickFailedProps } from './types';

  let { value = 'ui.tryAgain', text, onretry }: PickFailedProps = $props();

  const t = i18n.t;
  const id = $props.id();
</script>

<div
  id="{id}-why"
  role="option"
  aria-selected="false"
  aria-disabled="true"
  aria-live="polite"
  data-pick-failed
  class="ps-row-x pe-row-end pt-1.5 pb-1 text-label wrap-anywhere text-error"
>
  {text}
</div>
<PickListItem {value} icon={RotateCw} label={t('ui.tryAgain')} describedby="{id}-why" onselect={onretry} />
