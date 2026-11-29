<script lang="ts">
  // The plate of how the model answers, and its one menu: "Opus 5.5 · Extra high · Ultracode", the
  // model with its effort level and Ultracode, since the levels are the model's and Ultracode needs
  // one of them. The menu lists the account's catalog, one row per model with the catalog's own
  // description beside its name, the account's default marked "Default"; under it, with
  // `onpickEffort`, the effort switch: Default and the levels, those the model does not have faded,
  // and a line on what the one under the pointer does; under that, with `onpickUltracode`,
  // Ultracode's switch and what it does. A model with levels picked there leaves the menu open, the
  // switch now with that model's levels; one without them closes it. While a pick of the chat is on
  // its way the other models, the effort and Ultracode wait, faded, and say so. Only the models
  // scroll: what is under them stays in view. The plate writes no level for Default: "Opus 5.5"
  // alone is the model's own level. It says the level the CLI applies; a pick it caps says so in its
  // tooltip ("High, capped"). The catalog is the CLI's (`initialize.models`), never a fixed list;
  // opened before any chat of the account named it, the menu asks for it (`onload`) and loads. A
  // pick on its way shows a spinner; a refused one leaves the plate on what runs. A pick that applies
  // with the next message leaves a dot.
  //
  // Ultracode is no level: the levels leave it as it is. It needs a model that takes Extra high and
  // the Workflow tool; what the running CLI says about its model decides once it said it. The plate
  // names it while it is on. Where it cannot be had its row stays, off and faded, and says why; a
  // pick of it is never shown as on there, but its switch holds a dot and a click takes the pick
  // back, so it does not come on unseen with a model that has it. A narrow row drops the level, then
  // says Ultracode's short name ("Ultra"); the tooltip says the whole.
  import { Menu, Plate, Tip } from '$lib/components/ui';
  import { Workflow } from '$lib/components/ui/icons';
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
    ultracodeBlock,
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
    effort = null,
    ultracode = false,
    effective = null,
    tools = null,
    ultracodePending = false,
    onpick,
    onpickEffort,
    onpickUltracode,
    onretry,
    onload,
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
    /** The picked level; null is the model's own. */
    effort?: Effort | null;
    /** Ultracode is picked: a level the CLI reports as `ultracode` is no cap of the pick. */
    ultracode?: boolean;
    /** What the CLI reports it applies. */
    effective?: EffectiveSettings | null;
    /** The running CLI's tools (Ultracode needs workflows); null before it said. */
    tools?: readonly string[] | null;
    /** A pick of Ultracode is on its way: its row has the spinner. */
    ultracodePending?: boolean;
    /** True: the pick asks first (a dialog), and the menu closes for it. */
    onpick: (model: string | null) => unknown;
    /** A level, picked under the models; without it the menu has no effort. */
    onpickEffort?: (effort: Effort | null) => void;
    /** Ultracode on or off, the level unchanged; without it the menu has no Ultracode. */
    onpickUltracode?: (on: boolean) => void;
    onretry: () => void;
    /** No catalog is known (no chat of the account ran): the user's open of the menu asks for it. */
    onload?: () => void;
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
  /** The catalog is not there yet, or could not be read: the menu says that alone. */
  let unlisted = $derived(rows.length === 0 && (loading || failed !== null));

  /** The menu opens or closes; opened without a catalog, it asks the account's CLI for one. */
  function toggled(next: boolean): void {
    open = next;
    if (next && rows.length === 0 && !loading && failed === null) onload?.();
  }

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

  /** "Quick, simple tasks · up to High": a model that stops short of the top level. */
  function detailOf(row: ModelInfo): string | undefined {
    const top = onpickEffort ? effortLevels(row).at(-1) : undefined;
    const upTo =
      top && top !== EFFORTS.at(-1) ? t('model.effortUpTo', { level: t(EFFORT_LABEL[top]) }) : null;
    return [row.description, upTo].filter(Boolean).join(' · ') || undefined;
  }

  // ---- Ultracode ----

  let withUltracode = $derived(onpickUltracode !== undefined);
  // What the running CLI says counts for the model it runs, not for a pick on its way.
  let block = $derived(
    ultracodeBlock(info, tools, ultracodePending ? null : (effective?.ultracodeAvailable ?? null)),
  );
  /** Picked on, where it cannot be on: off, and a click takes the pick back. */
  let held = $derived(ultracode && block !== null);
  let ultracodeOn = $derived(withUltracode && ultracode && block === null);
  let ultracodeWhy = $derived(
    block !== null && !held
      ? t(block === 'unknownModel' ? 'effort.ultracode.unknown' : 'effort.ultracode.off')
      : ultracodePending
        ? undefined
        : wait,
  );
  let ultracodeTip = $derived(
    held ? t(block === 'unknownModel' ? 'effort.ultracode.heldUnknown' : 'effort.ultracode.held') : undefined,
  );
  let ultracodeAbout = $derived(
    `${t('effort.ultracode.hint')} · ${t('effort.ultracode.needs', { level: t('effort.xhigh') })}`,
  );

  // ---- The plate ----

  /** What stands under the models: they scroll alone, in the wide menu. */
  let under = $derived(!unlisted && (withEffort || withUltracode));
  let whole = $derived([label, level, ultracodeOn ? t('effort.ultracode') : ''].filter(Boolean).join(' · '));

  const width = composerWidth();
  /** A narrow row drops the level, a narrower one says Ultracode short: the tooltip says them. */
  let narrow = $derived(width() < NARROW.level);
  let compact = $derived(width() < NARROW.ultracode);
  let details = $derived(
    [
      narrow ? '' : level,
      ultracodeOn ? t(compact ? 'effort.ultracode.short' : 'effort.ultracode') : '',
    ].filter(Boolean),
  );
  let cut = $state(false);
  let tip = $derived(
    later
      ? t('composer.later')
      : gap?.kind === 'capped' && effort
        ? t('effort.capped', { level: t(EFFORT_LABEL[effort]) })
        : (narrow && level) || (compact && ultracodeOn) || cut
          ? whole
          : '',
  );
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
        beside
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

<Menu.Root kind="pick" bind:open={() => open, toggled}>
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
            detail={details}
            {later}
            busy={pending}
            class="max-w-[300px] shrink"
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
    width={under ? 390 : 300}
    {over}
    side="top"
    offset={6}
    align="start"
    maxPicks={under ? undefined : 8}
    label={t('model.label')}
    class={under ? 'flex flex-col overflow-y-hidden' : undefined}
  >
    {#if rows.length === 0 && loading}
      <Menu.Loading />
    {:else if rows.length === 0 && failed}
      <Menu.Failed text={failed} {onretry} />
    {:else if under}
      <Menu.Label>{t('model.label')}</Menu.Label>
      <!-- Only the models scroll; what is under them stays in view. -->
      <div class="-mx-1.5 min-h-0 overflow-y-auto px-1.5" data-menu-scroll>{@render models()}</div>
    {:else}
      {@render models()}
    {/if}
    {#if under && withEffort && onpickEffort}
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
        why={wait}
        onchange={(next) => pickEffort(next === DEFAULT ? null : next)}
      />
    {/if}
    {#if under && onpickUltracode}
      {@const pickUltracode = onpickUltracode}
      <Menu.Divider />
      <Menu.Toggle
        look="switch"
        icon={Workflow}
        checked={ultracodeOn}
        {held}
        detail={ultracodeAbout}
        why={ultracodeWhy}
        tip={ultracodeTip}
        busy={ultracodePending}
        onchange={() => pickUltracode(!ultracode)}
      >
        {t('effort.ultracode')}
      </Menu.Toggle>
    {/if}
  </Menu.Content>
</Menu.Root>
