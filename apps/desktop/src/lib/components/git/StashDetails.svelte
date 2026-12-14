<script lang="ts">
  // A stash: its message on the column's ground, then its facts, a section of rows as a commit's are,
  // each its icon in one column: the branch and the commit it was made on (the commit a link to it in
  // the graph), and when it was made. Then its files, the next section, a line between the two. What
  // can be done with it (Pop, Apply, and the rest in its menu) is in the pane's head, in one place
  // however many files there are.
  import {
    CutText,
    EmptyState,
    ErrorState,
    type IconComponent,
    PanelBody,
    Pressable,
    scrollEdge,
    Tip,
  } from '@monolith/design-system';
  import { Branch, Clock } from '@monolith/design-system/icons';
  import { fullTime, longAge, mediumTime } from '$lib/age';
  import { visibleText } from '@monolith/design-system/visibleText';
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

<!-- An icon of the facts' column: what the row is, said to a screen reader. -->
{#snippet icon(Icon: IconComponent, label: string)}
  <span class="grid size-3.5 shrink-0 place-items-center text-faint" role="img" aria-label={label}>
    <Icon size={14} />
  </span>
{/snippet}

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

<PanelBody sections data-git-scroll data-git-stash={oid} {@attach scrollEdge}>
  {#if !stash}
    <EmptyState scale="row" text={t('git.stash.gone')} class="mx-2.5" />
  {:else}
    {@const made = stash}
    <!-- Its message on the column's ground, on the panel's 16 px line; 14 px over its facts. -->
    <div class="mx-2.5 pt-2 pb-1.5" data-git-message>
      <h2 class="text-subject wrap-anywhere text-fg select-text" data-git-subject>
        {visibleText(made.message)}
      </h2>
    </div>
    <!-- Its facts, a section: rows of 30, 2 px in and 2 apart, each its icon on the panel's 16 px
         line. -->
    <div class="group-section gap-0.5 text-row text-fg" data-group-section data-git-facts>
      {#if made.branch !== null || made.base}
        <div class="flex min-h-row min-w-0 items-center gap-icon px-2" data-git-fact="on">
          {@render icon(Branch, t('git.stash.on'))}
          <span class="flex min-w-0 flex-1 items-center gap-1.5 text-muted" data-git-stash-on>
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
          </span>
        </div>
      {/if}
      <div class="flex min-h-row min-w-0 items-center gap-icon px-2" data-git-fact="made">
        {@render icon(Clock, t('git.stash.made'))}
        <Tip text={fullTime(made.at)}>
          {#snippet children({ props })}
            <span
              {...props}
              class="flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap tabular-nums"
              data-git-stash-made
            >
              <span class="shrink-0 text-muted">{longAge(made.at, minute.now)}</span>
              <span class="shrink-0 text-faint" aria-hidden="true">·</span>
              <CutText text={mediumTime(made.at)} class="min-w-0 text-faint" />
            </span>
          {/snippet}
        </Tip>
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
        class="mx-2.5"
      />
    {/if}
  {/if}
</PanelBody>
