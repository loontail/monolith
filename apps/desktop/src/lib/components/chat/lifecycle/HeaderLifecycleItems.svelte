<script lang="ts">
  // The chat menu's lifecycle part (W3-08; ux-audit P1-8): Compact now…, Recap, Copy session
  // id, Open folder, Export as Markdown…, Archive or Unarchive, Delete…. One slot line in
  // the header menu list (../header/slots.ts); each item runs on the user's pick.
  import { lifecycleActions } from '$lib/chat/lifecycleMenu';
  import { chatActions, sessions } from '$lib/stores';
  import type { HeaderMenuProps } from '../header/slots';
  import LifecycleMenuItems from './LifecycleMenuItems.svelte';

  let { chat, session }: HeaderMenuProps = $props();
  let actions = $derived(
    lifecycleActions(
      chat,
      session
        ? { running: session.running, working: session.working, busy: session.sending || !!session.pending }
        : null,
      'header',
      sessions.available,
      chatActions.busy.has(chat.session.id),
    ),
  );
</script>

<LifecycleMenuItems {actions} separatorFirst onRun={(id) => chatActions.run(id, chat.session.id)} />
