<script lang="ts">
  // The body of a commit's message (docs/design/redesign/git.md 2.6): text only, its web addresses through
  // the link dialog, twelve lines until more is asked for.
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import { textLinks } from '$lib/workspace/links';
  import VisibleText from '../cards/VisibleText.svelte';

  let { text }: { text: string } = $props();
  const t = i18n.t;
  const LINES = 12;

  let all = $state(false);
  let lines = $derived(text.trimEnd().split('\n'));
  let cut = $derived(lines.length > LINES);
  let parts = $derived(textLinks((all ? lines : lines.slice(0, LINES)).join('\n')));
</script>

<p class="whitespace-pre-wrap wrap-anywhere text-muted select-text">
  {#each parts as part, i (i)}{#if part.t === 'url'}{@const href = part.href}<Button
        variant="link"
        class="inline whitespace-normal"
        onclick={() => links.request(href)}
      >
        <VisibleText text={part.text} />
      </Button>{:else}<VisibleText text={part.text} />{/if}{/each}
</p>
{#if cut}
  <Button variant="link" class="mt-1" aria-expanded={all} onclick={() => (all = !all)}>
    {t(all ? 'git.details.less' : 'git.details.more')}
  </Button>
{/if}
