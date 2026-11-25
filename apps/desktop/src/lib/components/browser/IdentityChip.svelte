<script lang="ts">
  // Whose sign-ins the tab uses: a browser profile's or Private, chosen per tab. The chip looks the
  // same in every state: no badge on an error, no limit, nothing that offers another account (C5). A
  // local page has an identity of its own, not to be chosen.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileCode from '@lucide/svelte/icons/file-code';
  import { identityKey, isLocalIdentity, PRIVATE, type Identity } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { Settings } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser, ui } from '$lib/stores';
  import { identityName } from './identity';
  import IdentityMark from './IdentityMark.svelte';

  let { page }: { page: Page } = $props();
  const t = i18n.t;

  let local = $derived(page.target !== null || isLocalIdentity(page.identity));
  let name = $derived(local ? t('browser.identity.local') : identityName(page.identity));
  let profiles = $derived(browser.profiles.map((p): Identity => ({ kind: 'profile', id: p.id })));
  /** Settings open: they take the focus. */
  let managing = false;

  function manage(): void {
    managing = true;
    ui.openSettings('browser');
  }
</script>

{#snippet pick(identity: Identity)}
  <DropdownMenu.CheckboxItem
    checked={identityKey(identity) === identityKey(page.identity)}
    onCheckedChange={() => void browser.setIdentity(page.id, identity)}
    data-browser-pick={identityKey(identity)}
  >
    <IdentityMark {identity} size={20} />
    <span class="min-w-0 flex-1 truncate">{identityName(identity)}</span>
  </DropdownMenu.CheckboxItem>
{/snippet}

{#if local}
  <span
    class="flex h-6 shrink-0 items-center gap-1.5 px-1.5 text-caption text-muted"
    title={t('browser.bar.file')}
    data-browser-identity="local"
  >
    <FileCode class="size-3 text-faint" />{name}
  </span>
{:else}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          class="flex h-6 max-w-[140px] shrink-0 items-center gap-1.5 rounded-sm px-1.5 text-caption text-muted hover:bg-hover hover:text-fg"
          aria-label={t('browser.identity.label', { name })}
          data-browser-identity={identityKey(page.identity)}
        >
          <IdentityMark identity={page.identity} size={18} />
          <span class="truncate">{name}</span>
          <ChevronDown class="size-3 shrink-0 text-faint" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      align="end"
      class="w-[230px]"
      onCloseAutoFocus={(e) => {
        const settings = managing;
        managing = false;
        // On a new tab the next thing is its address.
        if (!settings && (page.tab !== null || page.last)) return;
        e.preventDefault();
        if (!settings) document.querySelector<HTMLElement>('[data-browser-address]')?.focus();
      }}
    >
      {#each profiles as identity (identityKey(identity))}{@render pick(identity)}{/each}
      {#if profiles.length > 0}<DropdownMenu.Separator />{/if}
      {@render pick(PRIVATE)}
      <DropdownMenu.Separator />
      <DropdownMenu.Item inset onSelect={manage} data-browser-manage>
        <span class="grid size-5 shrink-0 place-items-center"><Settings size={16} /></span>
        {t('browser.identity.manage')}
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
