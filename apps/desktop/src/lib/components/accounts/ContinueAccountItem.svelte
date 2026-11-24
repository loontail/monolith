<script lang="ts">
  // The chat menu's "Continue in another account…" (profiles.md 3.3): a linked copy of the
  // chat under another account, after its dialog. W4-09 builds the copy; until then the
  // item is disabled and says so. It lives only here and in the composer's account chip,
  // and it looks the same in every state of the chat (C5).
  import ArrowRightLeft from '@lucide/svelte/icons/arrow-right-left';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { HeaderMenuProps } from '../chat/header/slots';

  let { chat }: HeaderMenuProps = $props();
  const t = i18n.t;
</script>

<DropdownMenu.Item class="h-auto items-start py-2" disabled data-continue-account={chat.session.id}>
  <ArrowRightLeft />
  <span class="flex min-w-0 flex-col">
    <span>{t('account.chat.continueElsewhere')}</span>
    <span class="text-[11.5px] leading-4 text-muted-foreground">{t('account.chat.comingSoon')}</span>
  </span>
</DropdownMenu.Item>
