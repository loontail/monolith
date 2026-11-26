<script lang="ts">
  // A stash (docs/design/redesign/git.md 2.9b): its message, where it was made, its files, and what can be
  // done with it.
  import { Button, EmptyState, ErrorState, PanelBody, Skeleton, Tip } from '$lib/components/ui';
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

<PanelBody data-git-scroll data-git-stash={oid}>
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
    {:else}
      <Skeleton lines={3} label={t('git.details.reading')} />
    {/if}
    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={off} onclick={() => void repo.act({ op: 'stashPop', oid })}>
        {t('git.stash.pop')}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={off}
        onclick={() => void repo.act({ op: 'stashApply', oid })}
      >
        {t('git.stash.apply')}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={repo.busy('refs')}
        onclick={() => gitDialogs.open({ kind: 'dropStash', repo, stash })}
      >
        {t('git.stash.drop')}
      </Button>
    </div>
  {/if}
</PanelBody>
