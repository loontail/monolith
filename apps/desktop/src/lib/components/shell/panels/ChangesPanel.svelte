<script lang="ts">
  // The Changes panel until GT-2 draws it: the project's repositories.
  import { EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import GitPanel from '../../git/GitPanel.svelte';
  import type { PanelContext } from '../registry';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let project = $derived(context.projectId);
  let chat = $derived(context.chat?.session.projectId === project ? context.chat : null);
</script>

{#if project}
  {#key project}<GitPanel projectId={project} chat={chat ?? undefined} />{/key}
{:else}
  <EmptyState text={t('shell.panel.noProject')} />
{/if}
