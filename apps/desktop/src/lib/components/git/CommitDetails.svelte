<script lang="ts">
  // A commit (docs/design/redesign/git.md 2.6): its message, who and when, its files, and what can be done
  // with it. The subject is there at once, from the graph.
  import {
    Button,
    CardList,
    copied,
    EmptyState,
    ErrorState,
    KeyValueRow,
    PanelBody,
    Pressable,
    Skeleton,
    Tip,
  } from '$lib/components/ui';
  import { Check } from '$lib/components/ui/icons';
  import { fullTime, longAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import { minute } from '$lib/git/minute.svelte';
  import { cherryPick } from '$lib/git/pick';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';
  import CommitBody from './CommitBody.svelte';
  import CommitFiles from './CommitFiles.svelte';

  let { projectId, repo, id }: { projectId: string; repo: RepoState; id: string } = $props();
  const t = i18n.t;
  const hash = copied();

  $effect(() => repo.readCommit(id));
  let read = $derived(repo.commitOf(id));
  let view = $derived(read?.view ?? null);
  let row = $derived(repo.graph.commits[repo.graph.indexOf(id)] ?? null);
  let subject = $derived(view?.subject ?? row?.subject ?? '');
  let author = $derived(view?.author ?? row?.author ?? null);
  let at = $derived(view?.at ?? row?.at ?? null);

  /** After a moment what is still on its way has its place. */
  let late = $state(false);
  $effect(() => {
    const timer = setTimeout(() => (late = true), 150);
    return () => clearTimeout(timer);
  });

  let branch = $derived(visibleText(repo.head?.label ?? ''));
  let free = $derived(repo.detail?.op === null);
  let gone = $derived(read?.error?.code === 'gone' || read?.error?.code === 'invalid');
  let who = $derived.by(() => {
    if (!author) return '';
    const lines = [visibleText(author.email)];
    if (view?.committer)
      lines.push(
        t('git.details.committer', {
          name: visibleText(view.committer.name),
          email: visibleText(view.committer.email),
        }),
      );
    return lines.filter(Boolean).join('\n');
  });
</script>

<PanelBody data-git-scroll data-git-details={id}>
  {#if gone}
    <EmptyState scale="row" text={t('git.details.gone')} />
  {:else}
    <div>
      <h2 class="mb-1 text-title wrap-anywhere select-text">{visibleText(subject)}</h2>
      {#if view && view.body !== ''}<CommitBody text={view.body} />{/if}
    </div>
    <CardList label={t('git.details.title')}>
      {#if author && at !== null}
        <KeyValueRow name={t('git.details.author')}>
          <Tip text={who}>
            {#snippet children({ props })}
              <span {...props} class="flex min-w-0 items-center gap-2">
                <AuthorMark name={author.name} email={author.email} bare />
                <span class="truncate">{visibleText(author.name)}</span>
              </span>
            {/snippet}
          </Tip>
        </KeyValueRow>
        <KeyValueRow name={t('git.details.when')}>
          <Tip text={fullTime(at)}>
            {#snippet children({ props })}
              <span {...props}>{longAge(at, minute.now)}</span>
            {/snippet}
          </Tip>
        </KeyValueRow>
      {/if}
      <KeyValueRow name={t('git.details.hash')}>
        {#if hash.on}<Check size={13} class="text-muted" />{/if}
        <Tip text={t('git.details.copyHash')}>
          {#snippet children({ props })}
            <Pressable
              {...props}
              class="rounded-xs mono over:underline"
              onclick={() => void hash.write(id)}
              data-git-hash
            >
              {id.slice(0, 7)}
            </Pressable>
          {/snippet}
        </Tip>
      </KeyValueRow>
      {#if view}
        {#each view.parents as parent (parent.id)}
          <KeyValueRow name={t('git.details.parent')}>
            <Tip text={visibleText(parent.subject)}>
              {#snippet children({ props })}
                <Pressable
                  {...props}
                  class="rounded-xs mono over:underline"
                  onclick={() => repo.show(parent.id)}
                >
                  {parent.id.slice(0, 7)}
                </Pressable>
              {/snippet}
            </Tip>
          </KeyValueRow>
        {:else}
          <KeyValueRow name={t('git.details.parent')} value={t('git.details.noParent')} tone="muted" />
        {/each}
      {/if}
    </CardList>
    {#if view}
      <CommitFiles
        {projectId}
        {repo}
        files={view.files}
        truncated={view.filesTruncated}
        source={(e) => ({ kind: 'commit', id, path: e.path, from: e.from })}
        commit={id}
      />
      <div class="flex flex-wrap items-center gap-2" data-git-commit-actions>
        <Button
          size="sm"
          onclick={(e: MouseEvent & { currentTarget: HTMLButtonElement }) =>
            gitUi.toggleNewBranch({
              repo,
              start: id,
              from: id.slice(0, 7),
              anchor: e.currentTarget,
              align: 'start',
            })}
        >
          {t('git.details.branchHere')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          why={view.inHead ? undefined : t('git.why.notHere', { branch })}
          disabled={!free || repo.busy('index')}
          onclick={() => void repo.act({ op: 'revert', commit: id })}
        >
          {t('git.details.revert')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!free || repo.busy('index')}
          onclick={(e: MouseEvent & { currentTarget: HTMLButtonElement }) =>
            void cherryPick(repo, id, e.currentTarget)}
        >
          {t('git.details.pick')}
        </Button>
      </div>
    {:else if read?.error}
      <ErrorState
        scale="row"
        text={t('git.details.failed', { reason: read.error.message })}
        actions={[{ label: t('git.tryAgain'), onclick: () => void repo.needCommit(id) }]}
      />
    {:else if late}
      <Skeleton lines={3} label={t('git.details.reading')} />
    {/if}
  {/if}
</PanelBody>
