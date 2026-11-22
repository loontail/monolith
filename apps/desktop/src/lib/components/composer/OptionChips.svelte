<script lang="ts">
  // Model, permission mode and effort chips (docs/design/chat-structured.md 5). Modes are
  // Default, Accept edits and Plan only: never bypass (brief 3.7). A change is the user's
  // pick; the caller applies it (live where the CLI supports it, else on the next resume).
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FilePen from '@lucide/svelte/icons/file-pen';
  import Gauge from '@lucide/svelte/icons/gauge';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import type { Component } from 'svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import {
    EFFORT_LABEL,
    EFFORTS,
    MODE_HINT,
    MODE_LABEL,
    MODELS,
    modelName,
    PERMISSION_MODES,
  } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Effort, PermissionMode } from '$lib/runtime/types';
  import { cn } from '$lib/utils';

  let {
    model,
    reportedModel = null,
    mode,
    effort,
    effortLater = false,
    disabled = false,
    compact = false,
    onModel,
    onMode,
    onEffort,
  }: {
    model: string | null;
    /** What the running CLI reported (init event). */
    reportedModel?: string | null;
    mode: PermissionMode;
    effort: Effort | null;
    /** Effort applies on the next start or resume only (the chat is running). */
    effortLater?: boolean;
    disabled?: boolean;
    /** Narrow: the chips show icons for mode and effort only. */
    compact?: boolean;
    onModel: (model: string | null) => void;
    onMode: (mode: PermissionMode) => void;
    onEffort: (effort: Effort | null) => void;
  } = $props();

  const t = i18n.t;
  const modeIcon: Record<PermissionMode, Component<{ class?: string }>> = {
    default: ShieldCheck,
    acceptEdits: FilePen,
    plan: ListChecks,
  };
  let modelLabel = $derived(modelName(model) ?? modelName(reportedModel) ?? t('model.default'));
  const ModeIcon = $derived(modeIcon[mode]);

  const chip =
    'flex h-8 max-w-[200px] min-w-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground disabled:pointer-events-none disabled:opacity-40';
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger {disabled}>
    {#snippet child({ props })}
      <button type="button" {...props} class={chip} aria-label={`${t('model.label')}: ${modelLabel}`}>
        <Sparkles class="size-3.5 shrink-0" />
        <span class="truncate @max-[540px]/composer:sr-only">{modelLabel}</span>
        <ChevronDown class="size-3 shrink-0 opacity-60" />
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="top" align="start" class="w-60">
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>{t('model.label')}</DropdownMenu.GroupHeading>
      {#each MODELS as m (m ?? 'default')}
        <DropdownMenu.Item onSelect={() => onModel(m)}>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate">{m ? modelName(m) : t('model.default')}</span>
            {#if m === null}
              <span class="truncate text-[11.5px] text-muted-foreground">
                {reportedModel ? modelName(reportedModel) : t('model.defaultHint')}
              </span>
            {/if}
          </span>
          {#if m === model}<Check class="text-foreground" />{/if}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Group>
  </DropdownMenu.Content>
</DropdownMenu.Root>

<DropdownMenu.Root>
  <DropdownMenu.Trigger {disabled}>
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        class={cn(chip, mode !== 'default' && 'text-foreground')}
        aria-label={`${t('mode.label')}: ${t(MODE_LABEL[mode])}`}
      >
        <ModeIcon class="size-3.5 shrink-0" />
        <span class={cn('truncate @max-[620px]/composer:sr-only', compact && 'sr-only')}>
          {t(MODE_LABEL[mode])}
        </span>
        <ChevronDown class="size-3 shrink-0 opacity-60" />
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="top" align="start" class="w-72">
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>{t('mode.label')}</DropdownMenu.GroupHeading>
      {#each PERMISSION_MODES as m (m)}
        {@const Icon = modeIcon[m]}
        <DropdownMenu.Item class="h-auto items-start py-2" onSelect={() => onMode(m)}>
          <Icon class="mt-0.5" />
          <span class="flex min-w-0 flex-1 flex-col">
            <span>{t(MODE_LABEL[m])}</span>
            <span class="text-[11.5px] leading-4 text-muted-foreground">{t(MODE_HINT[m])}</span>
          </span>
          {#if m === mode}<Check class="mt-0.5 text-foreground" />{/if}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Group>
  </DropdownMenu.Content>
</DropdownMenu.Root>

<DropdownMenu.Root>
  <DropdownMenu.Trigger {disabled}>
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        class={cn(chip, effort && 'text-foreground')}
        aria-label={`${t('effort.label')}: ${effort ? t(EFFORT_LABEL[effort]) : t('effort.default')}`}
      >
        <Gauge class="size-3.5 shrink-0" />
        <span class={cn('truncate @max-[620px]/composer:sr-only', compact && 'sr-only')}>
          {effort ? t(EFFORT_LABEL[effort]) : t('effort.label')}
        </span>
        <ChevronDown class="size-3 shrink-0 opacity-60" />
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="top" align="start" class="w-60">
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>{t('effort.label')}</DropdownMenu.GroupHeading>
      <DropdownMenu.Item onSelect={() => onEffort(null)}>
        <span class="flex-1">{t('effort.default')}</span>
        {#if effort === null}<Check class="text-foreground" />{/if}
      </DropdownMenu.Item>
      {#each EFFORTS as e (e)}
        <DropdownMenu.Item onSelect={() => onEffort(e)}>
          <span class="flex-1">{t(EFFORT_LABEL[e])}</span>
          {#if e === effort}<Check class="text-foreground" />{/if}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Group>
    {#if effortLater}
      <DropdownMenu.Separator />
      <p class="px-2 py-1.5 text-[11.5px] leading-4 text-muted-foreground">{t('effort.nextResume')}</p>
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>
