<script lang="ts">
  // One commit in the Git view (W4-04): its message, author and committer with dates, id and
  // parents, the files it changed against its first parent with their line counts, and the
  // picked file's diff beside them. "Branch here…" asks for a name first (NewBranchDialog).
  // Reads only.
  import Copy from '@lucide/svelte/icons/copy';
  import FileText from '@lucide/svelte/icons/file-text';
  import GitBranchPlus from '@lucide/svelte/icons/git-branch-plus';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { gitApi } from '$lib/git/api';
  import { detailsOf, readAgain, type CommitDetails, type Repo } from '$lib/git/compat';
  import { dirName, fileName, fullDate } from '$lib/git/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import IconButton from '../IconButton.svelte';
  import GitDiff from './GitDiff.svelte';

  let {
    repo,
    commitId,
    onselect,
    onbranch,
  }: {
    repo: Repo;
    commitId: string;
    /** Shows another commit (a parent). */
    onselect: (id: string) => void;
    /** "Branch here…". */
    onbranch: (start: string) => void;
  } = $props();
  const t = i18n.t;

  let details = $state<CommitDetails | null>(null);
  let error = $state<string | null>(null);
  let picked = $state<string | null>(null);

  $effect(() => {
    const id = commitId;
    const repoId = repo.id;
    let gone = false;
    details = null;
    error = null;
    picked = null;
    void readAgain(
      () => gitApi.gitCommitView(repoId, id),
      () => gone,
    )
      .then((r) => {
        if (gone) return;
        if (r.status === 'ok') {
          details = detailsOf(r.data);
          picked = details.files[0]?.path ?? null;
        } else error = r.error.message;
      })
      .catch((e: unknown) => {
        if (!gone) error = String(e);
      });
    return () => {
      gone = true;
    };
  });

  let file = $derived(details?.files.find((f) => f.path === picked) ?? null);
  let subject = $derived(details?.message.split('\n')[0] ?? '');
  let body = $derived(details?.message.split('\n').slice(1).join('\n').trim() ?? '');

  const tone: Record<string, string> = {
    M: 'text-attention',
    A: 'text-ok',
    D: 'text-error',
    R: 'text-attention',
    C: 'text-attention',
  };
</script>

<div class="flex h-full min-h-0" data-git-details={commitId.slice(0, 10)}>
  <div class="flex w-[min(340px,42%)] shrink-0 flex-col border-r border-line">
    {#if error}
      <p class="p-3 text-caption text-error select-text" role="alert">{error}</p>
    {:else if !details}
      <p class="flex items-center gap-2 p-3 text-caption text-faint">
        <LoaderCircle class="size-3.5 animate-spin" />{t('git.details.loading')}
      </p>
    {:else}
      <div class="shrink-0 border-b border-line px-3 py-2">
        <div class="flex items-start gap-1">
          <p class="min-w-0 flex-1 text-label font-medium break-words text-fg select-text">
            {subject}
          </p>
          <IconButton
            label={t('git.details.branchHere')}
            size="icon-xs"
            onclick={() => onbranch(details?.id ?? '')}
          >
            <GitBranchPlus />
          </IconButton>
        </div>
        {#if body}
          <pre
            class="mt-1 max-h-28 overflow-y-auto font-sans text-caption leading-[1.45] whitespace-pre-wrap text-muted select-text">{body}</pre>
        {/if}
        <dl class="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-caption">
          <dt class="text-faint">{t('git.details.author')}</dt>
          <dd class="truncate text-nav select-text" title={details.authorEmail}>
            {details.author} · {fullDate(details.authorTime)}
          </dd>
          {#if details.committer !== details.author || details.committerTime !== details.authorTime}
            <dt class="text-faint">{t('git.details.committer')}</dt>
            <dd class="truncate text-nav select-text" title={details.committerEmail}>
              {details.committer} · {fullDate(details.committerTime)}
            </dd>
          {/if}
          <dt class="text-faint">{t('git.details.id')}</dt>
          <dd class="flex min-w-0 items-center gap-1">
            <span class="truncate font-mono text-nav select-text">{details.id}</span>
            <button
              type="button"
              class="grid size-4 shrink-0 place-items-center text-faint hover:text-fg"
              aria-label={t('git.details.copy')}
              title={t('git.details.copy')}
              onclick={() => void navigator.clipboard?.writeText(details?.id ?? '')}
            >
              <Copy class="size-3" />
            </button>
          </dd>
          {#if details.parents.length > 0}
            <dt class="text-faint">{t('git.details.parents', { count: details.parents.length })}</dt>
            <dd class="flex flex-wrap gap-1.5">
              {#each details.parents as p (p)}
                <button
                  type="button"
                  class="font-mono text-caption text-muted underline-offset-2 hover:text-fg hover:underline"
                  onclick={() => onselect(p)}
                >
                  {p.slice(0, 7)}
                </button>
              {/each}
            </dd>
          {/if}
        </dl>
      </div>
      <div class="flex h-6 shrink-0 items-center px-3 text-caption text-faint">
        {t('git.details.files', { count: details.files.length })}
      </div>
      <div
        class="min-h-0 flex-1 overflow-y-auto pb-1"
        role="listbox"
        aria-label={t('git.details.filesLabel')}
      >
        {#each details.files as f (f.path)}
          <button
            type="button"
            role="option"
            aria-selected={f.path === picked}
            class={cn(
              'flex h-[22px] w-full min-w-0 items-center gap-1.5 px-3 text-left text-caption focus-inset',
              f.path === picked ? 'bg-selected' : 'hover:bg-hover',
            )}
            title={f.from ? `${f.from} → ${f.path}` : f.path}
            onclick={() => (picked = f.path)}
            data-git-file={f.path}
          >
            <FileText class="size-3.5 shrink-0 text-faint" />
            <span class="shrink-0 truncate text-nav">{fileName(f.path)}</span>
            <span class="min-w-0 flex-1 truncate text-caption text-faint">{dirName(f.path)}</span>
            {#if f.added !== null && f.removed !== null}
              <span class="shrink-0 font-mono text-caption tabular-nums">
                <span class="text-ok">+{f.added}</span>
                <span class="text-error">−{f.removed}</span>
              </span>
            {/if}
            <span
              class={cn(
                'w-3 shrink-0 text-center font-mono text-caption font-semibold',
                tone[f.status] ?? 'text-faint',
              )}
            >
              {f.status}
            </span>
          </button>
        {/each}
        {#if details.filesTruncated}
          <p class="px-3 py-1 text-caption text-faint">{t('git.details.filesTruncated')}</p>
        {/if}
      </div>
    {/if}
  </div>
  <div class="min-w-0 flex-1">
    <GitDiff
      repoId={repo.id}
      title={file?.path ?? ''}
      source={file && details ? { kind: 'commit', id: details.id, path: file.path, from: file.from } : null}
    />
  </div>
</div>
