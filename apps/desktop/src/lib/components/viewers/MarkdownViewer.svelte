<script lang="ts">
  // Markdown, rendered: the chat's safe node-tree renderer (no HTML
  // string, raw HTML as text), formulas through KaTeX, and images relative to the file inside its
  // own root only, through `monolith-fs` (the guard checks each one). Remote images stay text; links
  // to the web go through the confirm dialog. A new version on disk is rendered in place, at the
  // same scroll. One too large to render offers its text; one that cannot be read, Show in Explorer.
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { setMarkdownImages } from '$lib/components/markdown/images';
  import { LoadingState, scrollStop } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { parseMarkdown, type Block } from '$lib/markdown';
  import { fileUrl, workspace } from '$lib/workspace';
  import { joinInRoot, parentOf } from '$lib/workspace/links';
  import { openFile } from '$lib/workspace/open';
  import CannotShow from './CannotShow.svelte';
  import type { ViewerProps } from './types';

  let { root, target, stat }: ViewerProps = $props();
  const t = i18n.t;

  /** Markdown files above this are shown as text (the line viewer). */
  const MAX_RENDER = 2 * 1024 * 1024;

  let blocks = $state.raw<Block[] | null>(null);
  let problem = $state<'binary' | 'failed' | 'large' | null>(null);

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
    void stat.version.tag;
    let alive = true;
    void workspace
      .fsReadText(id, path, null)
      .then((r) => {
        if (!alive) return;
        if (r.status !== 'ok') {
          problem = r.error.code === 'binary' ? 'binary' : 'failed';
          return;
        }
        problem = r.data.text.length > MAX_RENDER ? 'large' : null;
        if (!problem) blocks = parseMarkdown(r.data.text);
      })
      .catch(() => {
        if (alive) problem = 'failed';
      });
    return () => {
      alive = false;
    };
  });
</script>

<div class="flex h-full min-h-0 flex-col" data-markdown-viewer>
  {#if problem === 'failed'}
    <CannotShow {root} path={target.path} {stat} text={t('layout.viewer.failed')} failed />
  {:else if problem === 'binary'}
    <CannotShow {root} path={target.path} {stat} text={t('layout.viewer.binary')} />
  {:else if problem === 'large'}
    <CannotShow
      {root}
      path={target.path}
      {stat}
      text={t('preview.markdown.tooLarge')}
      action={{
        label: t('viewer.do.asText'),
        onclick: () => openFile(target, null, { mode: 'edit', keep: true }),
      }}
    />
  {:else if blocks}
    <div class="min-h-0 flex-1 overflow-auto focus-inset" {@attach scrollStop}>
      <article class="mx-auto max-w-[820px] px-8 py-6 text-base leading-relaxed">
        <Markdown {blocks} />
      </article>
    </div>
  {:else}
    <LoadingState scale="page" />
  {/if}
</div>
