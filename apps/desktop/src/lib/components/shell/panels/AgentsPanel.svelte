<script lang="ts">
  // The Agents panel until AI-2 draws it: the chat's activity.
  import { EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import ActivityTab from '../../activity/ActivityTab.svelte';
  import type { PanelContext } from '../registry';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let cwd = $derived(
    context.session?.init?.cwd ??
      (context.chat ? (app.project(context.chat.session.projectId)?.path ?? null) : null),
  );
</script>

{#if context.chat}
  <ActivityTab session={context.session ?? undefined} {cwd} />
{:else}
  <EmptyState text={t('shell.panel.noChat')} />
{/if}
