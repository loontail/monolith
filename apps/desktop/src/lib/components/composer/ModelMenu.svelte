<script lang="ts">
  // The model plate and its menu: "Opus 5.5 · Medium", the model with its effort level, since the
  // levels are the model's. The menu lists the account's catalog, one row per model with the
  // catalog's own description, the account's default marked "Default"; under it, with `onpickEffort`,
  // the effort switch: Default and the levels, those the model does not have faded, and a line on
  // what the one under the pointer does. A model with levels picked there leaves the menu open, the
  // switch now with that model's levels; one without them closes it. While a pick of the chat is on
  // its way the other models and the switch wait, faded, and say so. Only the models scroll: the
  // switch and its line stay in view. The plate writes no level for Default: "Opus 5.5"
  // alone is the model's own level. It says the level the CLI applies; a pick it caps says so in its
  // tooltip ("High, capped"). The catalog is the CLI's (`initialize.models`), never a fixed list. A
  // pick on its way shows a spinner; a refused one leaves the plate on what runs. A pick that applies
  // with the next message leaves a dot.
  import { Menu, Plate, Tip } from '$lib/components/ui';
  import { EFFORT_HINT, EFFORT_LABEL, EFFORTS } from '$lib/chat/composer';
  import {
    billsCredits,
    defaultModel,
    effortLevels,
    findModel,
    modelLabel,
    modelName,
    modelTitle,
    reportedLabel,
  } from '$lib/chat/models';
  import { effortGap } from '$lib/chat/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { EffectiveSettings, Effort, ModelInfo } from '$lib/runtime/types';
  import { besideField, composerWidth, NARROW } from './width';

  let {
    catalog,
    model,
    reported = null,
    running = null,
    pending = false,
    waiting = false,
    later = false,
    loading = false,
    failed = null,
    disabled = false,
    side = 'top',
    effort = null,
    ultracode = false,
    effective = null,
    onpick,
    onpickEffort,
    onretry,
  }: {
    /** The account's catalog as its CLI last reported it. */
    catalog: readonly ModelInfo[];
    /** The chosen value; null is the account's default. */
    model: string | null;
    /** What the CLI reported, also from an earlier run. */
    reported?: string | null;
    /** What the running CLI runs now: the plate names it. */
    running?: string | null;
    /** A pick of this plate is on its way to the CLI. */
    pending?: boolean;
    /** A pick or another action of the chat is on its way: no pick is taken until it is over. */
    waiting?: boolean;
    /** The pick applies with the next message. */
    later?: boolean;
    /** The catalog is being read. */
    loading?: boolean;
    /** Why the catalog could not be read. */
    failed?: string | null;
    disabled?: boolean;
    side?: 'top' | 'bottom';
    /** The picked level; null is the model's own. */
    effort?: Effort | null;
    /** Ultracode is on: a level the CLI reports as `ultracode` is no cap of the pick. */
    ultracode?: boolean;
    /** What the CLI reports it applies. */
    effective?: EffectiveSettings | null;
    /** True: the pick asks first (a dialog), and the menu closes for it. */
    onpick: (model: string | null) => unknown;
    /** A level, picked under the models; without it the menu has no effort. */
    onpickEffort?: (effort: Effort | null) => void;
    onretry: () => void;
  } = $props();

  const t = i18n.t;
  /**
   * The menu opens over the composer's field or under the plate, at the plate's left: whichever side
   * it takes where the other has no room, it leaves the field clear.
   */
  const beside = besideField();
  let plate = $state<HTMLButtonElement | null>(null);
  let over = $derived(beside(plate));
  let open = $state(false);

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
  /** A model the catalog does not list yet (no chat of the account ran): the one that is known. */
  let known = $derived(rows.length === 0 ? (model ?? reported) : null);
  /** Without a catalog the account's default is a row of its own. */
  const DEFAULT_ROW = 'model.default';
  let value = $derived(picked?.value ?? (model === null && rows.length === 0 ? DEFAULT_ROW : (known ?? '')));

  function pick(next: string): void {
    if (onpick(next === DEFAULT_ROW || next === fallback?.value ? null : next) === true) open = false;
  }

  /** While a pick is on its way the CLI takes no other: the rows say so and refuse. */
  let wait = $derived(waiting ? t('effort.wait') : undefined);

  // ---- The effort ----

  const DEFAULT = 'default';
  type Level = Effort | typeof DEFAULT;
  /** The model whose levels count: the chosen one's row, else the one the CLI reported. */
  let info = $derived(findModel(catalog, model, reported));
  let levels = $derived(effortLevels(info));
  let withEffort = $derived(onpickEffort !== undefined && levels.length > 0);
  let applied = $derived(effective?.effort && effective.effort !== 'ultracode' ? effective.effort : null);
  /** The level the plate writes: what the CLI applies of a picked level; none for Default. */
  let shown = $derived(withEffort && effort !== null ? (applied ?? effort) : null);
  let level = $derived(shown ? t(EFFORT_LABEL[shown]) : '');
  let gap = $derived(withEffort ? effortGap(effort, ultracode, effective ?? null) : null);
  let whole = $derived(level ? `${label} · ${level}` : label);

  const width = composerWidth();
  /** A narrow row drops the level: the tooltip says it. */
  let narrow = $derived(width() < NARROW.level);
  let cut = $state(false);
  let tip = $derived(
    later
      ? t('composer.later')
      : gap?.kind === 'capped' && effort
        ? t('effort.capped', { level: t(EFFORT_LABEL[effort]) })
        : (narrow && level) || cut
          ? whole
          : '',
  );

  /** The levels a model does not have stay in the switch, faded, with the reason. */
  let segments = $derived<{ value: Level; label: string; why?: string }[]>([
    { value: DEFAULT as Level, label: t('effort.default') },
    ...EFFORTS.map((e) => ({
      value: e as Level,
      label: t(EFFORT_LABEL[e]),
      why: levels.includes(e) ? undefined : t('effort.notFor', { model: info ? modelTitle(info) : label }),
    })),
  ]);

  function hint(value: Level): string {
    const name = value === DEFAULT ? t('effort.default') : t(EFFORT_LABEL[value]);
    const off = segments.find((s) => s.value === value)?.why;
    const what = off ?? t(value === DEFAULT ? 'effort.default.hint' : EFFORT_HINT[value]);
    return t('effort.hintLine', { level: name, hint: what });
  }

  /** A pick of `row` leaves the menu open: the switch stays under the models, with its levels. */
  function stays(row: ModelInfo | null): boolean {
    return withEffort && effortLevels(row).length > 0;
  }

  /** "Quick, simple tasks · effort up to High": a model that stops short of the top level. */
  function detailOf(row: ModelInfo): string | undefined {
    const top = onpickEffort ? effortLevels(row).at(-1) : undefined;
    const upTo =
      top && top !== EFFORTS.at(-1) ? t('model.effortUpTo', { level: t(EFFORT_LABEL[top]) }) : null;
    return [row.description, upTo].filter(Boolean).join(' · ') || undefined;
  }
</script>

{#snippet models()}
  <Menu.Picks {value} onchange={pick}>
    {#if rows.length === 0}
      <Menu.Pick value={DEFAULT_ROW} stay={stays(standard)} why={value === DEFAULT_ROW ? undefined : wait}>
        {t('model.default')}
      </Menu.Pick>
    {/if}
    {#each rows as row (row.value)}
      {@const credits = billsCredits(catalog, row)}
      <Menu.Pick
        value={row.value}
        detail={credits ? t('model.credits') : detailOf(row)}
        tone={credits ? 'attention' : 'muted'}
        stay={stays(row)}
        why={value === row.value ? undefined : wait}
      >
        {modelTitle(row)}{#if row === standard && rows.length > 1}<span class="ml-2 text-faint">
            {t('model.isDefault')}
          </span>{/if}
      </Menu.Pick>
    {/each}
    {#if known}
      <Menu.Pick
        value={known}
        stay={stays(findModel(catalog, known))}
        why={value === known ? undefined : wait}
      >
        {modelName(known) ?? known}
      </Menu.Pick>
    {/if}
  </Menu.Picks>
{/snippet}

<Menu.Root kind="pick" bind:open>
  <Menu.Trigger {disabled}>
    {#snippet child({ props })}
      <Tip text={tip}>
        {#snippet children({ props: tipProps })}
          <Plate
            {...props}
            {...tipProps}
            bind:ref={plate}
            bind:cut
            chevron
            detail={narrow ? undefined : level || undefined}
            {later}
            busy={pending}
            class="max-w-[260px] shrink"
            aria-label={t('model.chip', { model: whole })}
            data-chip="model"
            data-measure="model-chip"
          >
            {label}
          </Plate>
        {/snippet}
      </Tip>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content
    width={withEffort ? 360 : 300}
    {over}
    {side}
    offset={6}
    align="start"
    maxPicks={withEffort ? undefined : 8}
    label={t('model.label')}
    class={withEffort ? 'flex flex-col overflow-y-hidden' : undefined}
  >
    {#if rows.length === 0 && loading}
      <Menu.Loading />
    {:else if rows.length === 0 && failed}
      <Menu.Failed text={failed} {onretry} />
    {:else if withEffort}
      <Menu.Label>{t('model.label')}</Menu.Label>
      <!-- Only the models scroll; the switch under them stays in view. -->
      <div class="-mx-1.5 min-h-0 overflow-y-auto px-1.5" data-menu-scroll>{@render models()}</div>
    {:else}
      {@render models()}
    {/if}
    {#if withEffort && onpickEffort}
      {@const pickEffort = onpickEffort}
      <Menu.Divider />
      <Menu.Label>
        <span class="flex items-baseline justify-between gap-2">
          <span>{t('effort.label')}</span><span>{t('effort.about')}</span>
        </span>
      </Menu.Label>
      <Menu.Segments
        value={(effort ?? DEFAULT) as Level}
        items={segments}
        {hint}
        why={waiting ? t('effort.wait') : undefined}
        onchange={(next) => pickEffort(next === DEFAULT ? null : next)}
      />
    {/if}
  </Menu.Content>
</Menu.Root>
