<script lang="ts">
  // The Policy badge on an account row (Settings › Accounts; W2-12): the keys that turn
  // features off for this account in any folder, each with its source. It names this
  // account only and never offers another one (C5).
  import Landmark from '@lucide/svelte/icons/landmark';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keyNames, shown, tone } from '$lib/policy/model';
  import type { ProfileView } from '$lib/runtime/types';
  import { policy } from '$lib/stores';
  import { cn } from '$lib/utils';
  import PolicyDetails from './PolicyDetails.svelte';

  let { view: account }: { view: ProfileView } = $props();
  const t = i18n.t;

  let profileId = $derived(account.removed ? null : account.profile.id);
  $effect(() => {
    void policy.ensure(profileId);
  });
  let view = $derived(policy.view(profileId));
  let kind = $derived(view ? tone(view) : 'unknown');
  let label = $derived.by(() => {
    if (!view) return '';
    const keys = keyNames(view).join(', ');
    if (kind === 'blocked') return t('policy.badge.labelBlocked', { keys });
    return keys ? t('policy.badge.label', { keys }) : t('policy.badge.labelUnknown');
  });
</script>

{#if view && shown(view)}
  <Popover.Root>
    <Popover.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          aria-label={label}
          title={label}
          data-policy-badge={kind}
          class={cn(
            'flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-normal transition-colors duration-150 hover:bg-hover aria-expanded:bg-hover',
            kind === 'blocked' && 'border-state-error/40 text-state-error',
            kind === 'limited' && 'border-state-attention/40 text-state-attention',
            kind === 'unknown' && 'border-border text-muted-foreground',
          )}
        >
          <Landmark class="size-3" />
          {t('policy.badge')}
        </button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content align="start" class="w-[380px]">
      <PolicyDetails {view} intro={t('policy.intro.account', { label: account.profile.label })} />
    </Popover.Content>
  </Popover.Root>
{/if}
