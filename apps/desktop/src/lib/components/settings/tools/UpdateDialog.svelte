<script lang="ts">
  // A plugin's Update (context-tools.md 2.7, 6.10): exactly what it runs, then the run; a command its
  // marketplace declares is shown and runs only after its own click.
  import { Button, CardList, Dialog, LoadingState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { tools } from '$lib/stores';
  import { failureText } from '$lib/tools/errors';
  import { rowName } from '$lib/tools/model';
  import Review from './add/Review.svelte';

  const t = i18n.t;
  let flow = $derived(tools.update);
</script>

{#if flow}
  {@const name = rowName(flow.row, t)}
  <Dialog
    open
    title={flow.phase === 'shown' ? t('tools.shown.title') : t('tools.update.title', { name })}
    size="xl"
    busy={flow.phase === 'running'}
    initialFocus="safe"
    onclose={() => tools.closeUpdate()}
    data-tools-update={flow.phase}
  >
    {#if flow.phase === 'loading'}
      <CardList density="settings"><LoadingState scale="row" text={t('tools.reading')} /></CardList>
    {:else if flow.phase === 'done'}
      <p data-tools-update-done>
        {flow.outcome?.alreadyInGoalState ? t('tools.update.already') : t('tools.update.done')}
      </p>
    {:else if flow.preview}
      <Review
        preview={flow.preview}
        shown={flow.phase === 'shown' ? (flow.outcome?.shownCommand ?? null) : null}
      />
    {/if}
    {#if flow.error || (flow.phase === 'failed' && flow.outcome)}
      <p class="text-error wrap-anywhere" role="alert">
        {flow.error ? failureText(t, null, flow.error) : (flow.outcome?.message ?? '')}
      </p>
    {/if}
    {#snippet actions()}
      <Button
        variant="ghost"
        data-safe
        disabled={flow.phase === 'running'}
        onclick={() => tools.closeUpdate()}
      >
        {t(flow.phase === 'done' || flow.phase === 'failed' ? 'ui.close' : 'ui.cancel')}
      </Button>
      {#if flow.phase === 'review' || flow.phase === 'shown' || flow.phase === 'running'}
        <Button
          variant="primary"
          busy={flow.phase === 'running'}
          disabled={!flow.gate.armed || flow.preview?.policyLocked === true}
          onclick={(e: MouseEvent) => void tools.confirmUpdate(e)}
          data-tools-update-run
        >
          {flow.phase === 'shown' ? t('tools.shown.run') : t('tools.menu.update')}
        </Button>
      {/if}
    {/snippet}
  </Dialog>
{/if}
