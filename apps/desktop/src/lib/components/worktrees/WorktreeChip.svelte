<script lang="ts">
  // The home composer's Worktree chip (W2-11; brief 8.3): off by default. Turning it on reads
  // what a worktree would be here (a read; no hook runs) and offers the base branch; Send then
  // opens the create dialog instead of starting (Composer.svelte). Where no worktree can be
  // made the chip turns itself off again and says why.
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { worktrees } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { HomeChipProps } from '../composer/slots';
  import { problemText } from './text';

  let { projectId }: HomeChipProps = $props();
  const t = i18n.t;
  let home = $derived(worktrees.homeOf(projectId));
  let plan = $derived(projectId ? worktrees.plans.get(projectId) : undefined);
  let readError = $derived(projectId ? worktrees.planErrors.get(projectId) : undefined);
  let base = $derived(worktrees.baseFor(projectId));
  let ready = $derived(worktrees.get(home.ready));
  let loading = $state(false);
  let problem = $derived(
    plan?.problem ? problemText(plan.problem, t) : readError ? problemText(readError.code ?? '', t) : null,
  );
  let title = $derived(
    loading
      ? t('worktree.chip.loading')
      : !home.on && problem
        ? t('worktree.chip.unavailable', { reason: problem })
        : ready
          ? t('worktree.chip.ready', { branch: ready.branch })
          : t('worktree.chip.hint'),
  );

  async function toggle(): Promise<void> {
    if (!projectId || loading) return;
    const next = !home.on;
    loading = next;
    try {
      await worktrees.setOn(projectId, next);
    } finally {
      loading = false;
    }
  }
</script>

{#if projectId}
  <!-- Off: one chip. On: one pill with the toggle (the glyph) and the base branch. -->
  <span
    class={cn(
      'flex h-8 max-w-[240px] min-w-0 shrink-0 items-center rounded-full border transition-colors duration-150',
      home.on ? 'border-border-strong bg-hover' : 'border-border hover:border-border-strong',
    )}
  >
    <button
      type="button"
      class={cn(
        'flex h-full shrink-0 items-center gap-1.5 rounded-full text-[12.5px] transition-colors duration-150 hover:text-foreground',
        home.on ? 'pr-2 pl-2.5 text-foreground' : 'px-2.5 text-body hover:bg-hover',
      )}
      aria-pressed={home.on}
      aria-label={home.on ? t('worktree.chip.on') : t('worktree.chip.off')}
      {title}
      data-worktree-chip={home.on ? 'on' : 'off'}
      onclick={() => void toggle()}
    >
      {#if loading}
        <LoaderCircle class="size-3.5 shrink-0 animate-spin text-muted-foreground" />
      {:else if !home.on && problem}
        <CircleAlert class="size-3.5 shrink-0 text-state-attention" />
      {:else}
        <GitBranch class={cn('size-3.5 shrink-0', home.on ? 'text-foreground' : 'text-muted-foreground')} />
      {/if}
      <span>{t('worktree.chip')}</span>
    </button>
    {#if home.on && !loading && ready}
      <span class="min-w-0 truncate pr-2.5 font-mono text-[12px] text-foreground" {title}>
        {ready.branch}
      </span>
    {:else if home.on && !loading && plan && !plan.problem && base}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              {...props}
              class="flex h-full min-w-0 items-center gap-1 rounded-r-full border-l border-border-strong pr-2.5 pl-2 font-mono text-[12px] text-foreground transition-colors duration-150 hover:bg-selected aria-expanded:bg-selected"
              aria-label={t('worktree.base.label', { base })}
              title={t('worktree.base.label', { base })}
              data-worktree-base
            >
              <span class="min-w-0 truncate">{base}</span>
              <ChevronDown class="size-3 shrink-0 text-faint" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="top" align="start" class="w-60">
          <DropdownMenu.Group>
            <DropdownMenu.GroupHeading>{t('worktree.base')}</DropdownMenu.GroupHeading>
            {#each plan.bases as option (option.name)}
              <DropdownMenu.Item onSelect={() => projectId && worktrees.setBase(projectId, option.name)}>
                <GitBranch />
                <span class="min-w-0 flex-1 truncate font-mono text-[12px]">{option.name}</span>
                {#if option.current}
                  <span class="text-[11px] text-faint">{t('worktree.base.current')}</span>
                {/if}
                {#if option.name === base}<Check class="text-foreground" />{/if}
              </DropdownMenu.Item>
            {/each}
          </DropdownMenu.Group>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
  </span>
{/if}
