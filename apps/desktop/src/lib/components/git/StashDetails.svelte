<script lang="ts">
  // A stash: its message, then its facts, each named: the branch and the commit it was made on (the
  // commit a link to it in the graph), and when it was made. One line, then its files. What can be
  // done with it (Pop, Apply, and the rest in its menu) is in the pane's head, in one place however
  // many files there are.
  import { CutText, EmptyState, ErrorState, PanelBody, Pressable, scrollEdge, Tip } from '$lib/components/ui';
  import { fullTime, longAge, mediumTime } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import { minute } from '$lib/git/minute.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import CommitFiles from './CommitFiles.svelte';

  let { projectId, repo, oid }: { projectId: string; repo: RepoState; oid: string } = $props();
  const t = i18n.t;

  $effect(() => repo.readCommit(oid));
  let read = $derived(repo.commitOf(oid));
  let stash = $derived(repo.refs?.stashes.find((s) => s.oid === oid) ?? null);
  /** The subject of the commit it was made on, the tooltip of its hash. */
  let baseSubject = $derived(
    stash?.base ? (repo.graph.commits[repo.graph.indexOf(stash.base)]?.subject ?? '') : '',
  );
  /** The words around the branch and the hash: "{branch} at {hash}". */
  const pieces = (text: string) => text.split(/(\{\w+\})/u).filter((piece) => piece.trim() !== '');
</script>

{#snippet base(commit: string)}
  <Tip text={visibleText(baseSubject)}>
    {#snippet children({ props })}
      <Pressable
        {...props}
        class="shrink-0 rounded-xs font-mono text-code text-accent-text decoration-1 underline-offset-2 over:underline"
        onclick={() => repo.show(commit)}
        data-git-stash-base={commit}
      >
        {commit.slice(0, 7)}
      </Pressable>
    {/snippet}
  </Tip>
{/snippet}

<PanelBody data-git-scroll data-git-stash={oid} {@attach scrollEdge}>
  {#if !stash}
    <EmptyState scale="row" text={t('git.stash.gone')} />
  {:else}
    {@const made = stash}
    <div class="flex flex-col">
      <h2 class="text-subject wrap-anywhere text-fg select-text" data-git-subject>
        {visibleText(made.message)}
      </h2>
      <dl
        class="mt-3 grid grid-cols-[minmax(56px,max-content)_minmax(0,1fr)] gap-x-3 text-row text-fg"
        data-git-facts
      >
        {#if made.branch !== null || made.base}
          <div class="col-span-2 grid min-h-6 grid-cols-subgrid" data-git-fact="on">
            <dt class="flex h-6 items-center text-label text-faint">{t('git.stash.on')}</dt>
            <dd class="flex min-h-6 min-w-0 items-center gap-1.5 text-muted" data-git-stash-on>
              {#if made.branch !== null && made.base}
                {#each pieces(t('git.stash.onValue')) as piece, i (i)}
                  {#if piece === '{branch}'}
                    <CutText text={visibleText(made.branch)} tip class="min-w-0 font-medium text-fg" />
                  {:else if piece === '{hash}'}
                    {@render base(made.base)}
                  {:else}
                    <span class="shrink-0 whitespace-nowrap">{piece}</span>
                  {/if}
                {/each}
              {:else if made.branch !== null}
                <CutText text={visibleText(made.branch)} tip class="min-w-0 font-medium text-fg" />
              {:else if made.base}
                {@render base(made.base)}
              {/if}
            </dd>
          </div>
        {/if}
        <div class="col-span-2 grid min-h-6 grid-cols-subgrid" data-git-fact="made">
          <dt class="flex h-6 items-center text-label text-faint">{t('git.stash.made')}</dt>
          <Tip text={fullTime(made.at)}>
            {#snippet children({ props })}
              <dd
                {...props}
                class="flex min-h-6 min-w-0 items-center gap-1 whitespace-nowrap tabular-nums"
                data-git-stash-made
              >
                <span class="shrink-0 text-muted">{longAge(made.at, minute.now)}</span>
                <span class="shrink-0 text-faint" aria-hidden="true">·</span>
                <CutText text={mediumTime(made.at)} class="min-w-0 text-faint" />
              </dd>
            {/snippet}
          </Tip>
        </div>
      </dl>
      <!-- The one line of the column, from edge to edge: under the island's ring at its ends. As
           much air under it as over it, 16 px, to the files. -->
      <hr class="-mx-4 mt-4 -mb-0.5 border-line" data-git-rule />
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
