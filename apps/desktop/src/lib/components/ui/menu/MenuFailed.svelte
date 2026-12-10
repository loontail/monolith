<script lang="ts">
  // The rest of the rows could not be read: the reason, and a row that reads them again. A menu
  // holds menu items only: the reason is one that cannot be chosen (as `Menu.Loading` is), and the
  // row that reads again is described by it, so the keys hear why.
  import { DropdownMenu } from 'bits-ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import CutText from '../CutText.svelte';
  import type { MenuFailedProps } from '../types';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { menuOf } from './state';

  let { text, onretry }: MenuFailedProps = $props();

  const t = i18n.t;
  menuOf('Failed');
  const id = $props.id();
</script>

<div
  id="{id}-why"
  role="menuitem"
  aria-disabled="true"
  data-disabled
  data-menu-failed
  class="ps-row-x pe-row-end pt-1.5 pb-1 text-label wrap-anywhere text-error"
>
  {text}
</div>
<DropdownMenu.Item closeOnSelect={false} onSelect={onretry}>
  {#snippet child({ props })}
    <MenuRowFrame props={{ ...props, 'aria-describedby': `${id}-why` }}>
      <CutText text={t('ui.tryAgain')} />
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.Item>
