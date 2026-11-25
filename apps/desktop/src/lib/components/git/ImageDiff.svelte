<script lang="ts">
  // A picture's change (docs/design/redesign/git.md 2.7): the old picture and the new one side by side on a
  // checkerboard, each fitted, with its size. A side that is not there (a new or a deleted picture) is left
  // out. The repository's pictures come as bytes (16 MiB at most); the work tree's from its root's file
  // address. An SVG is a picture: its scripts never run.
  import { EmptyState, LoadingState } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { formatBytes } from '$lib/chat/composer';
  import { git } from '$lib/git';
  import { gitApi, type BlobSide, type DiffSource, type FileDiff } from '$lib/git/api';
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
      case 'stash': {
        const id = source.kind === 'commit' ? source.id : source.oid;
        const parent = (await git.repo(repoId)?.needCommit(id))?.parents[0]?.id ?? null;
        const now: BlobSide =
          source.kind === 'commit' ? { kind: 'commit', id, path } : { kind: 'stash', oid: id, path };
        return [
          parent ? { kind: 'blob', side: { kind: 'commit', id: parent, path: was } } : null,
          { kind: 'blob', side: now },
        ];
      }
    }
  }

  interface Shown {
    url: string;
    /** A blob address of this view's own, given back when it goes. */
    own: boolean;
    size: number | null;
  }

  let pictures = $state.raw<[Shown | null, Shown | null] | null>(null);
  let failed = $state(false);
  let natural = $state<[string, string]>(['', '']);

  /** A side git gives no size for is not there: the picture is new, or was deleted. */
  async function load(side: Side, size: number | null): Promise<Shown | null> {
    if (side === null || size === null || size > MAX) return null;
    if (side.kind === 'work') {
      const root = target ? await rootOf(target) : null;
      const url = root && target ? fileUrl(root, target.path) : null;
      return url ? { url, own: false, size } : null;
    }
    const r = await gitApi.gitBlob(repoId, side.side);
    if (r.status !== 'ok') return null;
    const bytes = r.data;
    return { url: URL.createObjectURL(new Blob([bytes], { type })), own: true, size: bytes.byteLength };
  }

  $effect(() => {
    const { oldSize, newSize } = diff;
    void source;
    let gone = false;
    let made: (Shown | null)[] = [];
    failed = false;
    void (async () => {
      try {
        const [old, now] = await sides();
        made = await Promise.all([load(old, oldSize), load(now, newSize)]);
        if (gone) return;
        pictures = [made[0] ?? null, made[1] ?? null];
        natural = ['', ''];
      } catch {
        if (!gone) failed = true;
      }
    })();
    return () => {
      gone = true;
      for (const shown of made) if (shown?.own) URL.revokeObjectURL(shown.url);
    };
  });

  function onload(i: 0 | 1, img: HTMLImageElement): void {
    const { naturalWidth: w, naturalHeight: h } = img;
    const next: [string, string] = [...natural];
    next[i] = w && h ? `${w} × ${h}` : '';
    natural = next;
  }

  const facts = (i: 0 | 1, shown: Shown) =>
    [natural[i], shown.size === null ? '' : formatBytes(shown.size)].filter(Boolean).join(', ');
</script>

<div class="flex min-h-0 flex-1 flex-col overflow-auto p-[18px]" data-git-image>
  {#if failed}
    <EmptyState scale="row" text={t('git.diff.binary')} />
  {:else if pictures === null}
    <LoadingState scale="row" text={t('git.diff.loading')} />
  {:else if pictures[0] === null && pictures[1] === null}
    <EmptyState scale="row" text={t('git.diff.imageTooLarge')} />
  {:else}
    <div class="grid min-h-0 flex-1 grid-cols-2 gap-[18px]">
      {#each pictures as shown, i (i)}
        <figure class="flex min-h-0 min-w-0 flex-col gap-2" data-git-image-side={i === 0 ? 'old' : 'new'}>
          {#if shown}
            <div
              class="preview-checker grid min-h-0 flex-1 place-items-center overflow-hidden rounded-md border border-line"
            >
              <img
                src={shown.url}
                alt={visibleText(source.path)}
                class="max-h-full max-w-full object-contain"
                onload={(e) => onload(i === 0 ? 0 : 1, e.currentTarget as HTMLImageElement)}
              />
            </div>
            <figcaption class="text-label text-muted tabular-nums">
              {facts(i === 0 ? 0 : 1, shown)}
            </figcaption>
          {:else}
            <div class="flex-1 rounded-md border border-dashed border-line"></div>
          {/if}
        </figure>
      {/each}
    </div>
  {/if}
</div>
