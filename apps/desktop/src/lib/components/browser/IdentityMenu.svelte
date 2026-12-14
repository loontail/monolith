<script lang="ts">
  // Whose sign-ins the tab uses: the browser profiles, then
  // Private, then the way to manage them. A pick is not confirmed: the page opens again at its address
  // as that profile; on a blank tab the address takes the focus. The chip looks the same in every
  // state: nothing in it, and nothing in an error or a limit, offers another account (hard constraint 5).
  import { signOf } from '@monolith/design-system/identity';
  import { identityKey, PRIVATE, type Identity } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import { BrowserProfileMark, Button, CutText, Menu, Tip } from '@monolith/design-system';
  import { EyeOff, Sliders } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser, ui } from '$lib/stores';
  import { identityName } from './identity';
  import IdentityMark from './IdentityMark.svelte';

  let { page, compact = false }: { page: Page; compact?: boolean } = $props();
  const t = i18n.t;

  let open = $state(false);
  let name = $derived(identityName(page.identity));
  /** Its name is cut: the tooltip says it whole under what the button is. */
  let nameCut = $state(false);
  /** After a pick on a blank tab the address is next, not the chip. */
  let toAddress = false;

  function pick(key: string): void {
    const identity: Identity =
      key === identityKey(PRIVATE) ? PRIVATE : { kind: 'profile', id: key.slice('profile:'.length) };
    toAddress = page.tab === null && !page.last && page.pending === null;
    void browser.setIdentity(page.id, identity);
    if (toAddress) setTimeout(focusAddress, 300);
  }

  function focusAddress(): void {
    if (!toAddress) return;
    toAddress = false;
    document.querySelector<HTMLElement>(`[data-browser-view="${page.id}"] [data-browser-address]`)?.focus();
  }
</script>

<Menu.Root kind="action" bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}
      <Tip
        text={[t('browser.bar.identity'), nameCut ? name : ''].filter(Boolean).join('\n')}
        lines
        side="top"
      >
        {#snippet children({ props: tip })}
          <!-- Open, it keeps the look it has at rest. -->
          <Button
            {...props}
            {...tip}
            variant="ghost"
            size="head"
            corner="nested"
            chevron
            steady
            class="max-w-pick min-w-0"
            aria-label={name}
            onfocus={focusAddress}
            data-browser-identity={identityKey(page.identity)}
            data-measure="browser-identity"
          >
            {#snippet leading()}<IdentityMark identity={page.identity} size={20} />{/snippet}
            {#if !compact}<CutText text={name} bind:cut={nameCut} />{/if}
          </Button>
        {/snippet}
      </Tip>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content width={230} align="end" label={t('browser.bar.identity')}>
    <div data-browser-identities data-measure="browser-identities">
      <Menu.Picks value={identityKey(page.identity)} onchange={pick} label={t('browser.bar.identity')}>
        {#each browser.profiles as profile (profile.id)}
          <Menu.Pick value={`profile:${profile.id}`}>
            {#snippet leading()}
              <BrowserProfileMark
                label={profile.label}
                color={profile.color}
                {...signOf(profile)}
                size={20}
              />
            {/snippet}
            {profile.label}
          </Menu.Pick>
        {/each}
        {#if browser.profiles.length > 0}<Menu.Divider />{/if}
        <Menu.Pick value={identityKey(PRIVATE)}>
          {#snippet leading()}
            <!-- In the profiles' column of 20: its name starts where theirs do. -->
            <span class="grid size-5 shrink-0 place-items-center"><EyeOff size={20} /></span>
          {/snippet}
          {t('browser.identity.private')}
        </Menu.Pick>
      </Menu.Picks>
      <Menu.Divider />
      <Menu.Item onselect={() => ui.openSettings('browserProfiles')}>
        {#snippet leading()}
          <!-- In the profiles' column of 20: its words start where their names do. -->
          <span class="grid size-5 shrink-0 place-items-center text-muted"><Sliders size={16} /></span>
        {/snippet}
        {t('browser.identity.manage')}
      </Menu.Item>
    </div>
  </Menu.Content>
</Menu.Root>
