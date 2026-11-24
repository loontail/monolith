<script lang="ts">
  // Who the tab browses as (W4-08b; D4): one identity per account and the clean one, chosen per
  // tab. The chip looks the same in every state: no badge on an error, no limit, nothing that
  // offers another account (C5). A local page has an identity of its own, not to be chosen.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import FileCode from '@lucide/svelte/icons/file-code';
  import { identityKey, isLocalIdentity } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Identity } from '$lib/ipc/bindings';
  import { accounts, browser } from '$lib/stores';
  import ProfileAvatar from '../ProfileAvatar.svelte';

  let { page }: { page: Page } = $props();
  const t = i18n.t;

  let local = $derived(page.target !== null || isLocalIdentity(page.identity));
  const profileOf = (identity: Identity) =>
    identity.kind === 'account' ? accounts.view(identity.id)?.profile : undefined;
  const nameOf = (identity: Identity): string =>
    identity.kind === 'account' ? (profileOf(identity)?.label ?? identity.id) : t('browser.identity.clean');

  let name = $derived(local ? t('browser.identity.local') : nameOf(page.identity));
  let profile = $derived(local ? undefined : profileOf(page.identity));
</script>

{#snippet icon(identity: Identity)}
  {@const p = profileOf(identity)}
  {#if p}
    <ProfileAvatar label={p.label} color={p.color} size={14} />
  {:else}
    <EyeOff class="size-3.5 text-faint" />
  {/if}
{/snippet}

{#if local}
  <span
    class="flex h-6 shrink-0 items-center gap-1.5 px-1.5 text-[11.5px] text-muted-foreground"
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
          class="flex h-6 max-w-[140px] shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
          aria-label={t('browser.identity.label', { name })}
          data-browser-identity={identityKey(page.identity)}
        >
          {#if profile}
            <ProfileAvatar label={profile.label} color={profile.color} size={14} />
          {:else}
            <EyeOff class="size-3 text-faint" />
          {/if}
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
        {#each browser.status?.identities ?? [] as view (identityKey(view.identity))}
          <DropdownMenu.CheckboxItem
            checked={identityKey(view.identity) === identityKey(page.identity)}
            onCheckedChange={() => void browser.setIdentity(page.id, view.identity)}
            data-browser-pick={identityKey(view.identity)}
          >
            {@render icon(view.identity)}
            <span class="min-w-0 flex-1 truncate">{nameOf(view.identity)}</span>
            <span class="shrink-0 text-[11px] text-faint">
              {view.inPrivate
                ? t('browser.identity.cleanNote')
                : view.keepData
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
