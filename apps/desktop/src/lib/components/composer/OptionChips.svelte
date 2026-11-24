<script lang="ts">
  // Model, permission mode and effort chips (docs/design/chat-structured.md 5). The model
  // list is the CLI's own catalog (`initialize.models`), never a fixed list; the effort
  // levels, Auto mode and Ultracode follow the chosen model. Modes are Manual, Accept
  // edits, Plan and Auto; Auto is disabled with its reason where the model lacks it or
  // policy turns it off (`disableAutoMode`, docs/design/policy.md). Bypass is its own row
  // (../bypass/BypassModeItem.svelte, W3-03, W3-03b): any chat's folder, disabled with its
  // reason only under policy or for a removed worktree, set up through Monolith's dialog; the
  // chip then shows it with a red outline. A change is the user's pick; the caller applies
  // it (live where the CLI supports it, else on the next start). Honest chips (W2-07a): a
  // running chat's model chip names what its CLI reports; a pick on its way shows a spinner.
  // The "may use usage credits" note is keyed on the `fable` alias and its catalog ids
  // (L18), never on the description's wording, and there is no credits action.
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import Bot from '@lucide/svelte/icons/bot';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import CircleDollarSign from '@lucide/svelte/icons/circle-dollar-sign';
  import FilePen from '@lucide/svelte/icons/file-pen';
  import Gauge from '@lucide/svelte/icons/gauge';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import ShieldOff from '@lucide/svelte/icons/shield-off';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Workflow from '@lucide/svelte/icons/workflow';
  import type { Component } from 'svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { EFFORT_LABEL, MODE_HINT, MODE_LABEL, modeName, PERMISSION_MODES } from '$lib/chat/composer';
  import {
    autoAvailable,
    billsCredits,
    effortLevels,
    findModel,
    isChosen,
    modelLabel,
    modelName,
    modelTitle,
    plansOnSonnet,
    reportedLabel,
    ultracodeBlock,
  } from '$lib/chat/models';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { modeOff } from '$lib/policy/model';
  import { planHint, type BypassRow } from '$lib/bypass/model';
  import {
    BYPASS_MODE,
    type ChatMode,
    type EffectiveSettings,
    type Effort,
    type EffortSettings,
    type ModelInfo,
    type PermissionMode,
  } from '$lib/runtime/types';
  import type { OptionKind } from '$lib/stores/options.svelte';
  import { cn } from '$lib/utils';
  import BypassModeItem from '../bypass/BypassModeItem.svelte';

  let {
    model,
    reportedModel = null,
    runningModel = null,
    catalog,
    mode,
    effort,
    ultracode = false,
    ultracodeOff = false,
    effective = null,
    tools = null,
    disabled = false,
    compact = false,
    autoPolicy = false,
    bypass = { kind: 'off', reason: 'newChat' },
    bypassOptIn = false,
    bypassPending = false,
    pending = null,
    onModel,
    onMode,
    onEffort,
    onBypassSetup,
    onBypassOff,
  }: {
    /** The chat's chosen model (a catalog value); null is the account's default. */
    model: string | null;
    /** What the CLI reported (init event), also from an earlier run. */
    reportedModel?: string | null;
    /** The model the running CLI reports now: the chip names it (honest chips). */
    runningModel?: string | null;
    /** The CLI's model catalog (empty until a chat of the account has started). */
    catalog: readonly ModelInfo[];
    /** The chosen mode, or the one the CLI reported (shown as reported). */
    mode: string;
    effort: Effort | null;
    ultracode?: boolean;
    /** Picked, but the running model does not have it. */
    ultracodeOff?: boolean;
    /** What the CLI reports it applies (shown for "Default"). */
    effective?: EffectiveSettings | null;
    /** The tools of the running CLI (Ultracode needs Workflow); null before init. */
    tools?: readonly string[] | null;
    disabled?: boolean;
    /** Narrow: the chips show icons for mode and effort only. */
    compact?: boolean;
    /** Policy turns Auto off for this chat's account and folder (`disableAutoMode`). */
    autoPolicy?: boolean;
    /** The Bypass row (W3-03); the home composer's is disabled (a new chat has no opt-in). */
    bypass?: BypassRow;
    /** The chat is opted in to Bypass: plan mode does not block edits then. */
    bypassOptIn?: boolean;
    /** The Bypass pick waits for the restart at the next message. */
    bypassPending?: boolean;
    /** The chip whose pick is on its way to the CLI (a spinner on it). */
    pending?: OptionKind | null;
    onModel: (model: string | null) => void;
    onMode: (mode: ChatMode) => void;
    onEffort: (settings: EffortSettings) => void;
    /** "Set up…" on the Bypass row: the caller opens the dialog. */
    onBypassSetup?: () => void;
    onBypassOff?: () => void;
  } = $props();

  const t = i18n.t;
  const modeIcon: Record<PermissionMode, Component<{ class?: string }>> = {
    default: ShieldCheck,
    acceptEdits: FilePen,
    plan: ListChecks,
    auto: Bot,
  };

  let info = $derived(findModel(catalog, model, reportedModel));
  let modelText = $derived(
    runningModel
      ? reportedLabel(catalog, runningModel)
      : (modelLabel(catalog, model, reportedModel) ?? t('model.default')),
  );
  let known = $derived(PERMISSION_MODES.includes(mode as PermissionMode));
  let bypassed = $derived(mode === BYPASS_MODE);
  let ModeIcon = $derived(bypassed ? ShieldOff : known ? modeIcon[mode as PermissionMode] : ShieldCheck);
  let modeText = $derived(modeName(mode, t));
  let levels = $derived(effortLevels(info));
  let autoOk = $derived(autoAvailable(info));
  // What the running CLI says counts for the model it runs, not for a pick on its way.
  let block = $derived(
    ultracodeBlock(info, tools, pending === 'model' ? null : (effective?.ultracodeAvailable ?? null)),
  );
  let ultracodeOn = $derived(ultracode && !ultracodeOff);
  let ultracodeText = $derived(t(ultracodeOff ? 'effort.ultracode.off' : 'effort.ultracode'));
  /** A chosen model the catalog does not list (an id typed elsewhere, or a stale choice). */
  let extra = $derived(model !== null && !findModel(catalog, model) ? model : null);

  const levelLabel = (level: Effort | 'ultracode'): string =>
    t(EFFORT_LABEL[level === 'ultracode' ? 'xhigh' : level]);
  let effortText = $derived.by(() => {
    if (effort) return levelLabel(effort);
    if (effective?.effort) return levelLabel(effective.effort);
    return t('effort.label');
  });
  let defaultText = $derived(
    effective?.effort ? t('effort.defaultIs', { level: levelLabel(effective.effort) }) : t('effort.default'),
  );
  const ULTRACODE_BLOCK: Record<NonNullable<typeof block>, MessageKey> = {
    unknownModel: 'effort.ultracode.unknown',
    model: 'effort.ultracode.noModel',
    workflows: 'effort.ultracode.noWorkflows',
    unavailable: 'effort.ultracode.unavailable',
  };

  function chosen(m: ModelInfo): boolean {
    if (model === null) return m.value === 'default';
    return isChosen(catalog, m, model);
  }

  function capabilities(m: ModelInfo): string {
    const parts: string[] = [];
    const n = effortLevels(m).length;
    if (n > 0) parts.push(t('model.cap.levels', { count: n }));
    if (m.supportsAutoMode) parts.push(t('model.cap.auto'));
    return parts.join(' · ');
  }

  const chip =
    'flex h-8 max-w-[220px] min-w-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground disabled:pointer-events-none disabled:opacity-40';
  const checkItem =
    'group/dropdown-menu-item relative flex h-auto min-h-8 cursor-default items-start gap-2.5 rounded-md px-2 py-2 text-[13px] text-body outline-hidden select-none data-highlighted:bg-hover data-highlighted:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50';
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger {disabled}>
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        class={chip}
        aria-label={`${t('model.label')}: ${modelText}`}
        aria-busy={pending === 'model'}
        data-pending={pending === 'model' ? '' : undefined}
      >
        <Sparkles class="size-3.5 shrink-0" />
        <span class="truncate @max-[540px]/composer:sr-only">{modelText}</span>
        {@render state('model')}
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="top" align="start" class="w-80" data-model-menu>
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading class="flex items-center justify-between">
        <span>{t('model.label')}</span>
        {#if catalog.length > 0}
          <span class="text-[10.5px] tracking-normal normal-case text-faint">{t('model.fromCli')}</span>
        {/if}
      </DropdownMenu.GroupHeading>
      {#if catalog.length === 0}
        <DropdownMenu.Item onSelect={() => onModel(null)}>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate">{t('model.default')}</span>
            <span class="truncate text-[11.5px] text-muted-foreground">
              {reportedModel ? modelName(reportedModel) : t('model.defaultHint')}
            </span>
          </span>
          {#if model === null}<Check class="text-foreground" />{/if}
        </DropdownMenu.Item>
      {:else}
        {#each catalog as m (m.value)}
          {@const credits = billsCredits(catalog, m)}
          {@const caps = capabilities(m)}
          <DropdownMenu.Item
            class="h-auto items-start py-2"
            data-model={m.value}
            onSelect={() => onModel(m.value === 'default' ? null : m.value)}
          >
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="flex items-center gap-2">
                <span class="truncate text-foreground">{modelTitle(m)}</span>
                {#if credits}
                  <span
                    class="inline-flex shrink-0 items-center gap-1 rounded-full border border-state-attention/40 px-1.5 text-[10.5px] leading-4 text-state-attention"
                    title={t('model.creditsTitle')}
                  >
                    <CircleDollarSign class="size-3 text-state-attention" />{t('model.credits')}
                  </span>
                {/if}
              </span>
              {#if m.description}
                <span class="text-[11.5px] leading-4 text-muted-foreground">{m.description}</span>
              {/if}
              {#if caps}
                <span class="text-[11px] leading-4 text-faint">{caps}</span>
              {/if}
            </span>
            {#if chosen(m)}<Check class="mt-0.5 text-foreground" />{/if}
          </DropdownMenu.Item>
        {/each}
      {/if}
      {#if extra}
        <DropdownMenu.Item onSelect={() => onModel(extra)}>
          <span class="flex-1 truncate">{modelName(extra)}</span>
          <Check class="text-foreground" />
        </DropdownMenu.Item>
      {/if}
      {#if catalog.length === 0}
        <p class="px-2 pt-1 pb-1.5 text-[11.5px] leading-4 text-faint">{t('model.catalogEmpty')}</p>
      {/if}
    </DropdownMenu.Group>
  </DropdownMenu.Content>
</DropdownMenu.Root>

{#snippet state(kind: OptionKind)}
  {#if pending === kind}
    <LoaderCircle class="size-3 shrink-0 animate-spin" aria-hidden="true" />
    <span class="sr-only">{t('composer.pending')}</span>
  {:else}
    <ChevronDown class="size-3 shrink-0 opacity-60" />
  {/if}
{/snippet}

<DropdownMenu.Root>
  <DropdownMenu.Trigger {disabled}>
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        class={cn(
          chip,
          mode !== 'default' && 'text-foreground',
          bypassed && 'border border-state-error/70 hover:border-state-error',
        )}
        aria-label={`${t('mode.label')}: ${modeText}`}
        data-mode-chip={bypassed ? 'bypass' : undefined}
        aria-busy={pending === 'mode'}
        data-pending={pending === 'mode' ? '' : undefined}
      >
        <ModeIcon class={cn('size-3.5 shrink-0', bypassed && 'text-state-error')} />
        <span class={cn('truncate @max-[620px]/composer:sr-only', compact && 'sr-only')}>{modeText}</span>
        {@render state('mode')}
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="top" align="start" class="w-80" data-mode-menu>
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>{t('mode.label')}</DropdownMenu.GroupHeading>
      {#each PERMISSION_MODES as m (m)}
        {@const Icon = modeIcon[m]}
        {@const why = modeOff(m, { autoPolicy, autoSupported: autoOk })}
        <DropdownMenu.Item
          class="h-auto items-start py-2"
          disabled={why !== null}
          data-mode={m}
          data-off={why ?? undefined}
          onSelect={() => onMode(m)}
        >
          <Icon class="mt-0.5" />
          <span class="flex min-w-0 flex-1 flex-col">
            <span>{t(MODE_LABEL[m])}</span>
            <span class="text-[11.5px] leading-4 text-muted-foreground">
              {#if why === 'policy'}
                {t('policy.mode.autoOff')}
              {:else if why === 'model'}
                {info ? t('mode.auto.unavailable', { model: modelTitle(info) }) : t('mode.auto.unknown')}
              {:else}
                {t(m === 'plan' ? planHint(bypassOptIn) : MODE_HINT[m])}
                {#if m === 'plan' && plansOnSonnet(info, runningModel)}{t('mode.plan.otherModel')}{/if}
              {/if}
            </span>
          </span>
          {#if m === mode}<Check class="mt-0.5 text-foreground" />{/if}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Group>
    <DropdownMenu.Separator />
    <!-- Brief 3.7: bypass only per chat, opt-in, never a default, where policy allows. -->
    <BypassModeItem
      row={bypass}
      active={bypassed}
      pending={bypassPending}
      onPick={() => onMode(BYPASS_MODE)}
      onSetup={onBypassSetup}
      onTurnOff={onBypassOff}
    />
  </DropdownMenu.Content>
</DropdownMenu.Root>

<DropdownMenu.Root>
  <DropdownMenu.Trigger {disabled}>
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        class={cn(chip, (effort || ultracode) && 'text-foreground')}
        aria-label={`${t('effort.label')}: ${effort ? levelLabel(effort) : defaultText}${ultracode ? ` · ${ultracodeText}` : ''}`}
        aria-busy={pending === 'effort'}
        data-pending={pending === 'effort' ? '' : undefined}
      >
        {#if ultracodeOn}<Workflow class="size-3.5 shrink-0" />{:else}<Gauge class="size-3.5 shrink-0" />{/if}
        <span
          class={cn('truncate @max-[620px]/composer:sr-only', compact && !effort && !ultracode && 'sr-only')}
        >
          {effortText}{#if ultracode}<span
              class={cn('ml-1', ultracodeOff ? 'text-state-attention' : 'text-muted-foreground')}
              data-ultracode-chip={ultracodeOff ? 'off' : 'on'}
            >
              · {ultracodeText}
            </span>{/if}
        </span>
        {@render state('effort')}
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="top" align="start" class="w-72" data-effort-menu>
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>{t('effort.label')}</DropdownMenu.GroupHeading>
      <DropdownMenu.Item onSelect={() => onEffort({ effort: null, ultracode })}>
        <span class="flex-1">{defaultText}</span>
        {#if effort === null}<Check class="text-foreground" />{/if}
      </DropdownMenu.Item>
      {#each levels as e (e)}
        <DropdownMenu.Item data-effort={e} onSelect={() => onEffort({ effort: e, ultracode })}>
          <span class="flex-1">{levelLabel(e)}</span>
          {#if e === 'max'}<span class="text-[11px] text-faint">{t('effort.maxHint')}</span>{/if}
          {#if e === effort}<Check class="text-foreground" />{/if}
        </DropdownMenu.Item>
      {/each}
      {#if levels.length === 0}
        <p class="px-2 pt-0.5 pb-1.5 text-[11.5px] leading-4 text-faint">{t('effort.unknown')}</p>
      {/if}
    </DropdownMenu.Group>
    <DropdownMenu.Separator />
    <DropdownMenuPrimitive.CheckboxItem
      class={checkItem}
      checked={ultracode}
      disabled={block !== null && !ultracode}
      closeOnSelect={false}
      title={t('effort.ultracode.hint')}
      data-ultracode
      onCheckedChange={(on) => onEffort({ effort, ultracode: on })}
    >
      <Workflow class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span class="flex min-w-0 flex-1 flex-col">
        <span>{t('effort.ultracode')}</span>
        <span
          class={cn(
            'text-[11.5px] leading-4',
            ultracodeOff ? 'text-state-attention' : 'text-muted-foreground',
          )}
          data-ultracode-state={ultracodeOff ? 'unavailable' : (block ?? 'available')}
        >
          {ultracodeOff
            ? t('effort.ultracode.staysOff')
            : block !== null && !ultracode
              ? t(ULTRACODE_BLOCK[block])
              : t('effort.ultracode.hint')}
        </span>
      </span>
      <span
        class={cn(
          'mt-0.5 flex h-4 w-7 shrink-0 items-center rounded-full border p-px transition-colors duration-150',
          ultracodeOn ? 'border-foreground bg-foreground' : 'border-border-strong bg-transparent',
        )}
        aria-hidden="true"
      >
        <span
          class={cn(
            'size-3 rounded-full transition-transform duration-150',
            ultracodeOn ? 'translate-x-3 bg-background' : 'bg-muted-foreground',
          )}
        ></span>
      </span>
    </DropdownMenuPrimitive.CheckboxItem>
  </DropdownMenu.Content>
</DropdownMenu.Root>
