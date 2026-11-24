<script lang="ts">
  // The mode menu's Bypass row (W3-03, W3-03b; ux-audit P0-3). Any chat's folder may use it;
  // it is disabled with its reason only for a removed worktree's chat ("This worktree was
  // removed") or under policy ("Turned off by policy"); otherwise "Set up…" opens Dardanus's
  // confirmation dialog, each time; once the chat
  // is opted in, Bypass is a mode to pick and the opt-in can be turned off. Each item runs
  // only on the user's click.
  import Check from '@lucide/svelte/icons/check';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import ShieldOff from '@lucide/svelte/icons/shield-off';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { BLOCK_TEXT, type BypassRow } from '$lib/bypass/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    row,
    active = false,
    pending = false,
    onPick,
    onSetup,
    onTurnOff,
  }: {
    row: BypassRow;
    /** The chat's mode is Bypass. */
    active?: boolean;
    /** The pick waits for the restart at the next message. */
    pending?: boolean;
    onPick?: () => void;
    onSetup?: () => void;
    onTurnOff?: () => void;
  } = $props();
  const t = i18n.t;
  const item = 'h-auto items-start py-2';
</script>

{#snippet turnOff()}
  <DropdownMenu.Item class={item} data-bypass="off" onSelect={() => onTurnOff?.()}>
    <ShieldCheck class="mt-0.5" />
    <span class="flex min-w-0 flex-1 flex-col">
      <span>{t('bypass.row.turnOff')}</span>
      <span class="text-[11.5px] leading-4 text-muted-foreground">{t('bypass.row.turnOffHint')}</span>
    </span>
  </DropdownMenu.Item>
{/snippet}

{#if row.kind === 'off'}
  <DropdownMenu.Item class={item} disabled data-mode="bypassPermissions" data-off={row.reason}>
    <ShieldOff class="mt-0.5" />
    <span class="flex min-w-0 flex-1 flex-col">
      <span>{t('bypass.row')}</span>
      <span class="text-[11.5px] leading-4 text-muted-foreground">{t(BLOCK_TEXT[row.reason])}</span>
    </span>
  </DropdownMenu.Item>
  {#if row.canTurnOff}{@render turnOff()}{/if}
{:else if row.kind === 'setup'}
  <DropdownMenu.Item
    class={item}
    data-mode="bypassPermissions"
    data-bypass="setup"
    onSelect={() => onSetup?.()}
  >
    <ShieldOff class="mt-0.5" />
    <span class="flex min-w-0 flex-1 flex-col">
      <span class="flex items-center justify-between gap-2">
        <span>{t('bypass.row')}</span>
        <span class="text-[11.5px] text-muted-foreground">{t('bypass.row.setup')}</span>
      </span>
      <span class="text-[11.5px] leading-4 text-muted-foreground">{t('bypass.row.setupHint')}</span>
    </span>
  </DropdownMenu.Item>
{:else}
  <DropdownMenu.Item
    class={cn(item, active && 'ring-1 ring-state-error/50 ring-inset')}
    data-mode="bypassPermissions"
    data-bypass="on"
    onSelect={() => onPick?.()}
  >
    <ShieldOff class="mt-0.5 text-state-error" />
    <span class="flex min-w-0 flex-1 flex-col">
      <span>{t('bypass.row')}</span>
      <span class="text-[11.5px] leading-4 text-muted-foreground">
        {active && pending ? t('bypass.row.pending') : t('bypass.row.on')}
      </span>
    </span>
    {#if active}<Check class="mt-0.5 text-foreground" />{/if}
  </DropdownMenu.Item>
  {@render turnOff()}
{/if}
