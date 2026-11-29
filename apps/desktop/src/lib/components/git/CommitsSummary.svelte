<script lang="ts">
  // Several commits selected: how many, the branch they are on, who wrote them and when; each of them
  // as the graph has it, newest first, a row showing that commit alone; their files together, as a
  // list or a tree, a file's diff the newest of them that changed it; and what their menu offers.
  import { CardList, EmptyState, fullText, PanelBody, Pressable, Skeleton, Tip } from '$lib/components/ui';
  import { fullTime, longAge, shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Author, ChangeEntry, CommitView, DiffSource } from '$lib/git/api';
  import { entryKey } from '$lib/git/changes';
  import { minute } from '$lib/git/minute.svelte';
  import { branchOf, filesOf, severalOf } from '$lib/git/picks';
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

  $effect(() => {
    if (ids.length <= MOST) for (const id of ids) repo.readCommit(id);
  });
  let views = $derived(ids.length > MOST ? null : ids.map((id) => repo.commitOf(id)?.view ?? null));
  let read = $derived(
    views !== null && views.every((v): v is CommitView => v !== null) ? (views as CommitView[]) : null,
  );
  let failed = $derived(ids.some((id) => repo.commitOf(id)?.error));
  let touched = $derived(read ? filesOf([...read].reverse()) : []);
  let byKey = $derived(new Map(touched.map((f) => [entryKey(f.entry), f])));
  let files = $derived(touched.map((f) => f.entry));
  let truncated = $derived(read?.some((v) => v.filesTruncated) ?? false);
  const source = (e: ChangeEntry): DiffSource => {
    const f = byKey.get(entryKey(e));
    return {
      kind: 'commit',
      id: f?.commit ?? ids[0] ?? '',
      path: f?.own.path ?? e.path,
      from: f?.own.from ?? e.from,
    };
  };

  /** After a moment what is still on its way has its place. */
  let late = $state(false);
  $effect(() => {
    const timer = setTimeout(() => (late = true), 150);
    return () => clearTimeout(timer);
  });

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
        <span class="min-w-0 truncate" use:fullText>{t('git.several.on', { branch: visibleText(on) })}</span>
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
              <span class="truncate">{authors.map((a) => visibleText(a.name || a.email)).join(', ')}</span>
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
        <span class="min-w-0 flex-1 truncate" use:fullText>{visibleText(c.subject)}</span>
        <span class="shrink-0 mono text-faint">{c.id.slice(0, 7)}</span>
      </Pressable>
    {/each}
  </CardList>
  {#if read}
    <CommitFiles {projectId} {repo} {files} {truncated} {source} commit={null} />
  {:else if views === null}
    <CardList label={t('git.details.files')}>
      <EmptyState scale="row" text={t('git.several.tooMany', { n: MOST })} />
    </CardList>
  {:else if failed}
    <CardList label={t('git.details.files')}>
      <EmptyState scale="row" text={t('git.several.unread')} />
    </CardList>
  {:else if late}
    <Skeleton lines={3} label={t('git.details.reading')} />
  {/if}
  <p class="text-label text-faint" data-git-several-menu>
    {t('git.several.menu', { items: menu.join(', ') })}
  </p>
</PanelBody>
