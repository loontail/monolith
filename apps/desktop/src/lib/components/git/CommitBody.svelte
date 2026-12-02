<script lang="ts">
  // The body of a commit's message: text only, its web addresses through the link dialog, three
  // lines (its paragraphs without the blank lines between them, the last line cut with an
  // ellipsis) until more is asked for. Git's comment lines at its end (a merge's "# Conflicts:" and
  // the paths under it) are only in the opened body.
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import { textLinks } from '$lib/workspace/links';
  import VisibleText from '../cards/VisibleText.svelte';

  let { text, comments = '' }: { text: string; comments?: string } = $props();
  const t = i18n.t;

  let all = $state(false);
  let box: HTMLElement | undefined = $state();
  /** Three lines do not hold it, at the column's width. */
  let cut = $state(false);
  let parts = $derived(
    textLinks(all ? text.trimEnd() : text.trim().replace(/\n[ \t]*(?:\n[ \t]*)+/gu, '\n')),
  );

  $effect(() => {
    const el = box;
    if (!el || all) return;
    const look = () => (cut = el.scrollHeight > el.clientHeight + 1);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  });
</script>

{#if text.trim() !== ''}
  <p
    bind:this={box}
    class={['whitespace-pre-wrap wrap-anywhere text-muted select-text', !all && 'line-clamp-3']}
    data-git-body
  >
    {#each parts as part, i (i)}{#if part.t === 'url'}{@const href = part.href}<Button
          variant="link"
          class="inline whitespace-normal"
          onclick={() => links.request(href)}
        >
          <VisibleText text={part.text} />
        </Button>{:else}<VisibleText text={part.text} />{/if}{/each}
  </p>
{/if}
{#if all && comments !== ''}
  <p class="mt-1 whitespace-pre-wrap wrap-anywhere text-faint select-text" data-git-body-comments>
    <VisibleText text={comments} />
  </p>
{/if}
{#if all || cut || comments !== ''}
  <Button variant="link" class="mt-1" aria-expanded={all} onclick={() => (all = !all)} data-git-body-more>
    {t(all ? 'git.details.less' : 'git.details.more')}
  </Button>
{/if}
