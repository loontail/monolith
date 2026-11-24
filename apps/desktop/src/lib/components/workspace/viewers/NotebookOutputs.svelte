<script lang="ts">
  // A notebook cell's outputs (W5-05; ide-program §2.7): streams and errors with ANSI colours,
  // pictures as data URLs, SVG through <img>, Markdown and formulas through the chat's safe
  // renderer. HTML opens in a frame without scripts, on a click. JavaScript and widgets are
  // named and never run.
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import type { NotebookOutput } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ansiLine, ansiStart } from '$lib/workspace/ansi';

  let { outputs, onhtml }: { outputs: readonly NotebookOutput[]; onhtml: (html: string) => void } = $props();
  const t = i18n.t;
  const NL = String.fromCharCode(10);

  /** Lines of one text output drawn at first. */
  const LINES = 400;

  function ansi(text: string) {
    const carry = ansiStart();
    return text
      .trimEnd()
      .split('\n')
      .slice(0, LINES)
      .map((line) => ansiLine(line, carry));
  }

  /** LaTeX output as a display formula for the Markdown renderer. */
  function latex(text: string): string {
    const body = text
      .trim()
      .replace(/^\$\$?|\$\$?$/gu, '')
      .trim();
    return `$$\n${body}\n$$`;
  }

  const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
</script>

{#snippet text(value: string, error: boolean)}
  <pre
    class={[
      'overflow-x-auto rounded-md px-3 py-2 font-mono text-[12.5px] leading-[1.55] whitespace-pre select-text',
      error ? 'bg-state-error/10 text-body' : 'text-body',
    ]}>{#each ansi(value) as line, l (l)}{#each line as run, r (r)}<span
          style:color={run.fg ?? undefined}
          style:background-color={run.bg ?? undefined}
          class={[
            run.bold && 'font-semibold',
            run.dim && 'opacity-70',
            run.italic && 'italic',
            run.underline && 'underline',
          ]}>{run.text}</span
        >{/each}{NL}{/each}</pre>
{/snippet}

{#each outputs as output, i (i)}
  <div class="my-1.5" data-notebook-output={output.t}>
    {#if output.t === 'stream'}
      {@render text(output.text, output.error)}
    {:else if output.t === 'error'}
      {@render text(output.traceback || `${output.name}: ${output.value}`, true)}
    {:else}
      {#if output.image}
        <img
          src={`data:${output.image.mime};base64,${output.image.data}`}
          alt=""
          class="max-w-full rounded bg-white"
        />
      {:else if output.svg}
        <img src={svgUrl(output.svg)} alt="" class="max-w-full rounded bg-white" data-notebook-svg />
      {:else if output.latex}
        <Markdown text={latex(output.latex)} />
      {:else if output.markdown}
        <Markdown text={output.markdown} />
      {:else if output.text}
        {@render text(output.text, false)}
      {:else if output.json}
        {@render text(output.json, false)}
      {/if}
      {#if output.html}
        {@const html = output.html}
        <button
          type="button"
          class="mt-1 rounded-md border border-border px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
          data-notebook-html
          onclick={() => onhtml(html)}
        >
          {t('preview.notebook.html')}
        </button>
      {/if}
      {#if output.blocked.length > 0}
        <p class="mt-1 text-[12px] text-state-attention" data-notebook-blocked>
          {t('preview.notebook.blocked', { types: output.blocked.join(', ') })}
        </p>
      {/if}
    {/if}
  </div>
{/each}
