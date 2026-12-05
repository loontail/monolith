<script lang="ts">
  // A commit, from what it says to what it changed. Its subject (for a merge what its subject says
  // past the names, "Merge branch 'x': what it brought", where it says more) and its body. Then who
  // wrote it (with whom) and when, and its facts, each named: for a merge what it took in and where
  // ("task/x into main · 3 commits": a remote's branch by a cloud, a name no branch has now faint, a
  // commit's hash where none is known; an octopus by how many), its parents, each a link, and the
  // names that point at it, whole. One line, then its files as a list or a tree. Its hash to copy and
  // its menu are in the pane's head. Until it is read the column keeps what it showed; what the
  // graph's row has (subject, author, parents) shows at once. The author has, under the pointer or
  // the keys, Filter by them (Find), and the committer in the name's tooltip.
  import type { Snippet } from 'svelte';
  import {
    CutText,
    EmptyState,
    ErrorState,
    IconButton,
    PanelBody,
    Pressable,
    RefPill,
    scrollEdge,
    Tip,
  } from '$lib/components/ui';
  import { Cloud, ListFilter } from '$lib/components/ui/icons';
  import { fullTime, longAge, mediumTime } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Author, Tip as RefTip } from '$lib/git/api';
  import { branchesOf, branchHere, branchName, mergeNames, type MergeNames } from '$lib/git/merge';
  import { minute } from '$lib/git/minute.svelte';
  import { openRef } from '$lib/git/open';
  import { keyOfTip, refLabels, rowOfTip, tipsByCommit } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { bodyParts, withoutCoAuthors } from '$lib/git/trailers';
  import { refPill } from '$lib/git/words';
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
  const rowOf = (oid: string) => repo.graph.commits[repo.graph.indexOf(oid)] ?? null;
  let row = $derived(rowOf(id));
  let subject = $derived(view?.subject ?? row?.subject ?? '');
  let author = $derived(view?.author ?? row?.author ?? null);
  let at = $derived(view?.at ?? row?.at ?? null);
  let coAuthors = $derived(view?.coAuthors ?? []);
  /** Git's comment lines at its end apart; the first line names whom its trailers name. */
  let parts = $derived(bodyParts(view?.body ?? ''));
  let body = $derived(coAuthors.length > 0 ? withoutCoAuthors(parts.text) : parts.text);

  /** Its parents, with their subjects; before it is read, the graph's row's. */
  let parents = $derived(
    view?.parents ?? (row?.parents ?? []).map((p) => ({ id: p, subject: rowOf(p)?.subject ?? '' })),
  );
  let parentIds = $derived(parents.map((p) => p.id));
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
    return (named.length > 0 ? named : parentIds.slice(1).map((p) => p.slice(0, 7)))
      .map(visibleText)
      .join(', ');
  });
  /** The names that point at it, one pill for a branch and its remote's, as the graph has them. */
  let labels = $derived(
    refLabels(tipsByCommit(repo.refs?.tips ?? []).get(id) ?? [], remotes, repo.refs?.locals ?? []),
  );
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
   * The least the co-authors take where the line is short: their faces (16 px, each over the one
   * before by 4) and an ellipsis after them. Their names give way first, then the author's.
   */
  let coAuthorsLeast = $derived(
    16 * Math.min(coAuthors.length, FACES) - 4 * (Math.min(coAuthors.length, FACES) - 1) + 6 + 12,
  );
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
   * A message's words and the places of its names, in their order: "{from}", " into ", "{into}".
   * The words keep their spaces, which the line's gaps stand for on screen and its text needs.
   */
  const pieces = (text: string) => text.split(/(\{\w+\})/u).filter((piece) => piece.trim() !== '');

  /** A name's click: to its row among the refs, as a click on it in the graph goes. */
  function toRef(tip: RefTip) {
    const key = keyOfTip(tip);
    if (key === null) return;
    repo.ref = key;
    const rows = document.querySelectorAll<HTMLElement>('[data-ref-row]');
    [...rows]
      .find((el) => el.dataset.refRow === key && !el.closest('[inert]'))
      ?.scrollIntoView({ block: 'nearest' });
  }

  /** A name's double click: a branch is checked out, a worktree's branch goes to its worktree. */
  function openTip(tip: RefTip) {
    const ref = rowOfTip(tip, repo.refs);
    if (ref) openRef(projectId, repo, ref);
  }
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
    <span class="shrink-0 font-mono text-code font-medium text-fg" data-git-merge-commit={commit}>
      {commit.slice(0, 7)}
    </span>
  {/if}
{/snippet}

{#snippet parent(oid: string, subject: string)}
  <Tip text={visibleText(subject)}>
    {#snippet children({ props })}
      <Pressable
        {...props}
        class="shrink-0 rounded-xs font-mono text-code text-accent-text decoration-1 underline-offset-2 over:underline"
        onclick={() => repo.show(oid)}
        data-git-parent={oid}
      >
        {oid.slice(0, 7)}
      </Pressable>
    {/snippet}
  </Tip>
{/snippet}

<!-- A named fact: its name in a column of its own, what it is beside it. -->
{#snippet fact(label: string, key: string, value: Snippet)}
  <div class="col-span-2 grid min-h-6 grid-cols-subgrid" data-git-fact={key}>
    <dt class="flex h-6 items-center text-label text-faint">{label}</dt>
    <dd class="flex min-h-6 min-w-0 items-center">{@render value()}</dd>
  </div>
{/snippet}

<!-- Under the files' head: they are against the first parent, the branch it went into before. -->
{#snippet base()}
  <p class="-mt-0.5 min-w-0 truncate pl-0.5 text-caption leading-4 text-faint" data-git-files-against>
    {against[0]}{#if names.into !== null}<b class="font-medium text-muted">
        {visibleText(branchName(names.into, remotes).name)}
      </b>{:else}<b class="mono font-medium text-muted">{parentIds[0]?.slice(0, 7)}</b>{/if}{against[1]}
  </p>
{/snippet}

<!-- What a merge took in and where, a line of 24 px that wraps between its words: a name longer
     than the line is cut. How many commits came stays with the last name. -->
{#snippet merged()}
  {@const words = octopus
    ? pieces(t('git.details.mergedManyValue', { n: parents.length - 1 }))
    : pieces(t('git.details.mergedValue'))}
  <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-muted" data-git-merge>
    {#each words as piece, i (i)}
      <span class="flex h-6 max-w-full min-w-0 items-center gap-1.5">
        {#if piece === '{from}'}
          {@render side(names.from, parentIds[1])}
        {:else if piece === '{into}'}
          {@render side(names.into, parentIds[0])}
        {:else if octopus && i === 0}
          <!-- How many branches: which, its tooltip says. -->
          <Tip text={tookIn}>
            {#snippet children({ props })}
              <span {...props} class="shrink-0 font-medium whitespace-nowrap text-fg" data-git-merge-many>
                {piece}
              </span>
            {/snippet}
          </Tip>
        {:else}
          <span class="shrink-0 whitespace-nowrap">{piece}</span>
        {/if}
        {#if i === words.length - 1 && brought !== null}
          <span class="shrink-0" aria-hidden="true">·</span>
          <span class="shrink-0 whitespace-nowrap" data-git-brought-in>{brought}</span>
        {/if}
      </span>
    {/each}
  </span>
{/snippet}

{#snippet parentLinks()}
  {#if parents.length === 0}
    <span class="text-muted" data-git-no-parent>{t('git.details.noParent')}</span>
  {:else}
    <span class="flex min-w-0 items-center gap-2">
      {#each parents.slice(0, PARENTS) as p (p.id)}{@render parent(p.id, p.subject)}{/each}
      {#if parents.length > PARENTS}
        {@const rest = parents.slice(PARENTS)}
        <Tip text={rest.map((p) => `${p.id.slice(0, 7)} ${visibleText(p.subject)}`).join('\n')} lines>
          {#snippet children({ props })}
            <span {...props} class="shrink-0 text-muted tabular-nums" data-git-parents-more={rest.length}>
              {t('git.details.moreParents', { n: rest.length })}
            </span>
          {/snippet}
        </Tip>
      {/if}
    </span>
  {/if}
{/snippet}

{#snippet pills()}
  <!-- Whole names, wrapping: each line of them 28 px under the one before. -->
  <span class="flex min-w-0 flex-wrap gap-x-1 gap-y-2 py-0.5">
    {#each labels as label (label.tips[0]?.full ?? label.name)}
      {@const tip = label.tips[0]}
      <RefPill
        class="max-w-full"
        {...refPill(label, repo.refs?.locals ?? [], remotes)}
        onclick={tip ? () => toRef(tip) : undefined}
        ondblclick={tip ? () => openTip(tip) : undefined}
        data-git-ref={tip?.full}
      />
    {/each}
  </span>
{/snippet}

<PanelBody data-git-scroll data-git-details={id} {@attach scrollEdge}>
  {#if gone}
    <EmptyState scale="row" text={t('git.details.gone')} />
  {:else}
    <div class="flex flex-col">
      <h2 class="text-subject wrap-anywhere text-fg select-text" data-git-subject>{visibleText(title)}</h2>
      {#if body !== '' || parts.comments !== ''}
        <CommitBody class="mt-1.5" text={body} comments={parts.comments} />
      {/if}
      {#if author && at !== null}
        {@const by = author}
        <!-- Who and when: the author's face beside two lines. -->
        <div class="mt-4 flex min-w-0 items-center gap-2.5" data-git-who>
          <AuthorMark name={by.name} email={by.email} repo={repo.id} commit={id} size={32} bare />
          <div class="flex min-w-0 flex-1 flex-col">
            <p class="group flex h-5 min-w-0 items-center gap-1.5 text-row text-muted" data-git-author>
              <Tip text={who}>
                {#snippet children({ props })}
                  <CutText
                    {...props}
                    text={visibleText(by.name)}
                    bind:cut={authorCut}
                    class="min-w-0 shrink font-semibold text-fg"
                  />
                {/snippet}
              </Tip>
              <!-- It takes its room only under the pointer or the keys, as a file row's Edit does:
                   out of sight it is there, so Tab reaches it. -->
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
                <!-- Whom the message's Co-authored-by lines name, drawn as the author is. Short of
                     room their names give way before the author's does, down to their faces. -->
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
                          <AuthorMark name={p.name} email={p.email} repo={repo.id} size={16} bare />
                        {/each}
                      </span>
                      <CutText text={withWhom} class="font-medium text-fg" />
                    </span>
                  {/snippet}
                </Tip>
              {/if}
            </p>
            <Tip text={fullTime(at)}>
              {#snippet children({ props })}
                <p
                  {...props}
                  class="flex h-[18px] min-w-0 items-center gap-1 text-label whitespace-nowrap tabular-nums"
                  data-git-when
                >
                  <span class="shrink-0 text-muted">{longAge(at, minute.now)}</span>
                  <span class="shrink-0 text-faint" aria-hidden="true">·</span>
                  <CutText text={mediumTime(at)} class="min-w-0 text-faint" data-git-date />
                </p>
              {/snippet}
            </Tip>
          </div>
        </div>
      {/if}
      <dl
        class="mt-3 grid grid-cols-[minmax(56px,max-content)_minmax(0,1fr)] gap-x-3 text-row text-fg"
        data-git-facts
      >
        {#if merge}{@render fact(t('git.details.mergedLabel'), 'merged', merged)}{/if}
        {@render fact(
          parents.length > 1 ? t('git.details.parents') : t('git.details.parent'),
          'parents',
          parentLinks,
        )}
        {#if labels.length > 0}{@render fact(t('git.details.refs'), 'refs', pills)}{/if}
      </dl>
      <!-- The one line of the column, from edge to edge: under the island's ring at its ends. As
           much air under it as over it, 16 px, to the files. -->
      <hr class="-mx-4 mt-4 -mb-0.5 border-line" data-git-rule />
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
