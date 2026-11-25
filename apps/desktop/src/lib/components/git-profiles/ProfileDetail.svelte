<script lang="ts">
  // A Git profile in Settings (docs/design/redesign/git-profiles.md 2.1): its ring and name with
  // Rename and Remove, its author, what is not written yet, and its hosts.
  import { tick } from 'svelte';
  import { Button, Menu, Notice, Tip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { codeWords, FIELD_WORDS, labelProblem, LIMITS } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import DetailHead from '../settings/DetailHead.svelte';
  import AuthorCard from './AuthorCard.svelte';
  import GitProfileMark from './GitProfileMark.svelte';
  import HostsCard from './HostsCard.svelte';

  let { profile }: { profile: GitProfileView } = $props();
  const t = i18n.t;
  const GET_GIT = 'https://git-scm.com/downloads';

  let renaming = $state(false);
  let retrying = $state(false);
  let retryFailed = $state<string | null>(null);

  /** What had the focus before a rename: it has it again after. */
  let before: HTMLElement | null = null;

  // Rename from the list (F2).
  $effect(() => {
    if (gitProfiles.renaming !== profile.id) return;
    gitProfiles.renaming = null;
    startRename(document.activeElement);
  });

  function startRename(from: Element | null): void {
    before = from instanceof HTMLElement ? from : null;
    renaming = true;
  }

  $effect(() => {
    if (renaming || !before) return;
    const back = before;
    before = null;
    void tick().then(() => {
      if (!document.activeElement || document.activeElement === document.body) back.focus();
    });
  });

  const others = (): string[] => gitProfiles.profiles.filter((p) => p.id !== profile.id).map((p) => p.label);

  function validate(label: string): string | null {
    const problem = labelProblem(label, others());
    return problem ? t(FIELD_WORDS[problem], { max: LIMITS.label }) : null;
  }

  async function saveLabel(label: string): Promise<string | null> {
    const refused = await gitProfiles.update(profile.id, { label });
    if (refused === null) return null;
    const words = codeWords(refused.code);
    return words ? t(words) : refused.message;
  }

  async function retry(): Promise<void> {
    retrying = true;
    const refused = await gitProfiles.retry(profile.id);
    retrying = false;
    retryFailed = refused?.message ?? null;
  }

  const reason = (code: string): string => {
    const words = codeWords(code);
    return words ? t(words) : code;
  };
</script>

<DetailHead
  title={profile.label}
  bind:renaming
  rename={{ value: profile.label, max: LIMITS.label, validate, save: saveLabel }}
  menuLabel={t('gitProfiles.headMenu')}
>
  {#snippet media()}<GitProfileMark letters={profile.initials} color={profile.color} size={44} />{/snippet}
  {#snippet menu()}
    <Menu.Item onselect={() => startRename(document.querySelector('[data-detail-head] button'))}>
      {t('gitProfiles.rename')}
    </Menu.Item>
    <Menu.Item danger onselect={() => void gitProfiles.askRemove(profile.id)}>
      {t('gitProfiles.remove')}
    </Menu.Item>
  {/snippet}
</DetailHead>

{#if gitProfiles.gitMissing}
  <Notice
    icon={TriangleAlert}
    tone="error"
    action={{ label: t('gitProfiles.getGit'), onclick: () => links.request(GET_GIT) }}
    data-git-missing
  >
    {t('gitProfiles.gitMissing')}
  </Notice>
{/if}

<AuthorCard {profile} />

{#if profile.pending.length > 0}
  <!-- Each name says why it is not written. -->
  <div class="flex min-w-0 items-center gap-2 text-label text-attention" role="status" data-git-pending>
    <span class="min-w-0 flex-1 truncate">
      {t('gitProfiles.pending')}
      {#each profile.pending.slice(0, 3) as repo, i (repo.path)}
        <Tip text={reason(repo.code)}>
          {#snippet children({ props })}
            <span {...props} data-pending-repo={repo.name}>{repo.name}</span>
          {/snippet}
        </Tip>{i < Math.min(profile.pending.length, 3) - 1 ? ', ' : ''}
      {/each}
      {#if profile.pending.length > 3}{t('gitProfiles.andMore')}{/if}
    </span>
    <Button variant="ghost" size="sm" busy={retrying} onclick={() => void retry()}>{t('ui.tryAgain')}</Button>
  </div>
  {#if retryFailed}<p class="text-label text-error" role="alert">{retryFailed}</p>{/if}
{/if}

{#if gitProfiles.hosts}<HostsCard {profile} />{/if}
