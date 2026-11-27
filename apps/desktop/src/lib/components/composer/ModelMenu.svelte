<script lang="ts">
  // The model chip and its menu (docs/design/redesign/chat.md 2.10): one row per model of the
  // account's catalog with the catalog's own description, the account's default marked "Default".
  // The catalog is the CLI's (`initialize.models`), never a fixed list. A pick on its way shows a
  // spinner on the chip; a refused one leaves the chip on what runs.
  import { Button, Menu, Tip } from '$lib/components/ui';
  import { Sparkle } from '$lib/components/ui/icons';
  import {
    billsCredits,
    defaultModel,
    findModel,
    modelLabel,
    modelName,
    modelTitle,
    reportedLabel,
  } from '$lib/chat/models';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ModelInfo } from '$lib/runtime/types';
  import { Cut } from './cut.svelte';
  import { composerWidth, NARROW } from './width';

  let {
    catalog,
    model,
    reported = null,
    running = null,
    pending = false,
    later = false,
    loading = false,
    failed = null,
    disabled = false,
    side = 'top',
    onpick,
    onretry,
  }: {
    /** The account's catalog as its CLI last reported it. */
    catalog: readonly ModelInfo[];
    /** The chosen value; null is the account's default. */
    model: string | null;
    /** What the CLI reported, also from an earlier run. */
    reported?: string | null;
    /** What the running CLI runs now: the chip names it. */
    running?: string | null;
    /** A pick is on its way to the CLI. */
    pending?: boolean;
    /** The pick applies with the next message. */
    later?: boolean;
    /** The catalog is being read. */
    loading?: boolean;
    /** Why the catalog could not be read. */
    failed?: string | null;
    disabled?: boolean;
    side?: 'top' | 'bottom';
    onpick: (model: string | null) => void;
    onretry: () => void;
  } = $props();

  const t = i18n.t;

  /** The models, without the catalog's "default" row: the model it stands for says "Default". */
  let rows = $derived(catalog.length > 1 ? catalog.filter((m) => m.value !== 'default') : catalog);
  let fallback = $derived(defaultModel(catalog));
  /** The row of the account's default model. */
  let standard = $derived(
    fallback
      ? (rows.find((m) => m !== fallback && m.resolvedModel === fallback.resolvedModel) ?? fallback)
      : null,
  );
  /** The row that is picked: the chosen one, or the default's. */
  let picked = $derived(model === null ? standard : findModel(catalog, model));
  let label = $derived(
    running ? reportedLabel(catalog, running) : (modelLabel(catalog, model, reported) ?? t('model.default')),
  );
  const width = composerWidth();
  /** The chip shows its icon only, or less of its name than it has: its name is in its tooltip. */
  let narrow = $derived(width() < NARROW.model);
  const cut = new Cut();
  /** A model the catalog does not list yet (no chat of the account ran): the one that is known. */
  let known = $derived(rows.length === 0 ? (model ?? reported) : null);
  /** Without a catalog the account's default is a row of its own. */
  const DEFAULT_ROW = 'model.default';
  let value = $derived(picked?.value ?? (model === null && rows.length === 0 ? DEFAULT_ROW : (known ?? '')));

  function pick(next: string): void {
    onpick(next === DEFAULT_ROW || next === fallback?.value ? null : next);
  }
</script>

<Menu.Root kind="pick">
  <Menu.Trigger {disabled}>
    {#snippet child({ props })}
      <Tip text={later ? t('composer.later') : narrow || cut.value ? label : ''}>
        {#snippet children({ props: tip })}
          <Button
            {...props}
            {...tip}
            variant="ghost"
            size="chip"
            icon={Sparkle}
            chevron
            busy={pending}
            class="max-w-[200px] min-w-0 shrink @max-[440px]/composer:shrink-0"
            aria-label={t('model.chip', { model: label })}
            data-chip="model"
            data-measure="model-chip"
          >
            <span class="min-w-0 truncate @max-[440px]/composer:sr-only" {@attach cut.attach}>{label}</span>
          </Button>
        {/snippet}
      </Tip>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content width={300} {side} align="start" maxPicks={8} label={t('model.label')}>
    {#if rows.length === 0 && loading}
      <Menu.Loading />
    {:else if rows.length === 0 && failed}
      <Menu.Failed text={failed} {onretry} />
    {:else}
      <Menu.Picks {value} onchange={pick}>
        {#if rows.length === 0}
          <Menu.Pick value={DEFAULT_ROW}>{t('model.default')}</Menu.Pick>
        {/if}
        {#each rows as row (row.value)}
          {@const credits = billsCredits(catalog, row)}
          <Menu.Pick
            value={row.value}
            detail={credits ? t('model.credits') : (row.description ?? undefined)}
            tone={credits ? 'attention' : 'muted'}
          >
            {modelTitle(row)}{#if row === standard && rows.length > 1}<span class="ml-2 text-faint">
                {t('model.isDefault')}
              </span>{/if}
          </Menu.Pick>
        {/each}
        {#if known}
          <Menu.Pick value={known}>{modelName(known) ?? known}</Menu.Pick>
        {/if}
      </Menu.Picks>
    {/if}
  </Menu.Content>
</Menu.Root>
