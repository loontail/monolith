<script lang="ts">
  // Who a commit is made as: a chip in the foot of
  // the commit card with the profile of the repository in view, and a menu over it to pick another.
  // A pick is written into the repository's own settings by the core; it shows at once and goes
  // back when it could not be written. Without a repository (`value`: Clone) it only
  // picks a profile for what is made, and a profile made from its menu is picked.
  import { Button, CutText, Menu } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import { chipFace, drifted, menuRows, type ChipFace, type MenuRow } from '$lib/git-profiles/model';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import GitProfileMark from './GitProfileMark.svelte';
  import ProfileMenu from './ProfileMenu.svelte';

  type Props =
    | {
        repo: RepoState;
        value?: undefined;
        onpick?: undefined;
        disabled?: boolean;
        /** The card the menu's right edge stands on; without it the chip's left edge. */
        anchor?: HTMLElement | null;
      }
    | {
        repo?: undefined;
        /** The profile picked; null: none; undefined: not known yet. */
        value: string | null | undefined;
        onpick: (id: string) => void;
        disabled?: boolean;
        anchor?: undefined;
      };

  let { repo, value, onpick, disabled = false, anchor = null }: Props = $props();
  const t = i18n.t;
  /** The menu's width, px. */
  const WIDTH = 322;

  void gitProfiles.ensure();

  let open = $state(false);
  let identity = $derived(repo ? gitProfiles.identityOf(repo) : null);
  let picked = $derived(repo ? undefined : gitProfiles.view(value));
  let face = $derived.by((): ChipFace => {
    if (repo) return chipFace(identity, gitProfiles.profiles, gitProfiles.listed);
    if (picked) return { kind: 'profile', profile: picked };
    return gitProfiles.listed && value !== undefined ? { kind: 'none' } : { kind: 'unknown' };
  });
  let writing = $derived(repo ? gitProfiles.writing.has(repo.id) : false);
  let menu = $derived.by((): { rows: MenuRow[]; current: string | null } => {
    if (repo)
      return menuRows(
        identity,
        gitProfiles.profiles,
        {
          changed: t('gitProfiles.picker.changed'),
          notWritten: t('gitProfiles.picker.notWritten'),
          signIn: (host) => t('gitProfiles.picker.signIn', { host }),
        },
        gitProfiles.listed,
      );
    // Nothing is made yet: each profile with the name and e-mail it gives.
    return {
      rows: gitProfiles.profiles.map((p) => ({
        value: p.id,
        label: p.label,
        letters: p.initials,
        color: p.color,
        email: p.authorEmail,
        photo: p.photo,
        detail: `${p.authorName}, ${p.authorEmail}`,
        tone: 'faint' as const,
      })),
      current: picked?.id ?? null,
    };
  });
  let label = $derived(
    face.kind === 'profile'
      ? face.profile.label
      : face.kind === 'own'
        ? face.label
        : face.kind === 'none'
          ? t('gitProfiles.picker.choose')
          : '',
  );
  /**
   * Who commits there, or the profile it names, is on its way. Where the list of profiles failed the
   * chip opens on the failure and its Try again.
   */
  let waiting = $derived(
    face.kind === 'unknown' && !((identity !== null || !repo) && gitProfiles.listFailed),
  );
  /** A write runs in the repository, or it waits. */
  let off = $derived(disabled || (repo?.running.length ?? 0) > 0 || waiting);

  let chip = $state<HTMLButtonElement | null>(null);
  /** Px from the chip's left edge to the menu's: its right edge on the card's, whatever is around. */
  let shift = $state(8);

  function place(): void {
    if (!anchor || !chip) return;
    shift = Math.round(anchor.getBoundingClientRect().right - WIDTH - chip.getBoundingClientRect().left);
  }

  /** Opens or closes the menu; it opens in its place. */
  function show(next: boolean): void {
    if (next) place();
    open = next;
  }

  // The card grows or shrinks with the panel or the window while the menu is open.
  $effect(() => {
    if (!open || !anchor) return;
    const seen = new ResizeObserver(place);
    seen.observe(anchor);
    return () => seen.disconnect();
  });

  // A failure's "Choose" opens it.
  $effect(() => {
    if (!repo || gitProfiles.pickerFor !== repo.id) return;
    gitProfiles.pickerFor = null;
    show(true);
  });

  function pick(id: string): void {
    open = false;
    if (!repo) onpick?.(id);
    else void gitProfiles.setIdentity(repo, id === 'own' ? { kind: 'own' } : { kind: 'profile', id });
  }

  function add(): void {
    open = false;
    // Over Clone, which stays: the new profile is its pick.
    if (!repo) return gitProfiles.openNew(undefined, (id) => onpick?.(id));
    if (face.kind === 'own' && identity) gitProfiles.openNew({ name: identity.name, email: identity.email });
    else gitProfiles.openNew();
    gitProfiles.openSettings(null, 'newGitProfile');
  }
</script>

<Menu.Root kind="pick" bind:open={() => open, show}>
  <Menu.Trigger disabled={off}>
    {#snippet child({ props })}
      <!-- At rest under its open menu, as drawn; "Choose a Git profile" is never cut. In the foot of
           the commit's card (its anchor) it stands 5 px into the card's 8: 3 round. -->
      <Button
        {...props}
        bind:ref={chip}
        variant="ghost"
        size="sm"
        chevron
        steady
        corner={anchor ? '2xs' : undefined}
        class={face.kind === 'none' ? 'max-w-[200px]' : 'max-w-[170px]'}
        disabled={off}
        aria-label={face.kind === 'none' || face.kind === 'unknown'
          ? label || t('gitProfiles.picker.head')
          : t('gitProfiles.picker.label', { label })}
        aria-busy={waiting ? 'true' : undefined}
        data-identity-picker={face.kind}
        data-measure="identity-chip"
      >
        {#snippet leading()}
          <GitProfileMark
            letters={face.kind === 'profile'
              ? face.profile.initials
              : face.kind === 'own'
                ? face.letters
                : ''}
            color={face.kind === 'profile' ? face.profile.color : null}
            email={face.kind === 'profile' ? face.profile.authorEmail : null}
            photo={face.kind === 'profile' ? face.profile.photo : null}
            size={20}
            dot={drifted(identity)}
            dim={writing}
          />
        {/snippet}
        {#if label}<CutText text={label} class={face.kind === 'none' ? 'text-attention' : undefined} />{/if}
      </Button>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content
    width={322}
    side={repo ? 'top' : 'bottom'}
    align="start"
    offset={repo ? 11 : 4}
    alignOffset={repo ? shift : 0}
    label={t('gitProfiles.picker.head')}
  >
    {#if gitProfiles.listFailed}
      <Menu.Failed text={t('gitProfiles.notRead')} onretry={() => void gitProfiles.reload()} />
    {:else}
      <ProfileMenu
        form="rich"
        rows={menu.rows}
        current={menu.current}
        onpick={pick}
        head={t('gitProfiles.picker.head')}
        add={{ label: t('gitProfiles.picker.add'), run: add }}
      />
    {/if}
  </Menu.Content>
</Menu.Root>
