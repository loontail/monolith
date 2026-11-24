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
  // What a Read showed (W3-06b; ide §8.1): the excerpt with the file's own line numbers and
  // syntax colours, which lines of how many, and "Open at line" (a preview tab of the
  // source at the first line shown). A click on a line number opens the file there.
  import type { Run } from '$lib/chat/highlight';
  import { EXCERPT_LINES, readExcerpt, type ReadFacts } from '$lib/chat/cards';
  import { i18n } from '$lib/i18n/index.svelte';
  import { languageFor } from '$lib/workspace/languages';
  import { chatPaths, clickOptions } from '../../paths';

  let { text, facts, path }: { text: string; facts: ReadFacts; path: string } = $props();
  const t = i18n.t;
  const paths = chatPaths();

  let lines = $derived(readExcerpt(text));
  let all = $state(false);
  let shown = $derived(all ? lines : lines.slice(0, EXCERPT_LINES));
  let first = $derived(lines[0]?.n ?? facts.start ?? 1);
  let last = $derived(lines.at(-1)?.n ?? first);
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
      .catch(() => {});
    return () => {
      gone = true;
    };
  });

  async function openAt(event: MouseEvent, line: number): Promise<void> {
    if (!paths) return;
    event.stopPropagation();
    const resolved = await paths.resolve(path);
    if (resolved) paths.open(resolved, line, clickOptions(event));
  }

  let range = $derived(
    facts.total !== null
      ? t('toolCard.read.rangeOf', { from: first, to: last, total: facts.total })
      : t('toolCard.read.range', { from: first, to: last }),
  );
</script>

<div class="overflow-hidden rounded-lg border border-border bg-code" data-read-card={lines.length}>
  <div class="flex h-7 items-center gap-2 border-b border-border px-3 text-[11.5px] text-faint">
    <span class="tabular-nums">{range}</span>
    {#if facts.capped}<span class="text-state-attention">· {t('toolCard.read.capped')}</span>{/if}
    <span class="flex-1"></span>
    {#if paths}
      <button
        type="button"
        class="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-hover hover:text-foreground"
        data-read-open
        onclick={(e) => void openAt(e, first)}
      >
        {t('toolCard.read.openAt', { line: first })}
      </button>
    {/if}
  </div>
  <div class="max-h-[420px] overflow-auto py-1.5 font-mono text-[12px] leading-[1.6] select-text">
    {#each shown as line, i (line.n)}
      <div class="flex w-max min-w-full">
        <button
          type="button"
          tabindex="-1"
          class="sticky left-0 w-12 shrink-0 bg-code pr-3 text-right text-faint tabular-nums select-none hover:text-foreground"
          title={t('toolCard.read.openAt', { line: line.n })}
          onclick={(e) => void openAt(e, line.n)}
        >
          {line.n}
        </button>
        <!-- prettier-ignore -->
        <span class="pr-4 whitespace-pre text-body">{#if runs?.[i]}{#each runs[i] as run, j (j)}<span class={run.token ? `syn-${run.token}` : undefined}>{run.text}</span>{/each}{:else}{line.text}{/if}</span>
      </div>
    {/each}
  </div>
  {#if lines.length > EXCERPT_LINES}
    <div class="border-t border-border px-3 py-1 text-[11.5px]">
      <button type="button" class="text-muted-foreground hover:text-foreground" onclick={() => (all = !all)}>
        {all ? t('tool.showLess') : t('toolCard.read.all', { count: lines.length })}
      </button>
    </div>
  {/if}
</div>
