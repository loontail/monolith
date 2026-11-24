<script lang="ts">
  // A local page's way to the web (W4-08b; S8 recommendation 8): offline by default. The
  // popover names the hosts the page asked for; "Load from these sites" opens the page again
  // with exactly these (the core refuses this computer, the local network, Monolith's own
  // addresses and the AI vendors). Per page, for this run.
  import Wifi from '@lucide/svelte/icons/wifi';
  import WifiOff from '@lucide/svelte/icons/wifi-off';
  import type { Page } from '$lib/browser/store.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import { cn } from '$lib/utils';

  let { page }: { page: Page } = $props();
  const t = i18n.t;

  let open = $state(false);
  let allowed = $derived(page.info?.web ?? []);
  let on = $derived(allowed.length > 0);
  let wanted = $derived(browser.wanted(page));

  function load(hosts: string[]): void {
    open = false;
    void browser.loadFromWeb(page.id, hosts);
  }
</script>

{#snippet hosts(list: string[])}
  <ul
    class="mt-1 flex max-h-40 flex-col gap-0.5 overflow-y-auto font-mono text-[11.5px] text-body select-text"
  >
    {#each list as host (host)}<li class="truncate">{host}</li>{/each}
  </ul>
{/snippet}

<Popover.Root bind:open>
  <Popover.Trigger
    class={cn(
      'flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] hover:bg-hover',
      on ? 'text-state-attention' : 'text-muted-foreground hover:text-foreground',
    )}
    data-browser-web={on ? allowed.length : 'offline'}
  >
    {#if on}<Wifi class="size-3" />{:else}<WifiOff class="size-3" />{/if}
    {on
      ? allowed.length === 1
        ? t('browser.local.webOne')
        : t('browser.local.web', { count: allowed.length })
      : t('browser.local.offline')}
  </Popover.Trigger>
  <Popover.Content align="end" class="w-80 p-3 text-[12px]">
    <p class="text-[12.5px] font-medium text-foreground">{t('browser.local.title')}</p>
    <p class="mt-1 leading-5 text-muted-foreground">
      {on ? t('browser.local.webNote') : t('browser.local.offlineNote')}
    </p>
    {#if on}{@render hosts(allowed)}{/if}
    {#if wanted.length > 0}
      <p class="mt-2 text-faint">{on ? t('browser.local.alsoAsked') : t('browser.local.asked')}</p>
      {@render hosts(wanted)}
    {:else if !on}
      <p class="mt-2 text-faint">{t('browser.local.nothing')}</p>
    {/if}
    <div class="mt-3 flex items-center gap-2">
      {#if wanted.length > 0}
        <Button size="sm" onclick={() => load([...allowed, ...wanted])} data-browser-web-on>
          {on ? t('browser.local.add') : t('browser.local.on')}
        </Button>
      {/if}
      {#if on}
        <Button size="sm" variant="outline" onclick={() => load([])} data-browser-web-off>
          {t('browser.local.off')}
        </Button>
      {/if}
      {#if on || wanted.length > 0}
        <span class="text-[11.5px] text-faint">{t('browser.local.reloads')}</span>
      {/if}
    </div>
  </Popover.Content>
</Popover.Root>
