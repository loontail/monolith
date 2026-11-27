<script lang="ts">
  // An account's plan limits, in Settings (docs/design/redesign/accounts-settings.md 2.5): one row per
  // window the CLI reported. "Check" asks on the click; while nothing was reported, or the figures are
  // old, it is the way to them. Limits only inform (hard constraint 5).
  import { untrack } from 'svelte';
  import { lastSeen, LOW, windowRows } from '$lib/accounts/limits';
  import { PROGRAM } from '$lib/accounts/names';
  import { Button, CardList, ProgressBar, SettingRow, Skeleton, Spinner } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId } from '$lib/runtime/types';
  import { limits } from '$lib/stores';
  import Late from '../settings/Late.svelte';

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
  let seen = $derived(record ? lastSeen(record, limits.now, t) : null);
  let checking = $derived(limits.checking.has(id));
  let failed = $derived(limits.checkFailed.get(id) ?? (rows.length === 0 ? limits.failed : null));
  let unreported = $derived(failed?.code === 'usageUnavailable');

  function check(): void {
    if (limits.failed && rows.length === 0 && !limits.checkFailed.has(id)) void limits.load();
    else void limits.check(id);
  }
</script>

{#snippet ask(variant: 'quiet' | 'ghost', label: string)}
  {#if checking}
    <Spinner />
  {:else}
    <Button {variant} size="sm" onclick={check} data-limits-check>{label}</Button>
  {/if}
{/snippet}

<CardList
  label={t('account.card.limits')}
  labelTone="plain"
  density="settings"
  data-settings-group="limits"
  data-setting-row="limits"
  data-limits={rows.length}
>
  {#if !limits.loaded}
    <Late>
      <div class="px-3.5 py-3"><Skeleton lines={2} label={t('ui.loading')} /></div>
    </Late>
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
        <span class="w-[42px] shrink-0 text-right tabular-nums">{row.value}</span>
      </SettingRow>
    {/each}
    {#if unreported}
      <!-- The CLI said it has none to give: asking again would say the same. -->
      <SettingRow label={t('limit.notReported', { program: PROGRAM })} data-limits-unreported />
    {:else if failed}
      <SettingRow label={t('limit.failed', { reason: failed.message })} tone="error" data-limits-failed>
        {@render ask('ghost', t('ui.tryAgain'))}
      </SettingRow>
    {:else if rows.length === 0}
      <SettingRow label={t('limit.none')} data-limits-none>
        {@render ask('quiet', t('limit.check'))}
      </SettingRow>
    {:else if seen !== null}
      <SettingRow label={seen} data-limits-seen>{@render ask('ghost', t('limit.check'))}</SettingRow>
    {/if}
  {/if}
</CardList>
