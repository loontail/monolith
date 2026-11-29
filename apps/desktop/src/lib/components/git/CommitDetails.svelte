<script lang="ts">
  // A commit: its message, the names at it, who (with whom) and when, its hash and parents, its
  // files as a list or a tree. What can be done with it is in its menu. The subject is there at
  // once, from the graph.
  import {
    CardList,
    CopyButton,
    EmptyState,
    ErrorState,
    KeyValueRow,
    PanelBody,
    Pressable,
    RefPill,
    Skeleton,
    Tip,
  } from '$lib/components/ui';
  import { Copy } from '$lib/components/ui/icons';
  import { fullTime, longAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Author } from '$lib/git/api';
  import { minute } from '$lib/git/minute.svelte';
  import { refLabels, type RefLabel } from '$lib/git/refs';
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

  /** The names at the commit, as the graph's pills have them. */
  let labels = $derived(
    refLabels(
      (repo.refs?.tips ?? []).filter((tip) => tip.oid === id),
      repo.refs?.remotes.map((r) => r.name) ?? [],
    ),
  );
  const pillKind = (label: RefLabel) =>
    label.kind !== 'branch'
      ? label.kind
      : label.current
        ? 'head'
        : label.worktree
          ? 'worktree'
          : label.local
            ? 'local'
            : 'remote';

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

<PanelBody data-git-scroll data-git-details={id}>
  {#if gone}
    <EmptyState scale="row" text={t('git.details.gone')} />
  {:else}
    <div>
      <h2 class="mb-1 text-title wrap-anywhere select-text">{visibleText(subject)}</h2>
      {#if body !== ''}<CommitBody text={body} />{/if}
    </div>
    {#if labels.length > 0}
      <div class="flex flex-wrap gap-1" data-git-details-refs>
        {#each labels as label (label.tips[0]?.full ?? label.name)}
          <RefPill
            class="max-w-full"
            kind={pillKind(label)}
            name={label.kind === 'head' ? 'HEAD' : visibleText(label.name)}
            places={label.kind === 'branch'
              ? { local: label.local, remotes: label.remotes.length }
              : undefined}
            data-git-ref={label.tips[0]?.full}
          />
        {/each}
      </div>
    {/if}
    <CardList label={t('git.details.title')}>
      {#if author && at !== null}
        <KeyValueRow name={t('git.details.author')}>
          <Tip text={who}>
            {#snippet children({ props })}
              <span {...props} class="flex min-w-0 items-center gap-2">
                <AuthorMark name={author.name} email={author.email} bare />
                <span class="truncate">{visibleText(author.name)}</span>
              </span>
            {/snippet}
          </Tip>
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
                      <AuthorMark name={p.name} email={p.email} bare />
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
        <CopyButton text={id} label={t('git.details.copyHash')} data-git-hash>
          <span class="flex items-center gap-1.5">
            <span class="mono">{id.slice(0, 7)}</span>
            <Copy size={14} class="shrink-0 text-muted" />
          </span>
        </CopyButton>
      </KeyValueRow>
      {#if view}
        {#each view.parents as parent (parent.id)}
          <KeyValueRow name={t('git.details.parent')}>
            <Tip text={visibleText(parent.subject)}>
              {#snippet children({ props })}
                <Pressable
                  {...props}
                  class="rounded-xs mono underline decoration-line-strong underline-offset-[3px] over:decoration-current"
                  onclick={() => repo.show(parent.id)}
                  data-git-parent={parent.id}
                >
                  {parent.id.slice(0, 7)}
                </Pressable>
              {/snippet}
            </Tip>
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
