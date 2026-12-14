<script lang="ts" module>
  import { runOf } from '$lib/git/picks';
  import type { RepoState } from '$lib/git/repo.svelte';

  /** Their files together are read for this many at most. */
  export const MOST = 30;

  /** Reads what the files of several commits need, unless it is known. Call it in an effect. */
  export function readSeveral(repo: RepoState, ids: readonly string[]): void {
    const run = runOf(repo.graph.commits, ids);
    if (run) repo.readRange(run.oldest, run.newest);
    else if (ids.length <= MOST) for (const id of ids) repo.readCommit(id);
  }

  /** What shows of several commits' files was read, or says why it is not there. */
  export function severalRead(repo: RepoState, ids: readonly string[]): boolean {
    const run = runOf(repo.graph.commits, ids);
    if (run) {
      const range = repo.rangeOf(run.oldest, run.newest);
      return range !== null && (range.view !== null || range.error !== null);
    }
    if (ids.length > MOST) return true;
    const reads = ids.map((id) => repo.commitOf(id));
    return reads.some((r) => r?.error) || reads.every((r) => r?.view);
  }
</script>

<script lang="ts">
  // Several commits selected (how many, the pane's head says): the branch they are on, who wrote them
  // and when; each of them
  // as the graph has it, newest first, a row showing that commit alone; their files together, as a
  // list or a tree; and what their menu offers. One run of a line (`runOf`) is one change: its files
  // and each file's diff are the newest against the parent of the oldest. Others are each file's diff
  // in the newest of them that changed it, and the pane says so. The column shows it once its files
  // are read (`severalRead`): until then what it showed stays.
  import {
    CardList,
    CutText,
    EmptyState,
    LoadingState,
    PanelBody,
    Pressable,
    scrollEdge,
    Tip,
  } from '@monolith/design-system';
  import { fullTime, longAge, shortAge } from '$lib/age';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { Author, ChangeEntry, CommitView, DiffSource } from '$lib/git/api';
  import { entryKey } from '$lib/git/changes';
  import { minute } from '$lib/git/minute.svelte';
  import { branchOf, filesOf, severalOf } from '$lib/git/picks';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';
  import CommitFiles from './CommitFiles.svelte';

  /** `ids` in the graph's order, newest first. */
  let { projectId, repo, ids }: { projectId: string; repo: RepoState; ids: readonly string[] } = $props();
  const t = i18n.t;
  /** Authors drawn as marks; the names say all of them. */
  const FACES = 3;

  let rows = $derived(ids.flatMap((id) => repo.graph.commits[repo.graph.indexOf(id)] ?? []));
  let n = $derived(ids.length);

  // ---- On, by, when ----

  let head = $derived(repo.detail?.brief.head ?? null);
  /** HEAD's branch is the first one asked. */
  let branches = $derived(
    [...(repo.refs?.locals ?? [])].sort((a, b) => Number(b.current) - Number(a.current)),
  );
  let on = $derived(branchOf(repo.graph.commits, branches, ids));
  let authors = $derived([
    ...new Map(rows.map((c) => [(c.author.email || c.author.name).toLowerCase(), c.author])).values(),
  ]);
  let span = $derived.by(() => {
    const times = rows.map((c) => c.at);
    if (times.length === 0) return '';
    const [newest, oldest] = [Math.max(...times), Math.min(...times)];
    const [a, b] = [shortAge(newest, minute.now), shortAge(oldest, minute.now)];
    return a === b
      ? longAge(newest, minute.now)
      : t('git.several.span', { newest: a, oldest: longAge(oldest, minute.now) });
  });
  let spanTip = $derived.by(() => {
    const times = rows.map((c) => c.at);
    if (times.length === 0) return '';
    return [Math.min(...times), Math.max(...times)].map(fullTime).join(' – ');
  });
  const person = (p: Author) => [p.name, p.email].filter(Boolean).map(visibleText).join(', ');

  // ---- Their files ----

  /** One run of a line: its files are git's diff of it as a whole. */
  let run = $derived(runOf(repo.graph.commits, ids));
  let range = $derived(run ? repo.rangeOf(run.oldest, run.newest) : null);
  $effect(() => readSeveral(repo, ids));
  let views = $derived(
    run !== null || ids.length > MOST ? null : ids.map((id) => repo.commitOf(id)?.view ?? null),
  );
  let read = $derived(
    views !== null && views.every((v): v is CommitView => v !== null) ? (views as CommitView[]) : null,
  );
  let failed = $derived(run ? Boolean(range?.error) : ids.some((id) => repo.commitOf(id)?.error));
  let touched = $derived(read ? filesOf([...read].reverse()) : []);
  let byKey = $derived(new Map(touched.map((f) => [entryKey(f.entry), f])));
  let files = $derived(range?.view?.files ?? touched.map((f) => f.entry));
  let truncated = $derived(range?.view?.filesTruncated ?? read?.some((v) => v.filesTruncated) ?? false);
  let shown = $derived(run ? Boolean(range?.view) : read !== null);
  const source = (e: ChangeEntry): DiffSource => {
    if (run) return { kind: 'range', oldest: run.oldest, id: run.newest, path: e.path, from: e.from };
    const f = byKey.get(entryKey(e));
    return {
      kind: 'commit',
      id: f?.commit ?? ids[0] ?? '',
      path: f?.own.path ?? e.path,
      from: f?.own.from ?? e.from,
    };
  };
  /** Which diff a file shows, in words. */
  let diffWords = $derived(
    run
      ? t('git.several.range', { oldest: run.oldest.slice(0, 7), newest: run.newest.slice(0, 7) })
      : t('git.several.apart'),
  );

  // ---- What their menu has (CommitsMenu) ----

  let menu = $derived.by(() => {
    const free = repo.detail?.op === null;
    const facts = severalOf(repo.graph.commits, head?.oid ?? null, ids);
    return [
      free && head?.kind === 'branch' && facts.run ? t('git.menu.squash', { n }) : '',
      free && facts.noneInHead && !facts.merges ? t('git.menu.pickMany', { n }) : '',
      free && facts.allInHead && !facts.merges ? t('git.menu.revertMany', { n }) : '',
      t('git.menu.copyHashes'),
    ].filter(Boolean);
  });
</script>

<PanelBody sections data-git-scroll data-git-several={n} {@attach scrollEdge}>
  <!-- How many they are is the pane's head's. On the column's ground, on its 16 px line, as far under
       the head as a commit's subject and 14 px over their section, as a commit's author over its
       facts; then their files', a line between the two. -->
  <div class="mx-2.5 pt-2 pb-1.5">
    <p class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-label text-muted" data-git-several-facts>
      {#if on}
        <CutText text={t('git.several.on', { branch: visibleText(on) })} tip />
        <span aria-hidden="true">·</span>
      {/if}
      {#if authors.length > 0}
        <Tip text={authors.map(person).join('\n')} lines>
          {#snippet children({ props })}
            <span {...props} class="flex min-w-0 items-center gap-1.5">
              <span class="flex shrink-0 -space-x-1">
                {#each authors.slice(0, FACES) as a, i (i)}<AuthorMark
                    name={a.name}
                    email={a.email}
                    bare
                  />{/each}
              </span>
              <CutText text={authors.map((a) => visibleText(a.name || a.email)).join(', ')} />
            </span>
          {/snippet}
        </Tip>
        <span aria-hidden="true">·</span>
      {/if}
      <Tip text={spanTip}>
        {#snippet children({ props })}
          <span {...props} class="tabular-nums">{span}</span>
        {/snippet}
      </Tip>
    </p>
  </div>
  <CardList label={t('git.several.list')}>
    {#each rows as c (c.id)}
      <Pressable
        inset
        class="flex min-h-row-card w-full min-w-0 items-center gap-icon rounded-sm px-[var(--row-x,var(--space-card-in))] text-left text-row row-hover row-press"
        onclick={() => repo.show(c.id)}
        data-git-several-row={c.id}
      >
        <AuthorMark name={c.author.name} email={c.author.email} />
        <CutText text={visibleText(c.subject)} tip class="flex-1" />
        <span class="shrink-0 mono text-faint">{c.id.slice(0, 7)}</span>
      </Pressable>
    {/each}
  </CardList>
  {#if shown}
    <CommitFiles {projectId} {repo} {files} {truncated} {source} commit={run?.newest ?? null} />
  {:else if run === null && views === null}
    <CardList label={t('git.details.files')}>
      <EmptyState scale="row" text={t('git.several.tooMany', { n: MOST })} />
    </CardList>
  {:else if failed}
    <CardList label={t('git.details.files')}>
      <EmptyState scale="row" text={t('git.several.unread')} />
    </CardList>
  {:else}
    <CardList label={t('git.details.files')}>
      <LoadingState scale="row" data-git-several-reading />
    </CardList>
  {/if}
  <!-- What their files show and what their menu has: words of a section of their own, so the line
       that parts two sections stands between them and the files; their words on the 16 px line, 8 px
       in from its 2, and 14 px under the line, as their facts are under the head. -->
  <div
    class="group-section gap-2 pt-2 pb-1.5 text-label text-faint"
    data-group-section
    data-git-several-notes
  >
    {#if shown}
      <p class="px-2" data-git-several-diff={run ? 'range' : 'apart'}>{diffWords}</p>
    {/if}
    <p class="px-2" data-git-several-menu>
      {t('git.several.menu', { items: menu.join(', ') })}
    </p>
  </div>
</PanelBody>
