<script lang="ts">
  // A commit: its message, who (with whom) and when, its hash and parents, its files as a list or a
  // tree. A merge says so over its title, with what it took in and where ("task/x → main", in their
  // lines' colours, a remote's branch by a cloud, a commit's hash where the subject names no branch);
  // its title is what its subject says past the names ("Merge branch 'x': what it brought"), where it
  // says more. Its parents are Into and From, each with its branch where that is known, faint and
  // marked where no branch has that name now; Brought in counts the commits it took in, and its files
  // say what they are against. The names at the commit are not here: the graph's row has them. What
  // can be done with it is in its menu. The subject is there at once, from the graph. The author's
  // row has, under the pointer or the keys, Filter by them (Find).
  import {
    CardList,
    CopyButton,
    EmptyState,
    ErrorState,
    fullText,
    IconButton,
    KeyValueRow,
    PanelBody,
    Pressable,
    Skeleton,
    Tag,
    Tip,
  } from '$lib/components/ui';
  import { Cloud, GitMerge, ListFilter } from '$lib/components/ui/icons';
  import { fullTime, longAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Author } from '$lib/git/api';
  import { laneColor } from '$lib/git/graph/paths';
  import { branchHere, branchName, mergeNames, type MergeNames } from '$lib/git/merge';
  import { minute } from '$lib/git/minute.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { bodyParts, withoutCoAuthors } from '$lib/git/trailers';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';
  import CommitBody from './CommitBody.svelte';
  import CommitFiles from './CommitFiles.svelte';

  let { projectId, repo, id }: { projectId: string; repo: RepoState; id: string } = $props();
  const t = i18n.t;
  /** Co-authors drawn as marks; the names say all of them. */
  const FACES = 3;
  const NONE: MergeNames = { from: null, into: null, summary: null };

  $effect(() => repo.readCommit(id));
  let read = $derived(repo.commitOf(id));
  let view = $derived(read?.view ?? null);
  let row = $derived(repo.graph.commits[repo.graph.indexOf(id)] ?? null);
  let subject = $derived(view?.subject ?? row?.subject ?? '');
  let author = $derived(view?.author ?? row?.author ?? null);
  let at = $derived(view?.at ?? row?.at ?? null);
  let coAuthors = $derived(view?.coAuthors ?? []);
  /** Git's comment lines at its end apart; its Co-authors row says who its trailers name. */
  let parts = $derived(bodyParts(view?.body ?? ''));
  let body = $derived(coAuthors.length > 0 ? withoutCoAuthors(parts.text) : parts.text);

  let parents = $derived(view?.parents.map((p) => p.id) ?? row?.parents ?? []);
  let merge = $derived(parents.length > 1);
  /** What a merge took in and where, by name where that is known, and what it says it brought. */
  let names = $derived(merge ? mergeNames(id, subject, repo.graph.commits, repo.refs?.locals ?? []) : NONE);
  let title = $derived(names.summary ?? subject);
  let remotes = $derived(repo.refs?.remotes.map((r) => r.name) ?? []);
  /** A branch has the name now; until the refs are read, it is taken to. */
  const here = (name: string) => repo.refs === null || branchHere(name, repo.refs.locals, repo.refs.remotes);
  /** The colour of a commit's line in the graph, where it was read. */
  const hueOf = (commit: string | undefined) => {
    const index = commit === undefined ? -1 : repo.graph.indexOf(commit);
    return index < 0 ? null : (repo.graph.cells[index]?.hue ?? null);
  };
  /** Into: the merge's own line; From: the line of what it took in. */
  let hues = $derived({ into: hueOf(id), from: hueOf(parents[1]) });
  let brought = $derived(
    view?.broughtIn == null
      ? null
      : view.broughtIn === 1
        ? t('git.details.commits.one')
        : t('git.details.commits.many', { n: view.broughtIn }),
  );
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
  /** The words around the name of what the files are against. */
  let against = $derived(t('git.files.against').split('{name}'));
</script>

<!-- A branch of a merge: its line's colour, or a cloud and its name without its remote's; faint where
     no branch has the name now. -->
{#snippet branch(full: string, hue: number | null)}
  {@const { name, remote } = branchName(full, remotes)}
  {@const tone = here(full) ? 'text-fg' : 'text-faint'}
  {#if remote !== null}
    <Tip text={visibleText(full)}>
      {#snippet children({ props })}
        <span {...props} class="flex min-w-0 items-center gap-1.5" data-git-merge-branch={full}>
          <Cloud size={12} class="shrink-0 text-muted" />
          <span class={['truncate', tone]}>{visibleText(name)}</span>
        </span>
      {/snippet}
    </Tip>
  {:else}
    <span class="flex min-w-0 items-center gap-1.5" data-git-merge-branch={full}>
      {#if hue !== null}<span class="dot" style:background-color={laneColor(hue)} aria-hidden="true"
        ></span>{/if}
      <span class={['truncate', tone]} use:fullText>{visibleText(name)}</span>
    </span>
  {/if}
{/snippet}

<!-- A side of a merge over its title: its branch, else the commit. -->
{#snippet side(full: string | null, commit: string | undefined, hue: number | null)}
  {#if full !== null}
    {@render branch(full, hue)}
  {:else if commit !== undefined}
    <span class="flex shrink-0 items-center gap-1.5" data-git-merge-commit={commit}>
      {#if hue !== null}<span class="dot" style:background-color={laneColor(hue)} aria-hidden="true"
        ></span>{/if}
      <span class="mono text-muted">{commit.slice(0, 7)}</span>
    </span>
  {/if}
{/snippet}

<!-- Under the files' head: they are against the first parent, the branch it went into before. -->
{#snippet base()}
  <p class="-mt-0.5 min-w-0 truncate pl-0.5 text-caption leading-4 text-faint" data-git-files-against>
    {against[0]}{#if hues.into !== null}<span
        class="dot small"
        style:background-color={laneColor(hues.into)}
        aria-hidden="true"
      ></span>{/if}{#if names.into !== null}<b class="font-medium text-muted">
        {visibleText(branchName(names.into, remotes).name)}
      </b>{:else}<b class="mono font-medium text-muted">{parents[0]?.slice(0, 7)}</b>{/if}{against[1]}
  </p>
{/snippet}

<PanelBody data-git-scroll data-git-details={id}>
  {#if gone}
    <EmptyState scale="row" text={t('git.details.gone')} />
  {:else}
    <div>
      {#if merge}
        <div class="mb-1.5 flex min-w-0 items-center gap-2 text-label" data-git-merge>
          <span class="badge" data-git-merge-badge>
            <GitMerge size={12} class="shrink-0 text-muted" />{t('git.details.merge')}
          </span>
          <span class="flex min-w-0 items-center gap-1.5">
            {@render side(names.from, parents[1], hues.from)}
            <span class="shrink-0 text-faint" aria-hidden="true">→</span><span class="sr-only">
              {t('git.details.mergeInto')}
            </span>
            <span class="flex max-w-[50%] min-w-0 shrink-0">
              {@render side(names.into, parents[0], hues.into)}
            </span>
          </span>
        </div>
      {/if}
      <h2 class="mb-1 text-title wrap-anywhere select-text">{visibleText(title)}</h2>
      {#if body !== '' || parts.comments !== ''}<CommitBody text={body} comments={parts.comments} />{/if}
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
            data-git-side={merge ? (i === 0 ? 'into' : 'from') : undefined}
          >
            <span class="flex min-w-0 items-center gap-2">
              {#if name !== null}
                {@render branch(name, i === 0 ? hues.into : hues.from)}
                {#if !here(name)}
                  <Tip text={t('git.details.noBranchTip')}>
                    {#snippet children({ props })}
                      <Tag {...props} text={t('git.details.noBranch')} data-git-no-branch />
                    {/snippet}
                  </Tip>
                {/if}
              {:else if merge && i < 2}
                <span class="truncate text-faint">{t('git.details.noName')}</span>
              {/if}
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
        {#if merge && brought !== null}
          <KeyValueRow name={t('git.details.broughtIn')} value={brought} data-git-brought-in />
        {/if}
      {/if}
    </CardList>
    {#if view}
      <CommitFiles
        {projectId}
        {repo}
        note={merge ? base : undefined}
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
  .dot.small {
    display: inline-block;
    width: 7px;
    height: 7px;
    margin: 0 4px 1px 2px;
    vertical-align: middle;
  }
</style>
