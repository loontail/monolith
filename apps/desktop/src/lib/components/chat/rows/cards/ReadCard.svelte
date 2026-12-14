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
  // What a Read showed: the whole excerpt with the file's own line numbers and syntax colours, in a
  // box that scrolls. The lines its box shows come at once, the rest a piece a frame, so a long one
  // never takes a frame of its own and the box is as high from the start. The file's name opens it
  // at the first line shown.
  import { scrollStop, sideScroll } from '@monolith/design-system';
  import type { Run } from '$lib/chat/highlight';
  import { EXCERPT_LINES, readExcerpt, type ReadFacts } from '$lib/chat/cards';
  import { baseName } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import { languageFor } from '$lib/workspace/languages';
  import PathLink from '../../PathLink.svelte';

  let {
    text,
    facts,
    path,
    lift = false,
  }: {
    text: string;
    facts: ReadFacts;
    path: string;
    /** It stands out of the transcript's ground instead of being set into a card. */
    lift?: boolean;
  } = $props();
  const t = i18n.t;
  /** Lines per frame after the first ones. */
  const PIECE = 200;

  let lines = $derived(readExcerpt(text));
  let mounted = $state(EXCERPT_LINES);
  $effect(() => {
    if (mounted >= lines.length) return;
    const frame = requestAnimationFrame(() => (mounted += PIECE));
    return () => cancelAnimationFrame(frame);
  });
  let shown = $derived(lines.slice(0, mounted));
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

<section
  class={['overflow-hidden rounded-md border border-line', lift ? 'surface-card' : 'surface-ground']}
  data-read-card={lines.length}
>
  <header class="flex min-h-row items-center gap-2 border-b border-line px-card-in text-label">
    <PathLink
      {path}
      line={first > 1 ? first : null}
      text={baseName(path)}
      cut
      class="font-mono text-caption"
    />
    {#if facts.capped}<span class="text-attention">{t('work.read.capped')}</span>{/if}
  </header>
  <div
    class="max-h-console overflow-auto py-1.5 font-mono text-code select-text focus-inset"
    {@attach scrollStop}
    {@attach sideScroll}
  >
    {#each shown as line, i (line.n)}
      <div class="flex w-max min-w-full">
        <span
          class="sticky left-0 w-12 shrink-0 surface-own pr-3 text-right text-faint tabular-nums select-none"
          data-gutter
        >
          {line.n}
        </span>
        <!-- prettier-ignore -->
        <span class="pr-4 whitespace-pre">{#if runs?.[i]}{#each runs[i] as run, j (j)}<span class={run.token ? `syn-${run.token}` : undefined}>{run.text}</span>{/each}{:else}{line.text}{/if}</span>
      </div>
    {/each}
  </div>
</section>
