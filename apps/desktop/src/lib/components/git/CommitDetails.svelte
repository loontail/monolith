<script lang="ts">
  // A commit, from what it says to what it changed. Its subject (for a merge what its subject says
  // past the names, "Merge branch 'x': what it brought", where it says more) and its body, then who
  // wrote it (with whom) and when, on the column's ground. Under them its facts, a section
  // (`group-section`) of rows on the same ground, each its icon in one column: its whole hash (the
  // short part bright, the rest faint) to copy; for a merge what it took in and where ("task/x into
  // main", a remote's branch by a cloud, a name no branch has now faint, a commit's hash where none is
  // known; an octopus by how many) and how many commits came; each parent by its hash and subject, a
  // click shows it; and the names that point at it, whole. Then its files, the next section, a line
  // between the two, as a list or a tree. Its menu is in the pane's head.
  // Until it is read the column keeps what it showed; what the graph's row has (subject, author,
  // parents) shows at once. The author has, under the pointer or the keys, Filter by them (Find), and
  // the committer in the name's tooltip.
  import {
    CopyButton,
    CutText,
    EmptyState,
    ErrorState,
    IconButton,
    type IconComponent,
    PanelBody,
    Pressable,
    RefPill,
    scrollEdge,
    Tip,
  } from '$lib/components/ui';
  import { Branch, Cloud, GitCommitVertical, GitMerge, Hash, ListFilter } from '$lib/components/ui/icons';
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
  /** Parents of an octopus, each a row; past them "+N". */
  const PARENTS = 4;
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

<!-- An icon of the facts' column: what the row is, said to a screen reader. -->
{#snippet icon(Icon: IconComponent, label: string)}
  <span class="grid size-3.5 shrink-0 place-items-center text-faint" role="img" aria-label={label}>
    <Icon size={14} />
  </span>
{/snippet}

<!-- A parent: its hash and its subject, a row that shows it, a plate as a file's. Its keys' ring
     inside it, as a file's. -->
{#snippet parent(oid: string, subject: string)}
  <Pressable
    inset
    class="flex min-h-row w-full min-w-0 items-center gap-icon rounded-sm px-2 text-left row-hover row-press"
    onclick={() => repo.show(oid)}
    data-git-parent={oid}
  >
    {@render icon(GitCommitVertical, parents.length > 1 ? t('git.details.parents') : t('git.details.parent'))}
    <span class="shrink-0 font-mono text-code font-medium text-fg" data-git-parent-hash>
      {oid.slice(0, 7)}
    </span>
    {#if subject !== ''}<CutText text={visibleText(subject)} tip class="min-w-0 flex-1 text-muted" />{/if}
  </Pressable>
{/snippet}

<!-- Under the files' head: they are against the first parent, the branch it went into before. -->
{#snippet base()}
  <p class="min-w-0 truncate px-2 pb-1 text-caption leading-mark text-faint" data-git-files-against>
    {against[0]}{#if names.into !== null}<b class="font-medium text-muted">
        {visibleText(branchName(names.into, remotes).name)}
      </b>{:else}<b class="mono font-medium text-muted">{parentIds[0]?.slice(0, 7)}</b>{/if}{against[1]}
  </p>
{/snippet}

<!-- What a merge took in and where, on one line: a name longer than its room gives way, both alike. -->
{#snippet merged()}
  {@const words = octopus
    ? pieces(t('git.details.mergedManyValue', { n: parents.length - 1 }))
    : pieces(t('git.details.mergedValue'))}
  <span class="flex min-w-0 flex-1 items-center gap-1.5 text-muted" data-git-merge>
    {#each words as piece, i (i)}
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
    {/each}
  </span>
{/snippet}

<PanelBody sections data-git-scroll data-git-details={id} {@attach scrollEdge}>
  {#if gone}
    <EmptyState scale="row" text={t('git.details.gone')} class="mx-2.5" />
  {:else}
    <!-- What it says and who wrote it, on the column's ground: its words on the panel's 16 px line, as
         far under the head as a panel's first words; 14 px over its facts. -->
    <div class="mx-2.5 flex flex-col pt-2 pb-1.5" data-git-message>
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
                   out of sight it is there, so Tab reaches it. With the keys' focus its ring stands
                   outside it, so the room no longer cuts what is past its edges. -->
              <span
                class="-ml-1.5 flex w-0 shrink-0 overflow-hidden group-hover:ml-0 group-hover:w-auto group-has-focus-visible:ml-0 group-has-focus-visible:w-auto group-has-focus-visible:overflow-visible"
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
                  class="flex h-4.5 min-w-0 items-center gap-1 text-label whitespace-nowrap tabular-nums"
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
    </div>
    <!-- Its facts, a section: rows of 30, 2 px in and 2 apart, each its icon on the panel's 16 px line
         and its words 10 after it, no names of the facts. -->
    <div class="group-section gap-0.5 text-row" data-group-section data-git-facts>
      <!-- Its whole hash, the short part bright, to copy: the button 5 px in from the row's end and
           top, further than the row is round, so it keeps its own corners; its icon ends on the
           column's 16 px line. -->
      <div class="flex min-h-row min-w-0 items-center gap-icon pr-[5px] pl-2" data-git-fact="hash">
        {@render icon(Hash, t('git.details.hash'))}
        <span class="flex min-w-0 flex-1 font-mono text-code whitespace-nowrap select-text" data-git-sha={id}>
          <span class="shrink-0 font-medium text-fg">{id.slice(0, 7)}</span><CutText
            text={id.slice(7)}
            class="min-w-0 text-faint"
          />
        </span>
        <CopyButton text={id} label={t('git.details.copyHash')} size="xs" data-git-copy-hash />
      </div>
      {#if merge}
        <!-- What it took in and where; how many commits came, at its end. -->
        <div class="flex min-h-row min-w-0 items-center gap-icon px-2" data-git-fact="merged">
          {@render icon(GitMerge, t('git.details.mergedLabel'))}
          {@render merged()}
          {#if brought !== null}
            <span class="shrink-0 text-label whitespace-nowrap text-muted tabular-nums" data-git-brought-in>
              {brought}
            </span>
          {/if}
        </div>
      {/if}
      <div class="contents" data-git-fact="parents">
        {#if parents.length === 0}
          <div class="flex min-h-row min-w-0 items-center gap-icon px-2 text-muted" data-git-no-parent>
            {@render icon(GitCommitVertical, t('git.details.parent'))}
            {t('git.details.noParent')}
          </div>
        {:else}
          {#each parents.slice(0, PARENTS) as p (p.id)}{@render parent(p.id, p.subject)}{/each}
          {#if parents.length > PARENTS}
            {@const rest = parents.slice(PARENTS)}
            <Tip text={rest.map((p) => `${p.id.slice(0, 7)} ${visibleText(p.subject)}`).join('\n')} lines>
              {#snippet children({ props })}
                <span
                  {...props}
                  class="flex min-h-row items-center self-start pr-2 pl-10 text-muted tabular-nums"
                  data-git-parents-more={rest.length}
                >
                  {t('git.details.moreParents', { n: rest.length })}
                </span>
              {/snippet}
            </Tip>
          {/if}
        {/if}
      </div>
      {#if labels.length > 0}
        <!-- The names that point at it, whole and wrapping, a line of them each 26 px. -->
        <div class="flex min-h-row min-w-0 items-start gap-icon px-2 py-[5px]" data-git-fact="refs">
          <span class="mt-[3px] flex">{@render icon(Branch, t('git.details.refs'))}</span>
          <span class="flex min-w-0 flex-1 flex-wrap gap-x-1 gap-y-1.5">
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
        </div>
      {/if}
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
        class="mx-2.5"
      />
    {/if}
  {/if}
</PanelBody>
