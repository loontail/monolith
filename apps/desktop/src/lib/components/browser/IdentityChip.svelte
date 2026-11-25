<script lang="ts">
  // Whose sign-ins the tab uses: the Git profiles and Private, chosen per tab; without a Git
  // profile there is nothing to choose. The chip looks the same in every state: no badge on an
  // error, no limit, nothing that offers another account (C5). A local page has an identity of
  // its own, not to be chosen.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileCode from '@lucide/svelte/icons/file-code';
  import { identityKey, isLocalIdentity } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import { identityName } from './identity';
  import IdentityMark from './IdentityMark.svelte';

  let { page }: { page: Page } = $props();
  const t = i18n.t;

  let local = $derived(page.target !== null || isLocalIdentity(page.identity));
  let name = $derived(local ? t('browser.identity.local') : identityName(page.identity));
  let identities = $derived(browser.identities);
  /** More than Private, or a profile that is gone: there is something to pick. */
  let pickable = $derived(identities.length > 1 || page.identity.kind !== 'private');
</script>

{#if local}
  <span
    class="flex h-6 shrink-0 items-center gap-1.5 px-1.5 text-[11.5px] text-muted-foreground"
    title={t('browser.bar.file')}
    data-browser-identity="local"
  >
    <FileCode class="size-3 text-faint" />{name}
  </span>
{:else if !pickable}
  <span
    class="flex h-6 shrink-0 items-center gap-1.5 px-1.5 text-[11.5px] text-muted-foreground"
    title={t('browser.identity.label', { name })}
    data-browser-identity={identityKey(page.identity)}
  >
    <IdentityMark identity={page.identity} size={12} />{name}
  </span>
{:else}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          class="flex h-6 max-w-[140px] shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
          aria-label={t('browser.identity.label', { name })}
          data-browser-identity={identityKey(page.identity)}
        >
          <IdentityMark identity={page.identity} size={14} />
          <span class="truncate">{name}</span>
          <ChevronDown class="size-3 shrink-0 text-faint" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      align="end"
      class="w-64"
      onCloseAutoFocus={(e) => {
        // On a new tab the next thing is its address.
        if (page.tab !== null || page.last) return;
        e.preventDefault();
        document.querySelector<HTMLElement>('[data-browser-address]')?.focus();
      }}
    >
      <DropdownMenu.Group>
        <DropdownMenu.GroupHeading>{t('browser.identity.heading')}</DropdownMenu.GroupHeading>
        {#each identities as identity (identityKey(identity))}
          <DropdownMenu.CheckboxItem
            checked={identityKey(identity) === identityKey(page.identity)}
            onCheckedChange={() => void browser.setIdentity(page.id, identity)}
            data-browser-pick={identityKey(identity)}
          >
            <IdentityMark {identity} size={14} />
            <span class="min-w-0 flex-1 truncate">{identityName(identity)}</span>
            <span class="shrink-0 text-[11px] text-faint">
              {identity.kind === 'private'
                ? t('browser.identity.privateNote')
                : browser.keeps(identity)
                  ? t('browser.identity.kept')
                  : t('browser.identity.notKept')}
            </span>
          </DropdownMenu.CheckboxItem>
        {/each}
      </DropdownMenu.Group>
      <DropdownMenu.Separator />
      <p class="px-2 py-1 text-[11.5px] leading-4 text-faint">
        {t('browser.identity.note')}
        {#if page.tab !== null}{t('browser.identity.reopens')}{/if}
      </p>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
