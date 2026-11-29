<script lang="ts">
  // Why a Stop did not stop, under the facts of the view it stands in; gone while it stops again.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { CommandError } from '$lib/runtime/types';

  let { error, stopping }: { error: CommandError | null; stopping: boolean } = $props();
  const t = i18n.t;

  let reason = $derived(
    error ? (error.code === 'stopUnconfirmed' ? t('agents.stop.unconfirmed') : error.message) : '',
  );
</script>

{#if error && !stopping}
  <p class="mt-1 text-label wrap-anywhere text-error" role="alert" data-agent-stop-failed>
    {t('agents.stop.failed', { reason })}
  </p>
{/if}
