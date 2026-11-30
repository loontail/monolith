<script lang="ts">
  // The left of Add a remote: All repositories, the integrations of the repository's Git profile
  // (the chosen one opens to its owners, with how many repositories each has), Enter an address and
  // Connect an integration. An integration whose sign-in ended has an amber mark.
  import { HostAccount, Pressable, StateMark } from '$lib/components/ui';
  import { ChevronDown, Layers, Link, Plus } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Source } from '$lib/git/addRemote';
  import type { AddRemote } from '$lib/git/addRemote.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  interface Props {
    model: AddRemote;
    source: Source;
    onsource: (source: Source) => void;
    onconnect: () => void;
  }

  let { model, source, onsource, onconnect }: Props = $props();
  const t = i18n.t;

  let hosts = $derived(model.hosts?.hosts ?? []);
  let total = $derived(model.all().length);
  const row =
    'flex min-h-[30px] w-full min-w-0 items-center gap-[9px] rounded-sm px-2 py-[3px] text-left text-row focus-inset';
  const look = (on: boolean) => cn(row, on ? 'bg-selected text-fg' : 'text-nav over:bg-hover over:text-fg');
</script>

<nav class="flex min-h-0 flex-col gap-px overflow-y-auto p-1.5" aria-label={t('git.addRemote.sources')}>
  <Pressable
    class={look(source.kind === 'all')}
    aria-current={source.kind === 'all' ? 'true' : undefined}
    onclick={() => onsource({ kind: 'all' })}
    data-remote-source="all"
  >
    <Layers size={16} class="shrink-0 text-muted" />
    <span class="min-w-0 flex-1 truncate">{t('git.addRemote.all')}</span>
    {#if total > 0}<span class="text-caption text-faint tabular-nums">{total}</span>{/if}
  </Pressable>

  {#if hosts.length > 0}
    <div class="px-2 pt-2.5 pb-1 text-caption text-faint">
      {t('git.addRemote.integrations', { profile: visibleText(model.hosts?.profile ?? '') })}
    </div>
  {/if}
  {#each hosts as host (host.hostId)}
    {@const chosen = source.kind === 'host' && source.hostId === host.hostId}
    {@const counts = model.counts(host.hostId)}
    <Pressable
      class={cn(look(chosen && source.owner === null), 'min-h-[38px]')}
      aria-current={chosen && source.owner === null ? 'true' : undefined}
      aria-expanded={chosen}
      onclick={() => onsource({ kind: 'host', hostId: host.hostId, owner: null })}
      data-remote-source={host.hostId}
    >
      <HostAccount name={host.login || host.name} picture={model.picture(host)} kind={host.kind} size={22} />
      <span class="grid min-w-0 flex-1">
        <span class="truncate">{visibleText(host.login || host.name)}</span>
        <span class="truncate text-caption text-faint">
          {t('git.addRemote.hostLine', { host: host.name, address: visibleText(host.address) })}
        </span>
      </span>
      {#if host.access === 'signedOut'}
        <StateMark state="needsYou" label={t('git.addRemote.expired')} />
      {:else if host.access === 'gitOnly'}
        <StateMark state="off" label={t('git.addRemote.gitOnly')} />
      {:else if chosen}
        <ChevronDown size={14} class="shrink-0 text-faint" />
      {/if}
    </Pressable>
    {#if chosen && host.access === 'ready'}
      {#each model.owners(host) as owner (owner)}
        {@const on = source.owner?.toLowerCase() === owner.toLowerCase()}
        {@const mine = owner.toLowerCase() === host.login.toLowerCase()}
        <Pressable
          class={cn(look(on), 'min-h-[26px] gap-2 pl-[26px]')}
          aria-current={on ? 'true' : undefined}
          onclick={() => onsource({ kind: 'host', hostId: host.hostId, owner })}
          data-remote-owner={owner}
        >
          <HostAccount name={owner} picture={mine ? model.picture(host) : null} square={!mine} size={18} />
          <span class="min-w-0 flex-1 truncate">{visibleText(owner)}</span>
          <span class="text-caption text-faint tabular-nums">{counts[owner.toLowerCase()] ?? 0}</span>
        </Pressable>
      {/each}
    {/if}
  {/each}

  <div class="mx-2 my-[5px] h-px shrink-0 bg-line"></div>
  <Pressable
    class={look(source.kind === 'address')}
    aria-current={source.kind === 'address' ? 'true' : undefined}
    onclick={() => onsource({ kind: 'address' })}
    data-remote-source="address"
  >
    <Link size={16} class="shrink-0 text-muted" />
    <span class="min-w-0 flex-1 truncate">{t('git.addRemote.enterAddress')}</span>
  </Pressable>
  <Pressable class={cn(row, 'text-muted over:bg-hover over:text-fg')} onclick={onconnect} data-remote-connect>
    <Plus size={16} class="shrink-0" />
    <span class="min-w-0 flex-1 truncate">{t('git.addRemote.connect')}</span>
  </Pressable>
</nav>
