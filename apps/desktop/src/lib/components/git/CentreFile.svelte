<script lang="ts">
  // A file's diff in place of the graph (docs/design/redesign/git.md 2.7): its header, and the changed lines.
  // Split, Blame, History, staging of lines and the conflict view come with GT-4's `DiffView`, which takes
  // the place of the rows here.
  import { untrack } from 'svelte';
  import { Bar, DiffRows, EmptyState, ErrorState, IconButton, LoadingState } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitApi, type FileDiff, type GitError } from '$lib/git/api';
  import { sameSource, split } from '$lib/git/changes';
  import { diffRows } from '$lib/git/diff';
  import { errorOf } from '$lib/git/errors';
  import type { Centre, RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import VisibleText from '../cards/VisibleText.svelte';

  interface Props {
    repo: RepoState;
    centre: Centre;
    onclose: () => void;
  }

  let { repo, centre, onclose }: Props = $props();
  const t = i18n.t;

  let source = $derived(centre.source);
  let place = $derived(split(source.path));
  let diff = $state.raw<FileDiff | null>(null);
  let error = $state.raw<GitError | null>(null);
  let loading = $state(false);
  /** Which read is heard. */
  let asked = 0;

  async function read() {
    const mine = ++asked;
    const wanted = source;
    const late = setTimeout(() => {
      if (mine === asked) loading = true;
    }, 150);
    try {
      const r = await gitApi.gitDiff(repo.id, wanted, null);
      if (mine !== asked) return;
      if (r.status === 'ok') {
        diff = r.data;
        error = null;
      } else if (r.error.code !== 'cancelled') error = r.error;
    } catch (e) {
      if (mine === asked) error = errorOf(e);
    } finally {
      clearTimeout(late);
      if (mine === asked) loading = false;
    }
  }

  // Another file is read from nothing; what changed on disk replaces what is shown.
  let before: Centre['source'] | null = null;
  let listed = $derived(
    source.kind === 'commit' || source.kind === 'stash'
      ? null
      : repo.detail?.files.filter((e) => e.path === source.path),
  );
  $effect(() => {
    const next = source;
    void listed;
    untrack(() => {
      if (before === null || !sameSource(before, next)) {
        diff = null;
        error = null;
      }
      before = next;
      void read();
    });
  });

  let rows = $derived(diff ? diffRows(diff) : []);
  let gone = $derived(
    listed !== null && listed !== undefined && listed.length === 0 && source.kind !== 'work',
  );
</script>

{#snippet line(text: string)}<VisibleText {text} />{/snippet}

<div class="flex min-h-0 min-w-0 flex-1 flex-col" data-git-file={source.path}>
  <Bar inset="file" top={false}>
    <IconButton label={t('git.diff.back')} keys={['Esc']} icon={X} onclick={onclose} />
    <span class="min-w-0 truncate font-semibold">{visibleText(place.name)}</span>
    <span class="min-w-0 shrink-[999] truncate text-muted">{visibleText(place.folder)}</span>
  </Bar>
  <div class="min-h-0 flex-1 overflow-y-auto py-2.5" data-git-diff>
    {#if error}
      <div class="px-[18px]">
        <ErrorState
          scale="row"
          text={t('git.diff.failed', { reason: error.message })}
          actions={[{ label: t('git.tryAgain'), onclick: () => void read() }]}
        />
      </div>
    {:else if gone}
      {@render say(t('git.diff.empty'))}
    {:else if diff === null}
      {#if loading}
        <div class="px-[18px]"><LoadingState scale="row" text={t('git.diff.loading')} /></div>
      {/if}
    {:else if diff.what === 'binary'}
      {@render say(t('git.diff.binary'))}
    {:else if diff.what === 'protected'}
      {@render say(t('git.diff.protected'))}
    {:else if diff.what === 'submodule'}
      {@render say(
        t('git.diff.submodule', {
          from: diff.submodule?.from?.slice(0, 7) ?? '',
          to: diff.submodule?.to?.slice(0, 7) ?? '',
        }),
      )}
    {:else if diff.what === 'notDownloaded'}
      <div class="px-[18px]">
        <EmptyState
          scale="row"
          text={t('git.diff.notDownloaded')}
          actions={[
            { label: t('git.diff.download'), onclick: () => void repo.act({ op: 'download', source }) },
          ]}
        />
      </div>
    {:else if rows.length === 0}
      {@render say(t('git.diff.empty'))}
    {:else}
      <DiffRows {rows} label={t('git.diff.label', { file: visibleText(source.path) })} text={line} />
    {/if}
  </div>
</div>

{#snippet say(text: string)}
  <p class="px-[18px] py-1 text-muted" role="status">{text}</p>
{/snippet}
