<script lang="ts">
  // An account's plan limits, in Settings, open at
  // once: one row per window the CLI reported, each with when it resets, and over them when the
  // figures came and "Check", which asks on the click. Limits only inform (hard constraint 5).
  import { untrack } from 'svelte';
  import { LOW, updated, windowRows } from '$lib/accounts/limits';
  import { PROGRAM } from '$lib/accounts/names';
  import { Button, CardList, LoadingState, ProgressBar, SettingRow, Spinner } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId } from '$lib/runtime/types';
  import { limits } from '$lib/stores';

  let { id }: { id: ProfileId } = $props();

  const t = i18n.t;

  // Its figures are on screen; a chat of the account that runs is asked for fresh ones.
  $effect(() => {
    const account = id;
    return untrack(() => {
      void limits.refresh([account]);
      return limits.show();
    });
  });

  let record = $derived(limits.of(id));
  let rows = $derived(record ? windowRows(record, limits.now, t) : []);
  let seen = $derived(record ? updated(record, limits.now, t) : null);
  let checking = $derived(limits.checking.has(id));
  let failed = $derived(limits.checkFailed.get(id) ?? (rows.length === 0 ? limits.failed : null));
  let unreported = $derived(failed?.code === 'usageUnavailable');

  function check(): void {
    if (limits.failed && rows.length === 0 && !limits.checkFailed.has(id)) void limits.load();
    else void limits.check(id);
  }
</script>

<CardList
  label={t('account.card.limits')}
  labelTone="plain"
  density="settings"
  hint={limits.loaded && !failed ? (seen ?? undefined) : undefined}
  data-settings-group="limits"
  data-setting-row="limits"
  data-limits={rows.length}
>
  {#snippet action()}
    <!-- The CLI said it has none to give: asking again would say the same. -->
    {#if limits.loaded && !unreported}
      {#if checking}
        <!-- Where Check's words ended, on the card's edge: the slot hangs 12 px past it, as the button's padding does. -->
        <span class="grid h-control-sm w-12 items-center justify-items-end pr-3" data-limits-checking>
          <Spinner />
        </span>
      {:else}
        <Button variant="ghost" size="sm" onclick={check} data-limits-check>
          {failed ? t('ui.tryAgain') : t('limit.check')}
        </Button>
      {/if}
    {/if}
  {/snippet}
  {#if !limits.loaded}
    <LoadingState scale="row" />
  {:else}
    {#each rows as row (row.id)}
      <SettingRow
        label={row.label}
        detail={row.detail ?? undefined}
        data-limit={row.id}
        data-measure="limit-row"
      >
        <ProgressBar
          value={row.percent ?? 0}
          tone={(row.percent ?? 0) > LOW ? 'attention' : 'muted'}
          width={120}
          label={row.label}
        />
        <span class="w-11 shrink-0 text-right tabular-nums">{row.value}</span>
      </SettingRow>
    {/each}
    {#if unreported}
      <SettingRow label={t('limit.notReported', { program: PROGRAM })} data-limits-unreported />
    {:else if failed}
      <SettingRow label={t('limit.failed', { reason: failed.message })} tone="error" data-limits-failed />
    {:else if rows.length === 0}
      <SettingRow label={t('limit.none')} data-limits-none />
    {/if}
  {/if}
</CardList>
