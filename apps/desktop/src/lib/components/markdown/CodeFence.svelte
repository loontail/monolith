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
</script>

<script lang="ts">
  // A fenced code block in a message, whole: the language, a copy button, and syntax colours once
  // the fence is complete (a fence that still streams stays plain, and so does one too long to
  // colour). Text and spans only.
  import { CodeBlock, ContextMenu } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Run } from '$lib/chat/highlight';
  import { copyText } from '$lib/workspace/external';

  let { lang, text, partial = false }: { lang: string | null; text: string; partial?: boolean } = $props();
  const t = i18n.t;

  let runs = $state.raw<{ text: string; cls: string | null }[][] | null>(null);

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

<ContextMenu.Root>
  <ContextMenu.Trigger disabled={partial}>
    {#snippet child({ props })}
      <div {...props} class="md-code">
        <CodeBlock
          code={text}
          language={lang ?? undefined}
          runs={runs ?? undefined}
          oncopy={() => void navigator.clipboard.writeText(text).catch(() => undefined)}
        />
      </div>
    {/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content>
    <ContextMenu.Item onselect={() => void copyText(text)}>{t('ui.copy')}</ContextMenu.Item>
  </ContextMenu.Content>
</ContextMenu.Root>
