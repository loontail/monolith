<script lang="ts">
  // A commit: its message, then three lines of text where a table of facts was. Who wrote it (with
  // whom) and when; for a merge only, what it took in and where ("Merged task/x into main · 3
  // commits": a remote's branch by a cloud, a name no branch has now faint, a commit's hash where
  // none is known; an octopus by how many); its hash to copy and its parents, each a link. Then its
  // files as a list or a tree. Its title is what its subject says past the names ("Merge branch 'x':
  // what it brought"), where it says more. The pane's head says "Commit"; the names at the commit are
  // not here: the graph's row has them. What can be done with it is in its menu; until it is read
  // the column keeps what it showed. The author has, under the pointer or the keys, Filter by them
  // (Find), and the committer in the name's tooltip.
  import {
    CopyButton,
    CutText,
    EmptyState,
    ErrorState,
    IconButton,
    PanelBody,
    Pressable,
    scrollEdge,
    Tip,
  } from '$lib/components/ui';
  import { Cloud, ListFilter } from '$lib/components/ui/icons';
  import { fullTime, longAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Author } from '$lib/git/api';
  import { branchesOf, branchHere, branchName, mergeNames, type MergeNames } from '$lib/git/merge';
  import { minute } from '$lib/git/minute.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { bodyParts, withoutCoAuthors } from '$lib/git/trailers';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';
  import CommitBody from './CommitBody.svelte';
  import CommitFiles from './CommitFiles.svelte';

  let { projectId, repo, id }: { projectId: string; repo: RepoState; id: string } = $props();
  const t = i18n.t;
  /** Co-authors drawn as marks, and named; past them "and N more", all of them in the tooltip. */
  const FACES = 3;
  /** Parents of an octopus named by their hashes; past them "+N". */
  const PARENTS = 2;
  const NONE: MergeNames = { from: null, into: null, summary: null };

  $effect(() => repo.readCommit(id));
  let read = $derived(repo.commitOf(id));
  let view = $derived(read?.view ?? null);
  let row = $derived(repo.graph.commits[repo.graph.indexOf(id)] ?? null);
  let subject = $derived(view?.subject ?? row?.subject ?? '');
  let author = $derived(view?.author ?? row?.author ?? null);
  let at = $derived(view?.at ?? row?.at ?? null);
  let coAuthors = $derived(view?.coAuthors ?? []);
  /** Git's comment lines at its end apart; the first line names whom its trailers name. */
  let parts = $derived(bodyParts(view?.body ?? ''));
  let body = $derived(coAuthors.length > 0 ? withoutCoAuthors(parts.text) : parts.text);

  let parents = $derived(view?.parents.map((p) => p.id) ?? row?.parents ?? []);
  let merge = $derived(parents.length > 1);
  let octopus = $derived(parents.length > 2);
  /** What a merge took in and where, by name where that is known, and what it says it brought. */
  let names = $derived(merge ? mergeNames(id, subject, repo.graph.commits, repo.refs?.locals ?? []) : NONE);
  let title = $derived(names.summary ?? subject);
  let remotes = $derived(repo.refs?.remotes.map((r) => r.name) ?? []);
  /** A branch has the name now; until the refs are read, it is taken to. */
  const here = (name: string) => repo.refs === null || branchHere(name, repo.refs.locals, repo.refs.remotes);
  let brought = $derived(
    view?.broughtIn == null
      ? null
      : view.broughtIn === 1
        ? t('git.details.commits.one')
        : t('git.details.commits.many', { n: view.broughtIn }),
  );
  /** What an octopus took in: the branches its subject names, else its parents' hashes. */
  let tookIn = $derived.by(() => {
    if (!octopus) return '';
    const named = branchesOf(subject);
    return (named.length > 0 ? named : parents.slice(1).map((p) => p.slice(0, 7)))
      .map(visibleText)
      .join(', ');
  });
  let gone = $derived(read?.error?.code === 'gone' || read?.error?.code === 'invalid');
  /** The author's name is cut: the tooltip says it whole. */
  let authorCut = $state(false);
  let who = $derived.by(() => {
    if (!author) return '';
    const lines = [authorCut ? visibleText(author.name) : '', visibleText(author.email)];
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
  /**
   * The least the co-authors take where the line is short: their faces (20 px, each over the one
   * before by 4) and an ellipsis after them. Their names give way first, then the author's.
   */
  let coAuthorsLeast = $derived(16 * Math.min(coAuthors.length, FACES) + 4 + 6 + 12);
  /** "Kim", "Kim and Lee", "Kim, Lee and Ann", "Kim, Lee and 2 more". */
  let withWhom = $derived.by(() => {
    const all = coAuthors.map((p) => visibleText(p.name || p.email));
    if (all.length <= 1) return all[0] ?? '';
    if (all.length > FACES)
      return t('git.details.andMore', { names: all.slice(0, 2).join(', '), n: all.length - 2 });
    return t('git.details.and', { names: all.slice(0, -1).join(', '), last: all.at(-1) ?? '' });
  });
  /** The words around the name of what the files are against. */
  let against = $derived(t('git.files.against').split('{name}'));
  /**
   * A message's words and the places of its names, in their order: "Merged ", "{from}", " into "…
   * The words keep their spaces, which the line's gaps stand for on screen and its text needs.
   */
  const pieces = (text: string) => text.split(/(\{\w+\})/u).filter((piece) => piece.trim() !== '');
</script>

<!-- A branch of a merge: its name, a remote's by a cloud and without its remote's; faint where no
     branch has the name now, its tooltip the whole name and why. Both names give way alike. -->
{#snippet branch(full: string)}
  {@const { name, remote } = branchName(full, remotes)}
  {@const known = here(full)}
  <Tip
    text={known
      ? remote !== null
        ? visibleText(full)
        : ''
      : `${visibleText(full)}\n${t('git.details.noBranchTip')}`}
    lines={!known}
  >
    {#snippet children({ props })}
      <span
        {...props}
        class={['flex min-w-0 items-center gap-1', known ? 'font-medium text-fg' : 'text-faint']}
        data-git-merge-branch={full}
        data-git-no-branch={known ? undefined : ''}
      >
        {#if remote !== null}<Cloud size={12} class="shrink-0 text-muted" />{/if}
        <CutText text={visibleText(name)} tip={known && remote === null} />
      </span>
    {/snippet}
  </Tip>
{/snippet}

<!-- A side of a merge: its branch, else the commit. -->
{#snippet side(full: string | null, commit: string | undefined)}
  {#if full !== null}
    {@render branch(full)}
  {:else if commit !== undefined}
    <span class="mono shrink-0 text-fg" data-git-merge-commit={commit}>{commit.slice(0, 7)}</span>
  {/if}
{/snippet}

{#snippet parent(oid: string, subject: string)}
  <Tip text={visibleText(subject)}>
    {#snippet children({ props })}
      <Pressable
        {...props}
        class="link mono shrink-0 rounded-xs"
        onclick={() => repo.show(oid)}
        data-git-parent={oid}
      >
        {oid.slice(0, 7)}
      </Pressable>
    {/snippet}
  </Tip>
{/snippet}

<!-- Under the files' head: they are against the first parent, the branch it went into before. -->
{#snippet base()}
  <p class="-mt-0.5 min-w-0 truncate pl-0.5 text-caption leading-4 text-faint" data-git-files-against>
    {against[0]}{#if names.into !== null}<b class="font-medium text-muted">
        {visibleText(branchName(names.into, remotes).name)}
      </b>{:else}<b class="mono font-medium text-muted">{parents[0]?.slice(0, 7)}</b>{/if}{against[1]}
  </p>
{/snippet}

<PanelBody data-git-scroll data-git-details={id} {@attach scrollEdge}>
  {#if gone}
    <EmptyState scale="row" text={t('git.details.gone')} />
  {:else}
    <div>
      <h2 class="mb-1 text-title wrap-anywhere select-text">{visibleText(title)}</h2>
      {#if body !== '' || parts.comments !== ''}<CommitBody text={body} comments={parts.comments} />{/if}
      <div class="mt-2 grid gap-0.5 text-row text-muted" data-git-facts>
        {#if author && at !== null}
          {@const by = author}
          <!-- Who and when. -->
          <p class="group flex h-6 min-w-0 items-center gap-1.5" data-git-author>
            <Tip text={who}>
              {#snippet children({ props })}
                <span {...props} class="flex min-w-0 shrink items-center gap-1.5">
                  <AuthorMark name={by.name} email={by.email} repo={repo.id} commit={id} bare />
                  <CutText text={visibleText(by.name)} bind:cut={authorCut} class="font-medium text-fg" />
                </span>
              {/snippet}
            </Tip>
            <!-- It takes its room only under the pointer or the keys, as a file row's Edit does: out
                 of sight it is there, so Tab reaches it. -->
            <span
              class="-ml-1.5 flex w-0 shrink-0 overflow-hidden group-hover:ml-0 group-hover:w-auto group-has-focus-visible:ml-0 group-has-focus-visible:w-auto"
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
            {#if coAuthors.length > 0}
              <span class="shrink-0">{t('git.details.with')}</span>
              <!-- Whom the message's Co-authored-by lines name, drawn as the author is. Short of room
                   their names give way before the author's does, down to their faces. -->
              <Tip text={coAuthors.map(person).join('\n')} lines>
                {#snippet children({ props })}
                  <span
                    {...props}
                    class="flex shrink-[999] items-center gap-1.5"
                    style:min-width="{coAuthorsLeast}px"
                    data-git-co-authors
                  >
                    <span class="flex shrink-0 -space-x-1">
                      {#each coAuthors.slice(0, FACES) as p, i (i)}
                        <AuthorMark name={p.name} email={p.email} repo={repo.id} bare />
                      {/each}
                    </span>
                    <CutText text={withWhom} class="font-medium text-fg" />
                  </span>
                {/snippet}
              </Tip>
            {/if}
            <span class="shrink-0" aria-hidden="true">·</span>
            <Tip text={fullTime(at)}>
              {#snippet children({ props })}
                <span {...props} class="shrink-0 whitespace-nowrap" data-git-when>
                  {longAge(at, minute.now)}
                </span>
              {/snippet}
            </Tip>
          </p>
        {/if}
        {#if merge}
          <!-- What it took in and where. -->
          <p class="flex h-6 min-w-0 items-center gap-1.5" data-git-merge>
            {#if octopus}
              {#each pieces(t('git.details.mergedMany', { n: parents.length - 1 })) as piece, i (i)}
                {#if piece === '{into}'}
                  <span class="flex min-w-0">
                    {@render side(names.into, parents[0])}
                  </span>
                {:else}
                  <Tip text={tookIn}>
                    {#snippet children({ props })}
                      <span {...props} class="shrink-0 whitespace-nowrap" data-git-merge-many>{piece}</span>
                    {/snippet}
                  </Tip>
                {/if}
              {/each}
            {:else}
              {#each pieces(t('git.details.merged')) as piece, i (i)}
                {#if piece === '{from}'}
                  {@render side(names.from, parents[1])}
                {:else if piece === '{into}'}
                  <span class="flex min-w-0">
                    {@render side(names.into, parents[0])}
                  </span>
                {:else}
                  <span class="shrink-0 whitespace-nowrap">{piece}</span>
                {/if}
              {/each}
            {/if}
            {#if brought !== null}
              <span class="shrink-0" aria-hidden="true"> · </span>
              <span class="shrink-0 whitespace-nowrap" data-git-brought-in>{brought}</span>
            {/if}
          </p>
        {/if}
        <!-- Its hash, and its parents. -->
        <p class="flex h-6 min-w-0 items-center gap-1.5">
          <CopyButton text={id} label={t('git.details.copyHash')} mark data-git-hash>
            <span class="mono text-fg">{id.slice(0, 7)}</span>
          </CopyButton>
          {#if view}
            <span class="shrink-0" aria-hidden="true">·</span>
            {#if view.parents.length === 0}
              <span class="shrink-0" data-git-no-parent>{t('git.details.noParent')}</span>
            {:else}
              <span class="shrink-0">
                {view.parents.length === 1 ? t('git.details.parent') : t('git.details.parents')}
              </span>
              {#each view.parents.slice(0, PARENTS) as p (p.id)}{@render parent(p.id, p.subject)}{/each}
              {#if view.parents.length > PARENTS}
                {@const rest = view.parents.slice(PARENTS)}
                <Tip text={rest.map((p) => `${p.id.slice(0, 7)} ${visibleText(p.subject)}`).join('\n')} lines>
                  {#snippet children({ props })}
                    <span {...props} class="shrink-0 tabular-nums" data-git-parents-more={rest.length}>
                      {t('git.details.moreParents', { n: rest.length })}
                    </span>
                  {/snippet}
                </Tip>
              {/if}
            {/if}
          {/if}
        </p>
      </div>
    </div>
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
    {/if}
  {/if}
</PanelBody>
