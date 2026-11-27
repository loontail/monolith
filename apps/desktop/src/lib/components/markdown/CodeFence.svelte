<script lang="ts" module>
  // The highlighter loads once, on the first code block shown ($lib/chat/highlight).
  type Highlighter = typeof import('$lib/chat/highlight');
  let loading: Promise<Highlighter> | null = null;
  const load = () =>
    (loading ??= import('$lib/chat/highlight').catch((e: unknown) => {
      // A failed load stays plain and is tried again by the next code block.
      loading = null;
      throw e;
    }));

  /** A longer block shows its first lines until it is asked for. */
  const LONG_LINES = 60;
  const SHOWN_LINES = 40;
</script>

<script lang="ts">
  // A fenced code block in a message: the language, a copy button, and syntax colours once the fence
  // is complete (a fence that still streams stays plain). Text and spans only.
  import { tick } from 'svelte';
  import { CodeBlock, ContextMenu, focusInstead, Pressable } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Run } from '$lib/chat/highlight';
  import { copyText } from '$lib/workspace/external';

  let { lang, text, partial = false }: { lang: string | null; text: string; partial?: boolean } = $props();
  const t = i18n.t;

  let runs = $state.raw<{ text: string; cls: string | null }[][] | null>(null);
  let all = $state(false);
  let block = $state<HTMLElement | null>(null);

  /** "Show all" goes, and the keys go to the code it opened. */
  async function showAll(): Promise<void> {
    all = true;
    await tick();
    focusInstead(block?.querySelector('pre'));
  }
  let lines = $derived(text.split('\n'));
  let cut = $derived(!partial && !all && lines.length > LONG_LINES);
  let shown = $derived(cut ? lines.slice(0, SHOWN_LINES).join('\n') : text);

  function byLine(flat: readonly Run[]): { text: string; cls: string | null }[][] {
    const out: { text: string; cls: string | null }[][] = [[]];
    for (const run of flat)
      run.text.split('\n').forEach((part, i) => {
        if (i > 0) out.push([]);
        if (part) out.at(-1)?.push({ text: part, cls: run.token ? `syn-${run.token}` : null });
      });
    return out;
  }

  $effect(() => {
    const code = text;
    const language = lang;
    if (partial || !language) {
      runs = null;
      return;
    }
    let gone = false;
    load()
      .then((h) => {
        const flat = gone ? null : h.highlight(language, code);
        if (!gone) runs = flat ? byLine(flat) : null;
      })
      .catch(() => {
        // Plain mono: the text is all there.
      });
    return () => {
      gone = true;
    };
  });
</script>

{#snippet more()}
  <Pressable
    inset
    class="flex h-7 w-full items-center border-t border-line px-[13px] text-left text-label text-faint over:bg-hover over:text-fg"
    onclick={showAll}
    data-show-all
  >
    {t('ui.showAll')}
  </Pressable>
{/snippet}

<ContextMenu.Root>
  <ContextMenu.Trigger disabled={partial}>
    {#snippet child({ props })}
      <div bind:this={block} {...props} class="md-code">
        <CodeBlock
          code={shown}
          language={lang ?? undefined}
          runs={runs ? (cut ? runs.slice(0, SHOWN_LINES) : runs) : undefined}
          oncopy={() => void navigator.clipboard.writeText(text).catch(() => undefined)}
          foot={cut ? more : undefined}
        />
      </div>
    {/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content>
    <ContextMenu.Item onselect={() => void copyText(text)}>{t('ui.copy')}</ContextMenu.Item>
  </ContextMenu.Content>
</ContextMenu.Root>
