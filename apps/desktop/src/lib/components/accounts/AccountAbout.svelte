<script lang="ts">
  // What is known of an account, in Settings: its plan, its organization, its folder and the version
  // of the program that answers for it, each only where it is known (the organization's name as the
  // program's own `auth status` said it in this run, never from an account file). Under it, where the
  // rest is looked after: the plan, billing and the account itself are the vendor's, on its site,
  // which opens in the system browser.
  import { ACCOUNT_SITE, PROGRAM } from '$lib/accounts/names';
  import { CardList, IconButton, KeyValueRow, MonoText, Pressable } from '@monolith/design-system';
  import { ExternalLink, FolderOpen, Info } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { cli, links } from '$lib/stores';
  import { openFolder } from './folder';

  let { view }: { view: ProfileView } = $props();

  const t = i18n.t;
  let id = $derived(view.profile.id);
  let folder = $derived(view.removed ? null : view.profile.homeDir);
  let version = $derived(cli.info?.meetsGate ? cli.info.version : null);
  let known = $derived(Boolean(view.plan || view.organization || folder || version));
  /** Why the folder did not open, for the account it was asked for. */
  let notOpened = $state<{ id: string; reason: string } | null>(null);

  async function open(): Promise<void> {
    const asked = id;
    notOpened = null;
    const reason = await openFolder(asked);
    if (reason !== null) notOpened = { id: asked, reason };
  }
</script>

{#if known}
  <CardList
    label={t('account.card.account')}
    labelTone="plain"
    density="settings"
    data-settings-group="account"
    data-setting-row="account"
  >
    {#if view.plan}
      <KeyValueRow name={t('account.fact.plan')} value={view.plan.label} density="settings" />
    {/if}
    {#if view.organization}
      <KeyValueRow
        name={t('account.fact.organization')}
        value={view.organization}
        density="settings"
        data-account-fact="organization"
      />
    {/if}
    {#if folder}
      <!-- A path gives way at its start, where it says least. Open stands in the card's corner, as a
           setting row's last control does: 24 px, 8 from the edge. -->
      <KeyValueRow name={t('account.fact.folder')} density="settings" data-account-fact="folder">
        <MonoText text={folder} path />
        <IconButton
          label={t('account.openFolder')}
          icon={FolderOpen}
          size="row"
          class="-mr-1.5"
          onclick={() => void open()}
        />
      </KeyValueRow>
      {#if notOpened?.id === id}
        <p class="px-3.5 py-2 text-label wrap-anywhere text-error" role="alert" data-attached>
          {t('account.folderFailed', { reason: notOpened.reason })}
        </p>
      {/if}
    {/if}
    {#if version}
      <KeyValueRow name={PROGRAM} value={version} density="settings" data-account-fact="program" />
    {/if}
  </CardList>
{/if}

<!-- Search's row is the card's, or this line where nothing is known to fill one. -->
<p
  class="-mt-1.5 flex items-center gap-2 pl-0.5 text-label text-muted"
  data-account-site
  data-setting-row={known ? undefined : 'account'}
>
  <Info size={14} class="shrink-0 text-faint" />
  <span class="min-w-0">
    {t('account.site.text')}
    <Pressable
      class="link inline-flex items-center gap-1 rounded-xs"
      onclick={() => links.request(ACCOUNT_SITE.url, { pane: false })}
    >
      {ACCOUNT_SITE.host}<ExternalLink size={12} />
    </Pressable>
  </span>
</p>
