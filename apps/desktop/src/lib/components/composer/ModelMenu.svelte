<script lang="ts">
  // The plate of how the model answers, and its one menu: "Opus 5.5 · Extra high · Ultracode", the
  // model with its effort level and Ultracode, since the levels are the model's and Ultracode needs
  // one of them. The menu lists the account's catalog, one row per model: the newest of each family,
  // and under "More models" the earlier versions (open at once where one of them is picked). A row
  // has two lines: the model's name, after it the account's default saying "Default" and what limits
  // the model ("Uses credits", "up to High"), and under it the catalog's own description. Under
  // them, with `onpickEffort`, the effort switch: Default and the levels, those the model does not have
  // faded, each saying what it does in its tooltip; under that, with `onpickUltracode`, Ultracode's
  // switch and what it does. A model with levels picked there leaves the menu open, the
  // switch now with that model's levels; one without them closes it. While a pick of the chat is on
  // its way the plate, the other models, the effort and Ultracode wait, faded, and say so; the plate
  // keeps the focus the closing menu gives it, and opens nothing until the pick is over. Only the
  // models scroll: what is under them stays in view. The plate writes no level for Default:
  // "Opus 5.5" alone is the model's own level. It says the level the CLI applies; a pick it caps
  // says so in its tooltip ("High, capped"). The catalog is the CLI's (`initialize.models`), never a
  // fixed list; opened before any chat of the account named it, the menu asks for it (`onload`) and
  // loads. A pick on its way shows a spinner; a refused one leaves the plate on what runs. A pick
  // that applies with the next message leaves a dot.
  //
  // Ultracode is no level: the levels leave it as it is. It needs a model that takes Extra high and
  // the Workflow tool; what the running CLI says about its model decides once it said it. The plate
  // names it while it is on. Where it cannot be had its row stays, off and faded, and says why; a
  // pick of it is never shown as on there, but its switch holds a dot and a click takes the pick
  // back, so it does not come on unseen with a model that has it. A narrow row drops the level, then
  // says Ultracode's short name ("Ultra"); the tooltip says the whole.
  import { CutText, Menu, Plate, Tip } from '@monolith/design-system';
  import { ChevronDown, ChevronUp, Workflow } from '@monolith/design-system/icons';
  import { EFFORT_HINT, EFFORT_LABEL, EFFORTS } from '$lib/chat/composer';
  import {
    billsCredits,
    defaultModel,
    effortLevels,
    findModel,
    modelGenerations,
    modelLabel,
    modelName,
    modelTitle,
    reportedLabel,
    ultracodeBlock,
  } from '$lib/chat/models';
  import { effortGap } from '$lib/chat/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import type { EffectiveSettings, Effort, ModelInfo } from '$lib/runtime/types';
  import { composerWidth, NARROW } from './width';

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
    /**
     * A pick or another action of the chat is on its way: no pick is taken until it is over. The
     * plate waits too, still focusable (`disabled` is for a chat that has no runtime).
     */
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

  /** The newest model of each family, and the earlier versions. */
  let generations = $derived(modelGenerations(rows));
  /** The earlier versions are shown (behind "More models" they are not). */
  let more = $state(false);
  /** The row of "More models" among the picks: it shows or hides them and picks nothing. */
  const MORE = 'model.more';

  /** The menu opens or closes; opened without a catalog, it asks the account's CLI for one. */
  function toggled(next: boolean): void {
    // Each opening shows the earlier versions only where one of them is picked.
    if (next) more = picked !== null && generations.older.includes(picked);
    open = next;
    if (next && rows.length === 0 && !loading && failed === null) onload?.();
  }

  function pick(next: string): void {
    if (next === MORE) {
      more = !more;
      return;
    }
    if (onpick(next === DEFAULT_ROW || next === fallback?.value ? null : next) === true) open = false;
  }

  /** While a pick is on its way the CLI takes no other: the rows say so and refuse. */
  let wait = $derived(waiting ? t('composer.why.wait') : undefined);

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

  /** A level's tooltip: "High: thinks longer on each step; …" (one it lacks says why instead). */
  function hint(value: Level): string {
    const name = value === DEFAULT ? t('effort.default') : t(EFFORT_LABEL[value]);
    const what = t(value === DEFAULT ? 'effort.default.hint' : EFFORT_HINT[value]);
    return t('effort.hintLine', { level: name, hint: what });
  }

  /** A pick of `row` leaves the menu open: the switch stays under the models, with its levels. */
  function stays(row: ModelInfo | null): boolean {
    return withEffort && effortLevels(row).length > 0;
  }

  /** "up to High": a model that stops short of the top level. */
  function detailOf(row: ModelInfo): string | undefined {
    const top = onpickEffort ? effortLevels(row).at(-1) : undefined;
    return top && top !== EFFORTS.at(-1) ? t('model.effortUpTo', { level: t(EFFORT_LABEL[top]) }) : undefined;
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

{#snippet modelPick(row: ModelInfo)}
  {@const credits = billsCredits(catalog, row)}
  {@const limit = credits ? undefined : detailOf(row)}
  <Menu.Pick
    value={row.value}
    detail={row.description || undefined}
    stay={stays(row)}
    why={value === row.value ? undefined : wait}
  >
    <!-- After the name, each in its own colour: whether it is the default, and what limits it. Centred
    on the name's line and no higher than it, so every model's row is 48 high, a menu's row of two
    lines; the spaces between them are only for what reads the row's words, the gap sets them apart. -->
    <span class="flex items-center gap-2.5">
      <CutText text={modelTitle(row)} tip class="min-w-0" />
      {#if row === standard && rows.length > 1}
        <span class="shrink-0 text-label leading-none text-muted">{t('model.isDefault')}</span>
      {/if}
      {#if credits}
        <span class="shrink-0 text-label leading-none text-attention">{t('model.credits')}</span>
      {:else if limit}
        <span class="shrink-0 text-label leading-none text-muted">{limit}</span>
      {/if}
    </span>
  </Menu.Pick>
{/snippet}

{#snippet chevron()}
  <span class="flex justify-end">
    {#if more}<ChevronUp size={14} />{:else}<ChevronDown size={14} />{/if}
  </span>
{/snippet}

{#snippet models()}
  <Menu.Picks {value} onchange={pick}>
    {#if rows.length === 0}
      <Menu.Pick value={DEFAULT_ROW} stay={stays(standard)} why={value === DEFAULT_ROW ? undefined : wait}>
        {t('model.default')}
      </Menu.Pick>
    {/if}
    {#each generations.latest as row (row.value)}
      {@render modelPick(row)}
    {/each}
    {#if generations.older.length > 0}
      <!-- Never the current one: it shows the earlier versions under it, or hides them. -->
      <Menu.Pick value={MORE} stay beside detail={chevron}>
        <span class="text-muted">{t(more ? 'model.fewer' : 'model.more')}</span>
      </Menu.Pick>
      {#if more}
        {#each generations.older as row (row.value)}
          {@render modelPick(row)}
        {/each}
      {/if}
    {/if}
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

{#snippet effortSwitch(pickEffort: (effort: Effort | null) => void)}
  <Menu.Label>{t('effort.label')}</Menu.Label>
  <Menu.Segments
    value={(effort ?? DEFAULT) as Level}
    items={segments}
    {hint}
    why={wait}
    onchange={(next) => pickEffort(next === DEFAULT ? null : next)}
  />
{/snippet}

{#snippet ultracodeSwitch(pickUltracode: (on: boolean) => void)}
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
{/snippet}

<Menu.Root kind="pick" bind:open={() => open, toggled}>
  <Menu.Trigger {disabled}>
    {#snippet child({ props })}
      <Tip text={tip}>
        {#snippet children({ props: tipProps })}
          <Plate
            {...props}
            {...tipProps}
            bind:cut
            chevron
            detail={details}
            {later}
            busy={pending}
            why={wait}
            class="max-w-pick-lg shrink"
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
  <!-- Over its plate, its left at the plate's: a dropdown that opens up (down where that has no room). -->
  <Menu.Content
    width={under ? 390 : POP_WIDTH.md}
    side="top"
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
      <Menu.Scroll>{@render models()}</Menu.Scroll>
    {:else}
      {@render models()}
    {/if}
    {#if under && withEffort && onpickEffort}
      <Menu.Divider />
      {@render effortSwitch(onpickEffort)}
    {/if}
    {#if under && onpickUltracode}
      <Menu.Divider />
      {@render ultracodeSwitch(onpickUltracode)}
    {/if}
  </Menu.Content>
</Menu.Root>
