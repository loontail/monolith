<script lang="ts">
  // The chat menu's Rename: starts the title edit in the header.
  import Pencil from '@lucide/svelte/icons/pencil';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { HeaderMenuProps } from './slots';

  let { rename }: HeaderMenuProps = $props();
  const t = i18n.t;
</script>

<DropdownMenu.Item onSelect={rename}>
  <Pencil />{t('chat.rename')}
</DropdownMenu.Item>
