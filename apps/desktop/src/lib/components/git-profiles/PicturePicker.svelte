<script lang="ts">
  // A Git profile's picture in its head, and the pencil on it that chooses another: the account's
  // picture of an integration (its logo at the corner, its login under it), or the picture its
  // e-mail makes, in each colour of the rings: the colour and the picture in one click. An
  // integration without a picture cannot be chosen, and a line says so. Opening it reads the
  // pictures this computer does not keep yet.
  import {
    GlyphTiles,
    HostAccount,
    HostLogo,
    IconButton,
    IdentityPicture,
    Popover,
  } from '$lib/components/ui';
  import { Pencil } from '$lib/components/ui/icons';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitProfileView, ProfilePatch } from '$lib/git-profiles/contract';
  import { hostLine, hostTitle, pictureHost, refusalText } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { RING_COLORS } from '$lib/identity';
  import GitProfileMark from './GitProfileMark.svelte';

  let { profile }: { profile: GitProfileView } = $props();
  const t = i18n.t;

  let open = $state(false);
  let failed = $state<string | null>(null);

  let shown = $derived(pictureHost(profile));
  let missing = $derived(profile.hosts.filter((h) => h.picture === null && h.username));
  let accounts = $derived(
    profile.hosts.map((host) => ({
      value: host.id,
      label: `${hostTitle(host)} · ${hostLine(host)}`,
      caption: hostTitle(host),
      ...(host.picture === null ? { why: noPicture(host) } : {}),
    })),
  );
  let colours = $derived(
    RING_COLORS.map((color, i) => ({ value: color, label: t('gitProfiles.picture.colour', { n: i + 1 }) })),
  );

  function noPicture(host: GitProfileView['hosts'][number]): string {
    return t('gitProfiles.picture.none', {
      host: host.name,
      user: host.username ?? '',
      address: host.address,
    });
  }

  $effect(() => {
    if (!open) return;
    failed = null;
    gitProfiles.readPictures();
  });

  async function pick(patch: ProfilePatch): Promise<void> {
    failed = null;
    const error = await gitProfiles.update(profile.id, patch);
    if (error) failed = refusalText(t, error);
    else open = false;
  }
</script>

{#snippet account(id: string)}
  {@const host = profile.hosts.find((h) => h.id === id)}
  {#if host}<HostAccount name={hostTitle(host)} picture={host.picture} kind={host.kind} size={34} />{/if}
{/snippet}

{#snippet colour(color: string)}
  <span class="block size-[26px]"><IdentityPicture email={profile.authorEmail} {color} /></span>
{/snippet}

<span class="relative inline-flex shrink-0" data-profile-picture>
  <GitProfileMark
    letters={profile.initials}
    color={profile.color}
    email={profile.authorEmail}
    photo={profile.photo}
    size={44}
  />
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <IconButton
          {...props}
          label={t('gitProfiles.picture.change')}
          icon={Pencil}
          iconSize={12}
          size="xs"
          variant="corner"
          round
          class="absolute -right-1 -bottom-1"
          data-picture-edit
        />
      {/snippet}
    </Popover.Trigger>
    <Popover.Content width={352} pad="info" label={t('gitProfiles.picture.change')} data-picture-choice>
      {#if profile.hosts.length > 0}
        <p class="mb-2 text-label text-faint">{t('gitProfiles.picture.integrations')}</p>
        <GlyphTiles
          label={t('gitProfiles.picture.integrations')}
          value={shown?.id ?? ''}
          items={accounts}
          mark={account}
          round
          tile={42}
          onchange={(host) => void pick({ picture: { kind: 'host', host } })}
          data-picture-hosts
        />
      {/if}
      <p class={['mb-2 text-label text-faint', profile.hosts.length > 0 && 'mt-3.5']}>
        {t('gitProfiles.picture.generated')}
      </p>
      <GlyphTiles
        label={t('gitProfiles.picture.generated')}
        value={shown === null ? profile.color : ''}
        items={colours}
        mark={colour}
        round
        onchange={(color) => void pick({ picture: { kind: 'generated' }, color })}
        data-picture-colours
      />
      {#each missing as host (host.id)}
        <p class="mt-3 flex items-center gap-1.5 text-label text-muted" data-picture-missing={host.id}>
          <HostLogo kind={host.kind} size={12} />
          <span class="min-w-0">{noPicture(host)}</span>
        </p>
      {/each}
      {#if failed}<p class="mt-3 text-label text-error" role="alert">{failed}</p>{/if}
    </Popover.Content>
  </Popover.Root>
</span>
