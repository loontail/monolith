<script lang="ts" module>
  /** Git's "# Conflicts:" block of a message's comment lines: the files it lists, and what follows it. */
  export interface Conflicts {
    readonly paths: readonly string[];
    /** The comment lines after the block, '' without any. */
    readonly rest: string;
  }

  const HEAD = /^#\s*Conflicts:\s*$/u;
  const PATH = /^#\s+(\S.*)$/u;

  /**
   * The files a merge's comment lines say had conflicts ("# Conflicts:", then "#\t<path>" each), or
   * null where they do not start so. A "#" alone or a blank line ends the list.
   */
  export function conflictsOf(comments: string): Conflicts | null {
    const lines = comments.split('\n');
    const start = lines.findIndex((line) => line.trim() !== '');
    if (start < 0 || !HEAD.test(lines[start] ?? '')) return null;
    const paths: string[] = [];
    let at = start + 1;
    for (; at < lines.length; at++) {
      const path = PATH.exec(lines[at] ?? '')?.[1]?.trimEnd();
      if (path === undefined) break;
      paths.push(path);
    }
    if (paths.length === 0) return null;
    return { paths, rest: lines.slice(at).join('\n').trim() };
  }
</script>

<script lang="ts">
  // The body of a commit's message: text only, its web addresses through the link dialog, six lines
  // until more is asked for. Its lines flow at the column's width: what git or an editor wrapped at
  // its column joins again, a break written on purpose stays (`messageBlocks`). A paragraph stands 6 px
  // under the one before, an item of a list 2; an item hangs, its marker ("•" for any bullet, a
  // number as written) in a column of its own; code is a well of its own lines. The same air closed
  // and open, so opening it moves none of its first lines. Git's comment lines at its end are only in
  // the opened body: a merge's "# Conflicts:" block as the files it names, one a line, cut at their
  // start (their whole path in a tooltip), the rest faint as git wrote them. A body that is only that
  // block says so on its button ("Resolved conflicts in 6 files"), which stays over their files once
  // they are open.
  import { Button, CutText, Pressable } from '$lib/components/ui';
  import { ChevronDown, ChevronUp } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { messageBlocks, type Block } from '$lib/git/reflow';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { textLinks } from '$lib/workspace/links';
  import VisibleText from '../cards/VisibleText.svelte';

  let {
    text,
    comments = '',
    class: className,
  }: { text: string; comments?: string; class?: string } = $props();
  const t = i18n.t;
  let all = $state(false);
  let box: HTMLElement | undefined = $state();
  /** Six lines (`line-clamp-6`) do not hold it, at the column's width. */
  let cut = $state(false);
  let said = $derived(text.trim() !== '');
  let blocks = $derived(messageBlocks(text));
  /**
   * How far an item's words stand in from its marker (`--hang`): a bullet's 1.25em; a number's the
   * widest of its list's numbers and 0.5em after it.
   */
  let hangs = $derived.by(() => {
    const out: string[] = [];
    let i = 0;
    while (i < blocks.length) {
      const block = blocks[i];
      if (block?.kind !== 'item' || !block.ordered) {
        out.push('1.25em');
        i++;
        continue;
      }
      let end = i;
      let widest = 0;
      for (let at = blocks[end]; at?.kind === 'item' && at.ordered; at = blocks[++end])
        widest = Math.max(widest, at.marker.length);
      for (let k = i; k < end; k++) out.push(`calc(${widest}ch + 0.5em)`);
      i = end;
    }
    return out;
  });
  /** The air over a block: none over the first, 6 px after a blank line, 2 on the next line. */
  const air = (block: Block, i: number) => (i === 0 ? '' : block.gap === 'para' ? 'mt-1.5' : 'mt-0.5');
  let conflicts = $derived(comments === '' ? null : conflictsOf(comments));
  /** Git's comment lines that are not the files of its conflicts. */
  let rest = $derived(conflicts ? conflicts.rest : comments.trim());
  let resolved = $derived(
    conflicts === null
      ? ''
      : conflicts.paths.length === 1
        ? t('git.details.conflicts.one')
        : t('git.details.conflicts.many', { n: conflicts.paths.length }),
  );
  /** Its body is git's conflicts alone: the button says so over their files, opened or not. */
  let only = $derived(!said && conflicts !== null);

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

<!-- A line's words, its web addresses links through the link dialog. -->
{#snippet words(line: string)}{#each textLinks(line) as part, j (j)}{#if part.t === 'url'}{@const href =
        part.href}<Button variant="link" class="inline whitespace-normal" onclick={() => links.request(href)}>
        <VisibleText text={part.text} />
      </Button>{:else}<VisibleText text={part.text} />{/if}{/each}{/snippet}

<!-- A block's lines, a break between them. -->
{#snippet lined(lines: readonly string[])}{#each lines as line, j (j)}{#if j > 0}<br />{/if}{@render words(
      line,
    )}{/each}{/snippet}

{#snippet toggle(label: string)}
  <Pressable
    class={[
      'inline-flex h-[22px] items-center gap-1 rounded-xs text-label font-medium text-accent-text decoration-1 underline-offset-2 over:underline',
      !only && 'mt-1',
    ]}
    aria-expanded={all}
    onclick={() => (all = !all)}
    data-git-body-more
  >
    {label}
    {#if all}<ChevronUp size={12} class="shrink-0" />{:else}<ChevronDown size={12} class="shrink-0" />{/if}
  </Pressable>
{/snippet}

<div class={cn('flex flex-col items-start', className)}>
  {#if only}{@render toggle(resolved)}{/if}
  {#if said}
    <!-- The clamp counts the lines of its blocks, each a plain block of its own (no flex or grid,
         which the clamp would not see into). -->
    <div
      bind:this={box}
      class={['w-full text-row leading-5 wrap-anywhere text-muted select-text', !all && 'line-clamp-6']}
      data-git-body
    >
      {#each blocks as block, i (i)}
        {#if block.kind === 'code'}
          <pre
            class={[
              'code rounded-sm px-2 py-1.5 font-mono text-code whitespace-pre-wrap wrap-anywhere text-muted',
              air(block, i),
            ]}
            data-git-body-code>{block.text}</pre>
        {:else if block.kind === 'item'}
          <!-- Its spaces as written: nothing between the tags here. -->
          <p
            class={['whitespace-pre-wrap', air(block, i)]}
            style:--hang={hangs[i]}
            style:padding-left="var(--hang)"
            style:text-indent="calc(-1 * var(--hang))"
            data-git-body-item={block.ordered ? 'ordered' : 'bullet'}
          >
            <span
              class={[
                'inline-block indent-0 text-faint tabular-nums',
                block.ordered && 'pr-[0.5em] text-right',
              ]}
              style:width="var(--hang)"
              aria-hidden={block.ordered ? undefined : 'true'}
            >
              {block.ordered ? block.marker : '•'}
            </span>{@render lined(block.lines)}
          </p>
        {:else}
          <p
            class={['whitespace-pre-wrap', air(block, i)]}
            data-git-body-text={block.kind === 'quote' ? 'quote' : ''}
          >
            {@render lined(block.lines)}
          </p>
        {/if}
      {/each}
    </div>
  {/if}
  {#if all && conflicts}
    <!-- The files git named, each a line of its own, their ends kept. -->
    {#if said}
      <p class="mt-1.5 text-label text-faint" data-git-conflicts-head>{resolved}</p>
    {/if}
    <ul class="mt-1 flex w-full flex-col font-mono text-code text-muted" data-git-conflicts>
      {#each conflicts.paths as path, i (i)}
        <li class="flex h-[22px] min-w-0 items-center" data-git-conflict={path}>
          <CutText text={visibleText(path)} at="start" align="start" tip class="min-w-0 flex-1 select-text" />
        </li>
      {/each}
    </ul>
  {/if}
  {#if all && rest !== ''}
    <p
      class="mt-1 w-full font-mono text-code leading-5 whitespace-pre-wrap wrap-anywhere text-faint select-text"
      data-git-body-comments
    >
      <VisibleText text={rest} />
    </p>
  {/if}
  {#if !only && (all || cut || comments !== '')}
    {@render toggle(t(all ? 'git.details.less' : 'git.details.more'))}
  {/if}
</div>

<style>
  /* Code sunk into the ground it stands on, as a well: 6 round, at least 6 px from any corner. */
  .code {
    background-color: var(--well);
    box-shadow: var(--well-rim);
  }
</style>
