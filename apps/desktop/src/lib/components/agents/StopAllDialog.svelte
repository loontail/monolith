<script lang="ts" module>
  /**
   * A row of what stops: its mark, its title (a command line in the code's font, as the panel's row
   * shows it), and where it is (the Inbox names the project).
   */
  export interface StopRow {
    key: string;
    mark: MarkState;
    title: string;
    mono?: boolean;
    place?: string;
  }
</script>

<script lang="ts">
  // "Stop all" asks first: it lists what stops and
  // writes nothing before the click. While the Stops go out the button reads "Stopping…"; when some
  // refuse, one line says how many and why, and the dialog stays. Esc and a click outside cancel.
  import { Button, CardList, Dialog, ItemRow, type MarkState } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { StopResult } from '$lib/stores/activity.svelte';

  interface Props {
    open: boolean;
    title: string;
    rows: readonly StopRow[];
    onstop: () => Promise<StopResult>;
    onclose: () => void;
    /** As it closes: false where the caller gives the focus elsewhere (its "Stop all" is gone). */
    focusBack?: () => boolean;
  }

  let { open, title, rows, onstop, onclose, focusBack }: Props = $props();
  const t = i18n.t;

  let busy = $state(false);
  let refused = $state<StopResult | null>(null);

  // Each opening starts without the last one's answer.
  $effect(() => {
    if (open) refused = null;
  });

  async function stop(): Promise<void> {
    if (busy) return;
    busy = true;
    refused = null;
    try {
      const result = await onstop();
      if (result.failed > 0) refused = result;
      else onclose();
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  {open}
  {title}
  size="sm"
  initialFocus="safe"
  {busy}
  onclose={() => onclose()}
  {focusBack}
  data-stop-all
>
  <CardList>
    <div class="max-h-list overflow-y-auto [&>*+*]:border-t [&>*+*]:border-line" data-stop-all-rows>
      {#each rows as row (row.key)}
        <ItemRow size="compact" mark={row.mark} title={row.title} mono={row.mono} value={row.place} />
      {/each}
    </div>
  </CardList>
  {#if refused}
    <p class="text-label wrap-anywhere text-error" role="alert" data-stop-all-failed>
      {t('agents.stopAll.failed', {
        failed: refused.failed,
        total: refused.failed + refused.sent,
        reason: refused.error?.message ?? '',
      })}
    </p>
  {/if}
  {#snippet actions()}
    <Button variant="ghost" data-safe disabled={busy} onclick={onclose}>{t('ui.cancel')}</Button>
    <Button variant="softDanger" {busy} onclick={stop} data-stop-all-confirm>
      {busy ? t('agents.stopAll.stopping') : t('agents.stopAll')}
    </Button>
  {/snippet}
</Dialog>
