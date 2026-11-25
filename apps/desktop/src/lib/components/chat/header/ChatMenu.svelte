<script lang="ts">
  // The chat menu until CH-4 draws it: every item of HEADER_MENU_ITEMS and the session's details.
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { IconButton } from '$lib/components/ui';
  import { Ellipsis, Info } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Slot } from '$lib/slots';
  import SessionDetails from '../SessionDetails.svelte';
  import { HEADER_MENU_ITEMS, type HeaderMenuProps } from './slots';

  let {
    chat,
    session,
    rename,
    items = HEADER_MENU_ITEMS,
  }: HeaderMenuProps & { items?: Slot<HeaderMenuProps> } = $props();
  const t = i18n.t;

  let button: HTMLElement | undefined = $state();
  let details = $state(false);
</script>

<span bind:this={button} class="flex shrink-0">
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <IconButton {...props} label={t('shell.chat.menu')} icon={Ellipsis} />
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" class="w-64">
      {#each items as item (item.id)}
        <item.component {chat} {session} {rename} />
      {/each}
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelect={() => (details = true)}>
        <Info />{t('shell.chat.details')}
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
</span>
<Popover.Root bind:open={details}>
  <Popover.Content customAnchor={button} align="end" class="w-80" data-session-popover>
    <SessionDetails {chat} {session} open={details} />
  </Popover.Content>
</Popover.Root>
