<script lang="ts">
  // A stash: its message and where it was made, what can be done with it right under them (Pop the
  // main action, Apply, and Drop away at the end, asked first), then its files. The actions stand in
  // one place however many files there are.
  import { Button, EmptyState, ErrorState, IconButton, PanelBody, scrollEdge, Tip } from '$lib/components/ui';
  import { ArchiveRestore, Pop, Trash2 } from '$lib/components/ui/icons';
  import { fullTime, longAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitDialogs } from '$lib/git';
  import { minute } from '$lib/git/minute.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import CommitFiles from './CommitFiles.svelte';

  let { projectId, repo, oid }: { projectId: string; repo: RepoState; oid: string } = $props();
  const t = i18n.t;

  $effect(() => repo.readCommit(oid));
  let read = $derived(repo.commitOf(oid));
  let stash = $derived(repo.refs?.stashes.find((s) => s.oid === oid) ?? null);
  let off = $derived(repo.detail?.op !== null || repo.busy('index'));
</script>

<PanelBody data-git-scroll data-git-stash={oid} {@attach scrollEdge}>
  {#if !stash}
    <EmptyState scale="row" text={t('git.stash.gone')} />
  {:else}
    <div>
      <h2 class="mb-1 text-title wrap-anywhere select-text">{visibleText(stash.message)}</h2>
      <Tip text={fullTime(stash.at)}>
        {#snippet children({ props })}
          <p {...props} class="text-muted">
            {stash.branch === null
              ? longAge(stash.at, minute.now)
              : t('git.stash.on', {
                  branch: visibleText(stash.branch),
                  age: longAge(stash.at, minute.now),
                })}
          </p>
        {/snippet}
      </Tip>
      <div class="mt-3 flex items-center gap-2" data-git-stash-actions>
        <Button
          variant="primary"
          size="sm"
          icon={Pop}
          disabled={off}
          onclick={() => void repo.act({ op: 'stashPop', oid })}
          data-git-stash-act="pop"
        >
          {t('git.stash.pop')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          icon={ArchiveRestore}
          disabled={off}
          onclick={() => void repo.act({ op: 'stashApply', oid })}
          data-git-stash-act="apply"
        >
          {t('git.stash.apply')}
        </Button>
        <span class="min-w-2 flex-1"></span>
        <IconButton
          variant="danger"
          size="sm"
          icon={Trash2}
          label={t('git.stash.drop')}
          disabled={repo.busy('refs')}
          onclick={() => gitDialogs.open({ kind: 'dropStash', repo, stash })}
          data-git-stash-act="drop"
        />
      </div>
    </div>
    {#if read?.view}
      <CommitFiles
        {projectId}
        {repo}
        files={read.view.files}
        truncated={read.view.filesTruncated}
        source={(e) => ({ kind: 'stash', oid, path: e.path, from: e.from })}
        commit={oid}
      />
    {:else if read?.error}
      <ErrorState
        scale="row"
        text={t('git.details.failed', { reason: read.error.message })}
        actions={[{ label: t('git.tryAgain'), onclick: () => void repo.needCommit(oid) }]}
      />
    {/if}
  {/if}
</PanelBody>
