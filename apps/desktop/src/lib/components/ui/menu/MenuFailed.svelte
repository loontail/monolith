<script lang="ts">
  // The rest of the rows could not be read: the reason, and a row that reads them again.
  import { DropdownMenu } from 'bits-ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MenuFailedProps } from '../types';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { menuOf } from './state';

  let { text, onretry }: MenuFailedProps = $props();

  const t = i18n.t;
  const menu = menuOf('Failed');
</script>

<div role="alert" class="px-2.5 pt-2 pb-1 text-label wrap-anywhere text-error">{text}</div>
<DropdownMenu.Item closeOnSelect={false} onSelect={onretry}>
  {#snippet child({ props })}
    <MenuRowFrame {props} look={menu.look}>
      <span class="truncate">{t('ui.tryAgain')}</span>
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.Item>
