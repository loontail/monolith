<script lang="ts">
  // A picture's change: the old picture and the new one side by side on a
  // checkerboard, each fitted, with its size. A side that is not there (a new or a deleted picture) is left
  // out. The repository's pictures come as bytes (16 MiB at most); the work tree's from its root's file
  // address. An SVG is a picture: its scripts never run. Another picture's change keeps the pictures
  // that show until its own are read, then shows them in their place.
  import { onDestroy, tick } from 'svelte';
  import { CutText, EmptyState, ErrorState, LoadingState } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { formatBytes } from '$lib/chat/composer';
  import { git } from '$lib/git';
  import { gitApi, type BlobSide, type DiffSource, type FileDiff, type GitError } from '$lib/git/api';
  import { errorOf } from '$lib/git/errors';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabTarget } from '$lib/layout/strip';
  import { fileUrl } from '$lib/workspace';
  import { rootOf } from '$lib/workspace/roots';

  interface Props {
    repoId: string;
    source: DiffSource;
    diff: FileDiff;
    /** The file in a root: the work tree's side. */
    target: TabTarget | null;
  }

  let { repoId, source, diff, target }: Props = $props();
  const t = i18n.t;

  /** Larger pictures are not read. */
  const MAX = 16 * 1024 * 1024;

  type Side = { kind: 'blob'; side: BlobSide } | { kind: 'work' } | null;

  const TYPES: Readonly<Record<string, string>> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    svg: 'image/svg+xml',
  };
  let type = $derived(TYPES[source.path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream');

  /** Where each side's bytes are: the source says which two versions are compared. */
  async function sides(): Promise<[Side, Side]> {
    const path = source.path;
    const was = ('from' in source && source.from) || path;
    switch (source.kind) {
      case 'work':
      case 'conflict':
        return [{ kind: 'blob', side: { kind: 'head', path: was } }, { kind: 'work' }];
      case 'unstaged':
        return [{ kind: 'blob', side: { kind: 'index', path: was } }, { kind: 'work' }];
      case 'untracked':
        return [null, { kind: 'work' }];
      case 'staged':
        return [
          { kind: 'blob', side: { kind: 'head', path: was } },
          { kind: 'blob', side: { kind: 'index', path } },
        ];
      case 'commit':
      case 'range':
      case 'stash': {
        const id = source.kind === 'stash' ? source.oid : source.id;
        // A run's is its oldest commit's parent.
        const below = source.kind === 'range' ? source.oldest : id;
        const parent = (await git.repo(repoId)?.needCommit(below))?.parents[0]?.id ?? null;
        const now: BlobSide =
          source.kind === 'stash' ? { kind: 'stash', oid: id, path } : { kind: 'commit', id, path };
        return [
          parent ? { kind: 'blob', side: { kind: 'commit', id: parent, path: was } } : null,
          { kind: 'blob', side: now },
        ];
      }
    }
  }

  interface Shown {
    kind: 'shown';
    url: string;
    /** A blob address of this view's own, given back when it goes. */
    own: boolean;
    size: number | null;
  }
  /** A side: shown, not there (a new or a deleted picture), larger than is read, or not read. */
  type Got = Shown | { kind: 'none' } | { kind: 'large' } | { kind: 'failed'; error: GitError };

  let pictures = $state.raw<[Got, Got] | null>(null);
  /** The file the pictures that show are of. */
  let pictured = $state('');
  let natural = $state<[string, string]>(['', '']);
  /** Try again reads both sides once more. */
  let attempt = $state(0);

  /** A side git gives no size for is not there: the picture is new, or was deleted. */
  async function load(side: Side, size: number | null): Promise<Got> {
    if (side === null || size === null) return { kind: 'none' };
    if (size > MAX) return { kind: 'large' };
    if (side.kind === 'work') {
      const root = target ? await rootOf(target) : null;
      const url = root && target ? fileUrl(root, target.path) : null;
      return url ? { kind: 'shown', url, own: false, size } : { kind: 'none' };
    }
    const r = await gitApi.gitBlob(repoId, side.side).catch((e: unknown) => ({
      status: 'error' as const,
      error: errorOf(e),
    }));
    if (r.status !== 'ok') return { kind: 'failed', error: r.error };
    const bytes = r.data;
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    return { kind: 'shown', url, own: true, size: bytes.byteLength };
  }

  /** Gives back the blob addresses of this view's own among `got`. */
  const giveBack = (got: readonly Got[] | null) => {
    for (const one of got ?? []) if (one.kind === 'shown' && one.own) URL.revokeObjectURL(one.url);
  };
  $effect(() => {
    const { oldSize, newSize } = diff;
    const path = source.path;
    void attempt;
    let gone = false;
    void (async () => {
      let made: Got[];
      try {
        const [old, now] = await sides();
        made = await Promise.all([load(old, oldSize), load(now, newSize)]);
      } catch (e) {
        made = [{ kind: 'failed', error: errorOf(e) }];
      }
      if (gone) {
        giveBack(made);
        return;
      }
      // The pictures that showed go once these are drawn in their place.
      const before = pictures;
      pictures = [made[0] ?? { kind: 'none' }, made[1] ?? { kind: 'none' }];
      pictured = path;
      natural = ['', ''];
      void tick().then(() => giveBack(before));
    })();
    return () => {
      gone = true;
    };
  });
  onDestroy(() => giveBack(pictures));

  /** A side that could not be read: it says why, and is read again. */
  let failure = $derived(
    pictures?.find((got): got is Extract<Got, { kind: 'failed' }> => got.kind === 'failed') ?? null,
  );
  let large = $derived(pictures !== null && pictures.some((got) => got.kind === 'large'));

  function onload(i: 0 | 1, img: HTMLImageElement): void {
    const { naturalWidth: w, naturalHeight: h } = img;
    const next: [string, string] = [...natural];
    next[i] = w && h ? `${w} × ${h}` : '';
    natural = next;
  }

  const facts = (i: 0 | 1, shown: Shown) =>
    [natural[i], shown.size === null ? '' : formatBytes(shown.size)].filter(Boolean).join(', ');
  /** Which picture a side is: the old one on the left, the new one on the right. */
  const sideName = (i: number) => t(i === 0 ? 'git.diff.imageOld' : 'git.diff.imageNew');
</script>

<div class="flex min-h-0 flex-1 flex-col overflow-auto p-(--space-glyph)" data-git-image>
  {#if pictures === null}
    <LoadingState scale="page" />
  {:else if failure}
    <ErrorState
      scale="row"
      text={t('git.diff.failed', { reason: failure.error.message })}
      actions={[{ label: t('git.tryAgain'), onclick: () => attempt++ }]}
    />
  {:else if pictures.every((got) => got.kind !== 'shown')}
    <EmptyState scale="row" text={t(large ? 'git.diff.imageTooLarge' : 'git.diff.binary')} />
  {:else}
    <div class="grid min-h-0 flex-1 grid-cols-2 gap-(--space-glyph)">
      {#each pictures as shown, i (i)}
        <figure class="flex min-h-0 min-w-0 flex-col gap-2" data-git-image-side={i === 0 ? 'old' : 'new'}>
          {#if shown.kind === 'shown'}
            <div
              class="preview-checker grid min-h-0 flex-1 place-items-center overflow-hidden rounded-md border border-line"
            >
              <img
                src={shown.url}
                alt={t('git.diff.imageAlt', { file: visibleText(pictured), side: sideName(i) })}
                class="max-h-full max-w-full object-contain"
                onload={(e) => onload(i === 0 ? 0 : 1, e.currentTarget as HTMLImageElement)}
              />
            </div>
            <!-- Which picture it is, then its size: the two sides are told apart in words too. -->
            <figcaption class="flex min-w-0 gap-1 text-label text-muted tabular-nums">
              <span class="shrink-0 font-medium text-fg">{sideName(i)}</span>
              {#if facts(i === 0 ? 0 : 1, shown)}
                <span aria-hidden="true">·</span>
                <CutText text={facts(i === 0 ? 0 : 1, shown)} tip />
              {/if}
            </figcaption>
          {:else}
            <div class="flex-1 rounded-md border border-dashed border-line"></div>
            <figcaption class="text-label font-medium text-faint">{sideName(i)}</figcaption>
          {/if}
        </figure>
      {/each}
    </div>
  {/if}
</div>
