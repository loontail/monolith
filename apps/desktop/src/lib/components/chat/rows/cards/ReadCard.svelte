<script lang="ts" module>
  // The highlighter loads once, on the first excerpt or code block shown.
  type Highlighter = typeof import('$lib/chat/highlight');
  let loading: Promise<Highlighter> | null = null;
  const load = () =>
    (loading ??= import('$lib/chat/highlight').catch((e: unknown) => {
      loading = null;
      throw e;
    }));
</script>

<script lang="ts">
  // What a Read showed (W3-06b): the excerpt with the file's own line numbers and syntax colours. The
  // file's name opens it at the first line shown.
  import { tick } from 'svelte';
  import { focusInstead, Pressable, scrollStop } from '$lib/components/ui';
  import type { Run } from '$lib/chat/highlight';
  import { EXCERPT_LINES, readExcerpt, type ReadFacts } from '$lib/chat/cards';
  import { baseName } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import { languageFor } from '$lib/workspace/languages';
  import PathLink from '../../PathLink.svelte';

  let { text, facts, path }: { text: string; facts: ReadFacts; path: string } = $props();
  const t = i18n.t;

  let lines = $derived(readExcerpt(text));
  let all = $state(false);
  let shown = $derived(all ? lines : lines.slice(0, EXCERPT_LINES));
  let excerptBox = $state<HTMLElement | null>(null);

  /** "Show all" goes, and the keys go to the lines it opened. */
  async function showAll(): Promise<void> {
    all = true;
    await tick();
    focusInstead(excerptBox);
  }
  let first = $derived(lines[0]?.n ?? facts.start ?? 1);
  let runs = $state.raw<Run[][] | null>(null);

  $effect(() => {
    const lang = languageFor(path);
    const source = lines.map((l) => l.text).join('\n');
    runs = null;
    if (!lang || lines.length === 0) return;
    let gone = false;
    load()
      .then((h) => {
        if (gone || !h.knownLanguage(lang)) return;
        const flat = h.highlight(lang, source);
        if (!flat) return;
        const out: Run[][] = [[]];
        for (const run of flat)
          run.text.split('\n').forEach((part, i) => {
            if (i > 0) out.push([]);
            if (part) out.at(-1)?.push({ text: part, token: run.token });
          });
        runs = out;
      })
      .catch(() => {
        // Plain: the text is all there.
      });
    return () => {
      gone = true;
    };
  });
</script>

<section class="overflow-hidden rounded-md border border-line surface-ground" data-read-card={lines.length}>
  <header class="flex h-[30px] items-center gap-2 border-b border-line px-[13px] text-label">
    <span class="min-w-0 truncate font-mono text-caption">
      <PathLink {path} line={first > 1 ? first : null} text={baseName(path)} />
    </span>
    {#if facts.capped}<span class="text-attention">{t('work.read.capped')}</span>{/if}
  </header>
  <div
    bind:this={excerptBox}
    class="max-h-[420px] overflow-auto py-1.5 font-mono text-code select-text focus-inset"
    {@attach scrollStop}
  >
    {#each shown as line, i (line.n)}
      <div class="flex w-max min-w-full">
        <span
          class="sticky left-0 w-12 shrink-0 surface-own pr-3 text-right text-faint tabular-nums select-none"
        >
          {line.n}
        </span>
        <!-- prettier-ignore -->
        <span class="pr-4 whitespace-pre">{#if runs?.[i]}{#each runs[i] as run, j (j)}<span class={run.token ? `syn-${run.token}` : undefined}>{run.text}</span>{/each}{:else}{line.text}{/if}</span>
      </div>
    {/each}
  </div>
  {#if lines.length > EXCERPT_LINES && !all}
    <Pressable
      inset
      class="flex h-7 w-full items-center border-t border-line px-[13px] text-left text-label text-faint over:bg-hover over:text-fg"
      onclick={showAll}
      data-show-all
    >
      {t('ui.showAll')}
    </Pressable>
  {/if}
</section>
