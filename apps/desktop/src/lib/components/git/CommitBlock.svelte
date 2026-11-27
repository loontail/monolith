<script lang="ts">
  // The commit at the foot of a pane (docs/design/redesign/git.md 2.1): its message, who it is made as
  // (git-profiles.md 2.3), Amend and Commit. The draft is the checkout's, so the panel and the Git tab
  // have the same.
  import { Button, CardList, Checkbox, Textarea } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import { refusalText } from '$lib/git-profiles/model';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { continueWhy } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import IdentityPicker from '../git-profiles/IdentityPicker.svelte';
  import { keepsClear } from '../shell/notices';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let box = $state<HTMLTextAreaElement | null>(null);
  let foot = $state<HTMLElement | null>(null);
  /** The card: the profile menu's right edge stands on its own (git-profiles.md 2.3). */
  let card = $derived(foot?.closest<HTMLElement>('[data-card]') ?? null);
  let busy = $derived(repo.runs('commit') !== null);
  let given = $derived(repo.given);
  /** Git has no identity here: nobody to commit as until a profile is picked. */
  let nobody = $derived(gitProfiles.identityOf(repo)?.source === 'none');
  let pickFailed = $derived(gitProfiles.pickFailed.get(repo.id) ?? null);
  let why = $derived.by(() => {
    const op = repo.detail?.op;
    if (op && given !== null) return continueWhy(op);
    if (repo.groups.conflicts.length > 0) return t('git.commit.conflicts');
    return nobody ? t('gitProfiles.picker.choose') : undefined;
  });

  function commit() {
    if (repo.canCommit && !nobody && !repo.busy('index')) void repo.commit();
  }

  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      leave(event.currentTarget);
    }
  }

  /**
   * Esc leaves the field for the pane's files, on the row Tab comes back to; without files for the
   * graph of the Git tab, else for the next control of the block. The focus never falls to the page.
   */
  function leave(field: HTMLElement) {
    const pane = field.closest('[data-git-pane]');
    const rows = [...(pane?.querySelectorAll<HTMLElement>('[data-file-row] button') ?? [])];
    const graph = field.closest('[data-git-tab]')?.querySelector<HTMLElement>('[data-git-rows]');
    const own = [
      ...(field.closest('[data-foot]')?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []),
    ];
    const to = rows.find((b) => b.tabIndex === 0) ?? rows[0] ?? graph ?? own[0];
    if (to) to.focus();
    else field.blur();
  }

  // A command asked for it.
  $effect(() => {
    if (gitUi.message !== repo.id || !box) return;
    box.focus();
    gitUi.message = null;
  });
</script>

<CardList label={t('git.commit.label')}>
  <!-- The box's own padding is the text's: a press anywhere in the cell is one in the box. -->
  <label
    class="block min-h-[92px] cursor-text px-3.5 py-[11px]"
    data-measure="git-message"
    {@attach keepsClear}
  >
    <span class="sr-only">{t('git.commit.message')}</span>
    {#if given === null}
      <Textarea
        bind:ref={box}
        bind:value={() => repo.draft, (text) => (repo.draft = text)}
        bare
        minHeight={70}
        maxHeight={218}
        placeholder={t('git.commit.message')}
        {onkeydown}
        data-git-message
      />
    {:else}
      <Textarea value={given} bare readonly minHeight={70} maxHeight={218} data-git-message />
    {/if}
  </label>
  <div bind:this={foot} class="flex min-h-[37px] items-center gap-1 py-[5px] pr-[13px] pl-1">
    <span class="flex min-w-0 flex-1"><IdentityPicker {repo} anchor={card} /></span>
    {#if repo.canAmend}
      <Checkbox size="sm" checked={repo.amend} onchange={(on) => (repo.amend = on)}>
        {t('git.commit.amend')}
      </Checkbox>
    {/if}
  </div>
</CardList>
{#if pickFailed}
  <p class="flex min-w-0 items-center gap-2 text-label text-error" role="alert" data-identity-failed>
    <span class="min-w-0 flex-1">
      {t('gitProfiles.picker.failed', { message: refusalText(t, pickFailed.error) })}
    </span>
    <Button variant="ghost" size="sm" onclick={() => void gitProfiles.again(repo)}>{t('ui.tryAgain')}</Button>
  </p>
{/if}
{#if repo.amend && repo.detail?.pushedHead}
  <p class="text-label text-attention" role="status">{t('git.commit.pushed')}</p>
{/if}
<Button
  variant="primary"
  full
  {busy}
  {why}
  disabled={!repo.canCommit || nobody || repo.busy('index')}
  onclick={commit}
  data-measure="git-commit"
  data-git-commit
  {@attach keepsClear}
>
  {repo.amend ? t('git.commit.amend') : t('git.commit.label')}
</Button>
