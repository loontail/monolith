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
  // A fenced code block in a message: the language, a copy button, and syntax colours once
  // the fence is complete (a fence that still streams stays plain). Text and spans only.
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Run } from '$lib/chat/highlight';

  let {
    lang,
    text,
    partial = false,
    caret = false,
  }: { lang: string | null; text: string; partial?: boolean; caret?: boolean } = $props();
  const t = i18n.t;

  let runs = $state.raw<Run[] | null>(null);
  let copied = $state(false);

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
        if (!gone) runs = h.highlight(language, code);
      })
      .catch(() => {
        // Plain mono: the text is all there.
      });
    return () => {
      gone = true;
    };
  });

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1400);
    } catch {
      // No clipboard access: nothing to show.
    }
  }
</script>

<div class="md-code group/code overflow-hidden rounded-[12px] border border-border bg-code">
  <div class="flex h-8 items-center gap-2 border-b border-border bg-code-head pr-1.5 pl-3.5">
    <span class="flex-1 truncate font-mono text-[11.5px] text-muted-foreground lowercase select-none">
      {lang ?? t('code.plain')}
    </span>
    <button
      type="button"
      class="flex h-6 items-center gap-1.5 rounded-md px-2 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
      aria-label={copied ? t('code.copied') : t('code.copy')}
      onclick={() => void copy()}
    >
      {#if copied}<Check class="size-3.5" />{t('code.copied')}{:else}<Copy class="size-3.5" />{t(
          'code.copy',
        )}{/if}
    </button>
  </div>
  <!-- prettier-ignore -->
  <pre class="overflow-x-auto px-4 py-3 font-mono text-[12.75px] leading-[1.62] text-body select-text"><code>{#if runs}{#each runs as run, i (i)}{#if run.token}<span class={`syn-${run.token}`}>{run.text}</span>{:else}{run.text}{/if}{/each}{:else}{text}{/if}{#if caret}<span class="md-caret" aria-hidden="true"></span>{/if}</code></pre>
</div>
