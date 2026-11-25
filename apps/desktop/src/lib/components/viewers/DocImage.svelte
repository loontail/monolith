<script lang="ts">
  // A picture inside a document (W5-05): read from the package when it comes near the view,
  // shown as a `blob:` through <img>. The core took its type from its first bytes.
  import { onMount } from 'svelte';
  import type { RootInfo } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { workspace } from '$lib/workspace';
  import { pictureBlob, unframe } from '$lib/workspace/previewData';

  let {
    root,
    path,
    part,
    alt,
    width,
    height,
  }: { root: RootInfo; path: string; part: string; alt: string; width: number; height: number } = $props();
  const t = i18n.t;

  let box: HTMLDivElement;
  let url = $state<string | null>(null);
  let failed = $state(false);

  async function load(): Promise<void> {
    try {
      const r = await workspace.previewPart(root.id, path, part);
      const got = r.status === 'ok' ? unframe(r.data) : null;
      const blob = got ? pictureBlob(got.header, got.body) : null;
      if (!blob) {
        failed = true;
        return;
      }
      url = URL.createObjectURL(blob);
    } catch {
      failed = true;
    }
  }

  onMount(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        void load();
      },
      { rootMargin: '600px' },
    );
    observer.observe(box);
    return () => {
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  });
</script>

<div
  bind:this={box}
  class="my-2"
  style:min-height={url || failed ? undefined : `${Math.min(height || 80, 400)}px`}
>
  {#if failed}
    <span class="rounded-xs border border-line px-2 py-1 text-caption text-faint">
      {alt || t('preview.document.imageFailed')}
    </span>
  {:else if url}
    <img
      src={url}
      {alt}
      title={alt || undefined}
      class="max-w-full"
      style:width={width > 0 ? `${width}px` : undefined}
      data-document-image
      onerror={() => (failed = true)}
    />
  {/if}
</div>
