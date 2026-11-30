<script lang="ts">
  // A commit: its message, who (with whom) and when, its hash and parents, its files as a list or a
  // tree. A merge says so under its message, with what it took in and where ("task/x → main", in
  // their lines' colours, a remote's branch by a cloud), and its parents are Into and From, each
  // with its branch where that is known. The names at the commit are not here: the graph's row has
  // them. What can be done with it is in its menu. The subject is there at once, from the graph.
  // The author's row has, under the pointer or the keys, Filter by them (Find).
  import {
    CardList,
    CopyButton,
    EmptyState,
    ErrorState,
    IconButton,
    KeyValueRow,
    PanelBody,
    Pressable,
    Skeleton,
    Tip,
  } from '$lib/components/ui';
  import { Cloud, GitMerge, ListFilter } from '$lib/components/ui/icons';
  import { fullTime, longAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Author } from '$lib/git/api';
  import { laneColor } from '$lib/git/graph/paths';
  import { branchName, mergeNames } from '$lib/git/merge';
  import { minute } from '$lib/git/minute.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { withoutCoAuthors } from '$lib/git/trailers';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';
  import CommitBody from './CommitBody.svelte';
  import CommitFiles from './CommitFiles.svelte';

  let { projectId, repo, id }: { projectId: string; repo: RepoState; id: string } = $props();
  const t = i18n.t;
  /** Co-authors drawn as marks; the names say all of them. */
  const FACES = 3;

  $effect(() => repo.readCommit(id));
  let read = $derived(repo.commitOf(id));
  let view = $derived(read?.view ?? null);
  let row = $derived(repo.graph.commits[repo.graph.indexOf(id)] ?? null);
  let subject = $derived(view?.subject ?? row?.subject ?? '');
  let author = $derived(view?.author ?? row?.author ?? null);
  let at = $derived(view?.at ?? row?.at ?? null);
  let coAuthors = $derived(view?.coAuthors ?? []);
  /** Its Co-authors row says who its trailers name. */
  let body = $derived(view ? (coAuthors.length > 0 ? withoutCoAuthors(view.body) : view.body) : '');

  let parents = $derived(view?.parents.map((p) => p.id) ?? row?.parents ?? []);
  let merge = $derived(parents.length > 1);
  /** What a merge took in and where, by name where that is known. */
  let names = $derived(
    merge ? mergeNames(id, subject, repo.graph.commits, repo.refs?.locals ?? []) : { from: null, into: null },
  );
  let remotes = $derived(repo.refs?.remotes.map((r) => r.name) ?? []);
  /** The colour of a commit's line in the graph, where it was read. */
  const hueOf = (commit: string | undefined) => {
    const index = commit === undefined ? -1 : repo.graph.indexOf(commit);
    return index < 0 ? null : (repo.graph.cells[index]?.hue ?? null);
  };
  /** Into: the merge's own line; From: the line of what it took in. */
  let hues = $derived({ into: hueOf(id), from: hueOf(parents[1]) });
  /** After a moment what is still on its way has its place. */
  let late = $state(false);
  $effect(() => {
    const timer = setTimeout(() => (late = true), 150);
    return () => clearTimeout(timer);
  });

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
  const person = (p: Author) => [p.name, p.email].filter(Boolean).map(visibleText).join(', ');
</script>

<!-- A branch of a merge: its line's colour, or a cloud and its name without its remote's. -->
{#snippet branch(full: string | null, hue: number | null)}
  {#if full !== null}
    {@const { name, remote } = branchName(full, remotes)}
    <Tip text={remote === null ? '' : visibleText(full)}>
      {#snippet children({ props })}
        <span {...props} class="flex min-w-0 items-center gap-1.5" data-git-merge-branch={full}>
          {#if remote !== null}
            <Cloud size={12} class="shrink-0 text-muted" />
          {:else if hue !== null}
            <span class="dot" style:background-color={laneColor(hue)} aria-hidden="true"></span>
          {/if}
          <span class="truncate text-fg">{visibleText(name)}</span>
        </span>
      {/snippet}
    </Tip>
  {/if}
{/snippet}

<PanelBody data-git-scroll data-git-details={id}>
  {#if gone}
    <EmptyState scale="row" text={t('git.details.gone')} />
  {:else}
    <div>
      <h2 class="mb-1 text-title wrap-anywhere select-text">{visibleText(subject)}</h2>
      {#if merge}
        <div class="mb-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label" data-git-merge>
          <span class="badge" data-git-merge-badge>
            <GitMerge size={12} class="shrink-0 text-muted" />{t('git.details.merge')}
          </span>
          {#if names.from !== null || names.into !== null}
            <span class="flex min-w-0 items-center gap-1.5">
              {@render branch(names.from, hues.from)}
              <span class="text-faint" aria-hidden="true">→</span><span class="sr-only">
                {t('git.details.mergeInto')}
              </span>
              {@render branch(names.into, hues.into)}
            </span>
          {/if}
        </div>
      {/if}
      {#if body !== ''}<CommitBody text={body} />{/if}
    </div>
    <CardList label={t('git.details.title')}>
      {#if author && at !== null}
        {@const by = author}
        <KeyValueRow name={t('git.details.author')} class="group" data-git-author>
          <Tip text={who}>
            {#snippet children({ props })}
              <span {...props} class="flex min-w-0 items-center gap-2">
                <AuthorMark name={author.name} email={author.email} repo={repo.id} commit={id} bare />
                <span class="truncate">{visibleText(author.name)}</span>
              </span>
            {/snippet}
          </Tip>
          <!-- It takes its room only under the pointer or the keys, as a file row's Edit does: out of
               sight it is there, so Tab reaches it. -->
          <span
            class="-ml-2 flex w-0 shrink-0 overflow-hidden group-hover:-mr-1.5 group-hover:ml-0 group-hover:w-auto group-has-focus-visible:-mr-1.5 group-has-focus-visible:ml-0 group-has-focus-visible:w-auto"
            data-find-by-author-room
          >
            <IconButton
              label={t('git.find.byAuthor', { name: visibleText(by.name || by.email) })}
              icon={ListFilter}
              size="xs"
              onclick={() => repo.find.byAuthor(by.name, by.email)}
              data-find-by-author
            />
          </span>
        </KeyValueRow>
        {#if coAuthors.length > 0}
          <!-- Who the message's Co-authored-by lines name, drawn as the author is, on one line. -->
          <KeyValueRow
            name={coAuthors.length === 1 ? t('git.details.coAuthor') : t('git.details.coAuthors')}
            data-git-co-authors
          >
            <Tip text={coAuthors.map(person).join('\n')} lines>
              {#snippet children({ props })}
                <span {...props} class="flex min-w-0 items-center gap-2">
                  <span class="flex shrink-0 -space-x-1">
                    {#each coAuthors.slice(0, FACES) as p, i (i)}
                      <AuthorMark name={p.name} email={p.email} repo={repo.id} bare />
                    {/each}
                  </span>
                  <span class="truncate">
                    {coAuthors.map((p) => visibleText(p.name || p.email)).join(', ')}
                  </span>
                </span>
              {/snippet}
            </Tip>
          </KeyValueRow>
        {/if}
        <KeyValueRow name={t('git.details.when')}>
          <Tip text={fullTime(at)}>
            {#snippet children({ props })}
              <span {...props}>{longAge(at, minute.now)}</span>
            {/snippet}
          </Tip>
        </KeyValueRow>
      {/if}
      <KeyValueRow name={t('git.details.hash')}>
        <CopyButton text={id} label={t('git.details.copyHash')} mark data-git-hash>
          <span class="mono">{id.slice(0, 7)}</span>
        </CopyButton>
      </KeyValueRow>
      {#if view}
        {#each view.parents as parent, i (parent.id)}
          {@const name = merge ? (i === 0 ? names.into : i === 1 ? names.from : null) : null}
          <KeyValueRow
            name={merge ? t(i === 0 ? 'git.details.into' : 'git.details.from') : t('git.details.parent')}
          >
            <span class="flex min-w-0 items-center gap-2">
              {#if name !== null}{@render branch(name, i === 0 ? hues.into : hues.from)}{/if}
              <Tip text={visibleText(parent.subject)}>
                {#snippet children({ props })}
                  <Pressable
                    {...props}
                    class="mono shrink-0 cursor-pointer rounded-xs decoration-1 underline-offset-3 over:underline"
                    onclick={() => repo.show(parent.id)}
                    data-git-parent={parent.id}
                  >
                    {parent.id.slice(0, 7)}
                  </Pressable>
                {/snippet}
              </Tip>
            </span>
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
        against={merge ? names.into : null}
        files={view.files}
        truncated={view.filesTruncated}
        source={(e) => ({ kind: 'commit', id, path: e.path, from: e.from })}
        commit={id}
      />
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

<style>
  .badge {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    height: 20px;
    padding: 0 6px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-xs);
    color: var(--fg-muted);
    font-size: var(--fs-caption);
  }
  .dot {
    width: 8px;
    height: 8px;
    flex-shrink: 0;
    border-radius: 9999px;
  }
</style>
