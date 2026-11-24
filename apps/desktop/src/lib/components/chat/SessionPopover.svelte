<script lang="ts">
  // The Session popover from the chat title (ux-audit quick win 11): the header's line under
  // the title (project, account, model, mode) opens what this chat runs with. A read only.
  import type { Snippet } from 'svelte';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import SessionDetails from './SessionDetails.svelte';

  let {
    chat,
    session,
    children,
  }: { chat: SessionListItem; session: LiveSession | undefined; children: Snippet } = $props();
  const t = i18n.t;
  let open = $state(false);
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        class="-ml-1 flex max-w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md px-1 text-left text-[12px] leading-4 whitespace-nowrap text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-body aria-expanded:bg-hover"
        title={t('chat.session.open')}
        data-session-trigger
      >
        {@render children()}
      </button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content align="start" class="w-80" data-session-popover>
    <SessionDetails {chat} {session} {open} />
  </Popover.Content>
</Popover.Root>
