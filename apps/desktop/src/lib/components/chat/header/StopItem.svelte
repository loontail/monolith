<script lang="ts">
  // The chat menu's Stop: the process ends on this click; the next message resumes the chat.
  import Square from '@lucide/svelte/icons/square';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { HeaderMenuProps } from './slots';

  let { chat, session }: HeaderMenuProps = $props();
  const t = i18n.t;
</script>

<DropdownMenu.Item
  class="h-auto items-start py-2"
  disabled={!session?.running || !!session?.pending}
  onSelect={() => void sessions.stop(chat.session.id)}
>
  <Square />
  <span class="flex min-w-0 flex-col">
    <span>{t('chat.stop')}</span>
    <span class="text-[11.5px] leading-4 text-muted-foreground">{t('chat.stopHint')}</span>
  </span>
</DropdownMenu.Item>
