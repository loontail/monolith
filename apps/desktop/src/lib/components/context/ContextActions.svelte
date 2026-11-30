<script lang="ts">
  // "Compact now" in the Context panel's header, on every page of a chat: it asks for a focus first
  // (CompactDialog), and says why it cannot be pressed while the chat compacts, works, or has no
  // messages yet.
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions } from '$lib/stores';
  import type { PanelContext } from '../shell/registry';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let session = $derived(context.chat ? context.session : null);
  let why = $derived.by(() => {
    if (!session) return undefined;
    if (session.parts.context.compacting) return t('ctx.usage.compacting');
    if (session.working) return t('ctx.usage.compactBusy');
    return session.timeline.items.some((i) => i.kind === 'user') ? undefined : t('ctx.usage.compactEmpty');
  });
</script>

{#if session}
  {@const id = session.id}
  <Button variant="ghost" size="sm" {why} onclick={() => chatActions.askCompact(id)} data-compact-now>
    {t('ctx.usage.compact')}
  </Button>
{/if}
