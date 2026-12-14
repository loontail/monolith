<script lang="ts">
  // A Git profile in Settings: a head like a card, its picture (the pencil chooses another), its name
  // with Rename and Remove, and the author its commits carry with Edit author; then what is not
  // written yet, its integrations, and signing.
  import { tick } from 'svelte';
  import { Button, CardList, Menu, Notice, Tip } from '@monolith/design-system';
  import { PenLine, TriangleAlert } from '@monolith/design-system/icons';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { codeWords, FIELD_WORDS, labelProblem, LIMITS, refusalText } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import DetailHead from '../settings/DetailHead.svelte';
  import AuthorDialog from './AuthorDialog.svelte';
  import HostsCard from './HostsCard.svelte';
  import PicturePicker from './PicturePicker.svelte';
  import SigningRows from './SigningRows.svelte';

  let { profile }: { profile: GitProfileView } = $props();
  const t = i18n.t;
  const GET_GIT = 'https://git-scm.com/downloads';

  let renaming = $state(false);
  let editing = $state(false);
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
    return refused === null ? null : refusalText(t, refused);
  }

  async function retry(): Promise<void> {
    retrying = true;
    const refused = await gitProfiles.retry(profile.id);
    retrying = false;
    retryFailed = refused ? refusalText(t, refused) : null;
  }

  const reason = (code: string): string => {
    const words = codeWords(code);
    return words ? t(words) : code;
  };
</script>

<DetailHead
  title={profile.label}
  sub={`${profile.authorName} · ${profile.authorEmail}`}
  bind:renaming
  rename={{ value: profile.label, max: LIMITS.label, validate, save: saveLabel }}
  menuLabel={t('gitProfiles.headMenu')}
>
  {#snippet media()}<PicturePicker {profile} />{/snippet}
  {#snippet actions()}
    <Button variant="ghost" size="sm" icon={PenLine} onclick={() => (editing = true)} data-edit-author>
      {t('gitProfiles.author.edit')}
    </Button>
  {/snippet}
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
    <span class="text-error">{t('gitProfiles.gitMissing')}</span>
  </Notice>
{/if}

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

<HostsCard {profile} />

<CardList
  label={t('gitProfiles.signing')}
  labelTone="plain"
  density="settings"
  data-settings-group="git-signing"
>
  {#snippet note()}<p class="text-label text-muted">{t('gitProfiles.signing.note')}</p>{/snippet}
  <SigningRows {profile} disabled={gitProfiles.gitMissing} />
</CardList>

<AuthorDialog open={editing} {profile} onclose={() => (editing = false)} />
