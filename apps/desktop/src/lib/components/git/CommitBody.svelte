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

  /** A line of a list: "- " or "* " at its start (its marker), its wrapped lines hang under its words. */
  const BULLET = /^[ \t]*[-*][ \t]/u;
</script>

<script lang="ts">
  // The body of a commit's message: text only, its web addresses through the link dialog, six lines
  // (its paragraphs without the blank lines between them) until more is asked for. A line of a list
  // ("- ", "* ") hangs: its wrapped lines start under its words. Git's comment lines at its end are
  // only in the opened body: a merge's "# Conflicts:" block as the files it names, one a line, cut at
  // their start (their whole path in a tooltip), the rest faint as git wrote them. A body that is
  // only that block says so on its button ("Resolved conflicts in 6 files"), which stays over their
  // files once they are open.
  import { Button, CutText, Pressable } from '$lib/components/ui';
  import { ChevronDown, ChevronUp } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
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
  let lines = $derived(
    (all ? text.trimEnd() : text.trim().replace(/\n[ \t]*(?:\n[ \t]*)+/gu, '\n')).split('\n').map((line) => {
      const bullet = BULLET.exec(line)?.[0] ?? '';
      return { line, bullet, parts: textLinks(line.slice(bullet.length)) };
    }),
  );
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

{#snippet toggle(words: string)}
  <Pressable
    class={[
      'inline-flex h-[22px] items-center gap-1 rounded-xs text-label font-medium text-accent-text decoration-1 underline-offset-2 over:underline',
      !only && 'mt-1',
    ]}
    aria-expanded={all}
    onclick={() => (all = !all)}
    data-git-body-more
  >
    {words}
    {#if all}<ChevronUp size={12} class="shrink-0" />{:else}<ChevronDown size={12} class="shrink-0" />{/if}
  </Pressable>
{/snippet}

<div class={cn('flex flex-col items-start', className)}>
  {#if only}{@render toggle(resolved)}{/if}
  {#if said}
    <div
      bind:this={box}
      class={['w-full text-row leading-5 wrap-anywhere text-muted select-text', !all && 'line-clamp-6']}
      data-git-body
    >
      {#each lines as { line, parts, bullet }, i (i)}
        <span
          class={[
            'block whitespace-pre-wrap',
            bullet && 'pl-[1.1em] -indent-[1.1em]',
            line === '' && 'min-h-[1lh]',
          ]}
          data-git-body-bullet={bullet ? '' : undefined}
        >
          {#if bullet}<span class="inline-block min-w-[1.1em] indent-0">
              {bullet}
            </span>{/if}{#each parts as part, j (j)}{#if part.t === 'url'}{@const href = part.href}<Button
                variant="link"
                class="inline whitespace-normal"
                onclick={() => links.request(href)}
              >
                <VisibleText text={part.text} />
              </Button>{:else}<VisibleText text={part.text} />{/if}{/each}
        </span>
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
          <CutText text={visibleText(path)} at="start" tip class="min-w-0 flex-1 select-text" />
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
