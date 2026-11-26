<script lang="ts">
  // The commit at the foot of a pane (docs/design/redesign/git.md 2.1): its message, Amend and Commit. The
  // draft is the checkout's, so the panel and the Git tab have the same.
  import { Button, CardList, Checkbox, Textarea } from '$lib/components/ui';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { continueWhy } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let box = $state<HTMLTextAreaElement | null>(null);
  let busy = $derived(repo.runs('commit') !== null);
  let given = $derived(repo.given);
  let why = $derived.by(() => {
    const op = repo.detail?.op;
    if (op && given !== null) return continueWhy(op);
    return repo.groups.conflicts.length > 0 ? t('git.commit.conflicts') : undefined;
  });

  function commit() {
    if (repo.canCommit && !repo.busy('index')) void repo.commit();
  }

  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.blur();
    }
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
  <label class="block min-h-[92px] cursor-text px-3.5 py-[11px]" data-measure="git-message" data-keep-clear>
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
  <div class="flex min-h-[37px] items-center gap-1 py-[5px] pr-[13px] pl-1">
    <span class="min-w-0 flex-1"></span>
    {#if repo.canAmend}
      <Checkbox size="sm" checked={repo.amend} onchange={(on) => (repo.amend = on)}>
        {t('git.commit.amend')}
      </Checkbox>
    {/if}
  </div>
</CardList>
{#if repo.amend && repo.detail?.pushedHead}
  <p class="text-label text-attention" role="status">{t('git.commit.pushed')}</p>
{/if}
<Button
  variant="primary"
  full
  {busy}
  {why}
  disabled={!repo.canCommit || repo.busy('index')}
  onclick={commit}
  data-measure="git-commit"
  data-git-commit
  data-keep-clear
>
  {repo.amend ? t('git.commit.amend') : t('git.commit.label')}
</Button>
