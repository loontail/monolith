<script lang="ts">
  // Several commits selected: how many, the branch they are on, who wrote them and when; each of them
  // as the graph has it, newest first, a row showing that commit alone; their files together, as a
  // list or a tree; and what their menu offers. One run of a line (`runOf`) is one change: its files
  // and each file's diff are the newest against the parent of the oldest. Others are each file's diff
  // in the newest of them that changed it, and the pane says so. While the files of other commits are
  // read (one more taken in, one let go), the files that showed stay.
  import {
    CardList,
    CutText,
    EmptyState,
    Held,
    LoadingState,
    PanelBody,
    Pressable,
    Tip,
  } from '$lib/components/ui';
  import { fullTime, longAge, shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Author, ChangeEntry, CommitView, DiffSource } from '$lib/git/api';
  import { entryKey } from '$lib/git/changes';
  import { minute } from '$lib/git/minute.svelte';
  import { branchOf, filesOf, runOf, severalOf } from '$lib/git/picks';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';
  import CommitFiles from './CommitFiles.svelte';

  /** `ids` in the graph's order, newest first. */
  let { projectId, repo, ids }: { projectId: string; repo: RepoState; ids: readonly string[] } = $props();
  const t = i18n.t;
  /** Their files together are read for this many at most. */
  const MOST = 30;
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
  $effect(() => {
    if (run) repo.readRange(run.oldest, run.newest);
    else if (ids.length <= MOST) for (const id of ids) repo.readCommit(id);
  });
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
  /** Each file's diff, of these commits: files that still show keep their own while others are read. */
  let source = $derived.by(() => {
    const [at, byFile, first] = [run, byKey, ids[0] ?? ''];
    return (e: ChangeEntry): DiffSource => {
      if (at) return { kind: 'range', oldest: at.oldest, id: at.newest, path: e.path, from: e.from };
      const f = byFile.get(entryKey(e));
      return {
        kind: 'commit',
        id: f?.commit ?? first,
        path: f?.own.path ?? e.path,
        from: f?.own.from ?? e.from,
      };
    };
  });
  /** Which diff a file shows, in words. */
  let diffWords = $derived(
    run
      ? t('git.several.range', { oldest: run.oldest.slice(0, 7), newest: run.newest.slice(0, 7) })
      : t('git.several.apart'),
  );
  /** What the files' place shows: their files once they are read, else the files that showed. */
  const filesShown = new Held(() => {
    if (shown)
      return {
        kind: 'files' as const,
        files,
        truncated,
        source,
        commit: run?.newest ?? null,
        words: diffWords,
        diff: run ? 'range' : 'apart',
      };
    if (run === null && views === null) return { kind: 'many' as const };
    if (failed) return { kind: 'failed' as const };
    return null;
  });
  let kept = $derived(filesShown.value);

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

<PanelBody data-git-scroll data-git-several={n}>
  <div>
    <h2 class="text-title">{t('git.several.title', { n })}</h2>
    <p
      class="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-label text-muted"
      data-git-several-facts
    >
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
        class="flex min-h-[34px] w-full min-w-0 items-center gap-2.5 px-[13px] text-left text-row over:bg-hover"
        onclick={() => repo.show(c.id)}
        data-git-several-row={c.id}
      >
        <AuthorMark name={c.author.name} email={c.author.email} />
        <CutText text={visibleText(c.subject)} tip class="flex-1" />
        <span class="shrink-0 mono text-faint">{c.id.slice(0, 7)}</span>
      </Pressable>
    {/each}
  </CardList>
  {#if kept?.kind === 'files'}
    <CommitFiles
      {projectId}
      {repo}
      files={kept.files}
      truncated={kept.truncated}
      source={kept.source}
      commit={kept.commit}
    />
    <p class="text-label text-faint" data-git-several-diff={kept.diff}>{kept.words}</p>
  {:else if kept?.kind === 'many'}
    <CardList label={t('git.details.files')}>
      <EmptyState scale="row" text={t('git.several.tooMany', { n: MOST })} />
    </CardList>
  {:else if kept?.kind === 'failed'}
    <CardList label={t('git.details.files')}>
      <EmptyState scale="row" text={t('git.several.unread')} />
    </CardList>
  {:else}
    <CardList label={t('git.details.files')}>
      <LoadingState scale="row" data-git-several-reading />
    </CardList>
  {/if}
  <p class="text-label text-faint" data-git-several-menu>
    {t('git.several.menu', { items: menu.join(', ') })}
  </p>
</PanelBody>
