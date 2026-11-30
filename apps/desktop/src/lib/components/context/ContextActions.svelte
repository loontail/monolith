<script lang="ts">
  // "Compact now" in the Context panel's header, on every page of a chat: it asks for a focus first
  // (CompactDialog), and says why it cannot be pressed while the chat compacts, works, or has no
  // messages yet.
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions } from '$lib/stores';
  import type { PanelContext } from '../shell/registry';
  import { compactWhy } from './compact';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let session = $derived(context.chat ? context.session : null);
  let why = $derived(session ? compactWhy(session, t) : undefined);
</script>

{#if session}
  {@const id = session.id}
  <Button variant="ghost" size="sm" {why} onclick={() => chatActions.askCompact(id)} data-compact-now>
    {t('ctx.usage.compact')}
  </Button>
{/if}
