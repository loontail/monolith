<script lang="ts">
  // Markdown, rendered (W3-06b; ide-program §2.2): the chat's safe node-tree renderer (no
  // HTML string, raw HTML as text), formulas through KaTeX, and images relative to the file
  // inside its own root only, through `monolith-fs` (the guard checks each one). Remote
  // images stay text; links to the web go through the confirm dialog.
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { setMarkdownImages } from '$lib/components/markdown/images';
  import { i18n } from '$lib/i18n/index.svelte';
  import { parseMarkdown, type Block } from '$lib/markdown';
  import { fileUrl, workspace } from '$lib/workspace';
  import { joinInRoot, parentOf } from '$lib/workspace/links';
  import type { ViewerProps } from './types';

  let { root, target }: ViewerProps = $props();
  const t = i18n.t;

  /** Markdown files above this are shown as text (the line viewer). */
  const MAX_RENDER = 2 * 1024 * 1024;

  let blocks = $state.raw<Block[] | null>(null);
  let failed = $state<string | null>(null);

  setMarkdownImages({
    resolve: async (href) => {
      const rel = joinInRoot(parentOf(target.path), href);
      const src = rel === null ? null : fileUrl(root, rel);
      return src === null ? null : { src };
    },
  });

  $effect(() => {
    const id = root.id;
    const path = target.path;
    let alive = true;
    void workspace
      .fsReadText(id, path, null)
      .then((r) => {
        if (!alive) return;
        if (r.status !== 'ok') {
          failed = r.error.code === 'binary' ? t('layout.viewer.binary') : t('layout.viewer.failed');
          return;
        }
        blocks =
          r.data.text.length > MAX_RENDER
            ? [{ t: 'raw', text: t('preview.markdown.tooLarge') }]
            : parseMarkdown(r.data.text);
      })
      .catch(() => {
        if (alive) failed = t('layout.viewer.failed');
      });
    return () => {
      alive = false;
    };
  });
</script>

<div class="h-full overflow-auto" data-markdown-viewer>
  {#if failed}
    <p class="p-6 text-base text-muted" role="status">{failed}</p>
  {:else if blocks}
    <article class="mx-auto max-w-[820px] px-8 py-6 text-base leading-[1.7]">
      <Markdown {blocks} />
    </article>
  {:else}
    <p class="p-6 text-base text-faint">{t('layout.viewer.loading')}</p>
  {/if}
</div>
