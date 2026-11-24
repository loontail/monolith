<script lang="ts">
  // A file tab's view until W3-14's editor replaces it (one line in tab-kinds.ts): the file
  // read-only through W3-06a's `fs_read_text`, with its path, line numbers and highlighting,
  // opened at the line a link asked for or at an Edit's new text, marked for a moment. It
  // reads again each time its tab comes back on screen (agent edits show).
  import { highlight, knownLanguage, type Run } from '$lib/chat/highlight';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import type { TabViewProps } from './tab-kinds';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  /** Lines shown at most; the rest waits for W3-14's editor. */
  const MAX_LINES = 5000;

  const LANGS: Readonly<Record<string, string>> = {
    rs: 'rust',
    ts: 'typescript',
    tsx: 'typescript',
    mts: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    py: 'python',
    go: 'go',
    java: 'java',
    kt: 'kotlin',
    kts: 'kotlin',
    c: 'c',
    h: 'c',
    cc: 'cpp',
    cpp: 'cpp',
    hpp: 'cpp',
    cs: 'csharp',
    css: 'css',
    md: 'markdown',
    json: 'json',
    jsonc: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    toml: 'ini',
    ini: 'ini',
    sh: 'bash',
    bash: 'bash',
    ps1: 'powershell',
    psm1: 'powershell',
    sql: 'sql',
    html: 'xml',
    xml: 'xml',
    svelte: 'xml',
    vue: 'xml',
    svg: 'xml',
    diff: 'diff',
    patch: 'diff',
  };

  type View =
    | { status: 'loading' }
    | { status: 'failed'; message: string }
    | { status: 'ok'; lines: Run[][]; total: number; encoding: string; eol: string };

  let view = $state<View>({ status: 'loading' });
  let mark = $state<number | null>(null);
  let scroller: HTMLElement | undefined = $state();
  let name = $derived(tab.target?.path.split('/').pop() ?? tab.title);
  let crumbs = $derived(
    tab.target ? [tab.target.base.split('\\').pop() ?? '', ...tab.target.path.split('/')] : [],
  );

  function languageOf(file: string): string | null {
    const lower = file.toLowerCase();
    if (lower === 'dockerfile') return 'dockerfile';
    const lang = LANGS[lower.slice(lower.lastIndexOf('.') + 1)] ?? null;
    return lang && knownLanguage(lang) ? lang : null;
  }

  function split(text: string, lang: string | null): Run[][] {
    const runs = highlight(lang, text) ?? [{ text, token: null }];
    const out: Run[][] = [[]];
    for (const run of runs) {
      run.text.split(/\r\n|\r|\n/u).forEach((part, i) => {
        if (i > 0) out.push([]);
        if (part) out.at(-1)?.push({ text: part, token: run.token });
      });
    }
    if (out.length > 1 && out.at(-1)?.length === 0) out.pop();
    return out;
  }

  async function load(): Promise<void> {
    const target = tab.target;
    if (!target) return;
    try {
      const roots = await workspace.wsRoots(target.scope);
      const root =
        roots.status === 'ok'
          ? roots.data.find((r) => r.path.toLowerCase() === target.base.toLowerCase())
          : null;
      if (!root) {
        view = { status: 'failed', message: t('layout.viewer.gone') };
        return;
      }
      const file = await workspace.fsReadText(root.id, target.path, null);
      if (file.status !== 'ok') {
        const code = file.error.code ?? '';
        view = {
          status: 'failed',
          message:
            code === 'notFound'
              ? t('layout.viewer.gone')
              : code === 'binary'
                ? t('layout.viewer.binary')
                : t('layout.viewer.failed'),
        };
        return;
      }
      const all = file.data.text.split(/\r\n|\r|\n/u);
      const shown = all.length > MAX_LINES ? all.slice(0, MAX_LINES).join('\n') : file.data.text;
      view = {
        status: 'ok',
        lines: split(shown, languageOf(name)),
        total: all.length,
        encoding: file.data.meta.encoding,
        eol: String(file.data.meta.eol).toUpperCase(),
      };
    } catch {
      view = { status: 'failed', message: t('layout.viewer.failed') };
    }
  }

  // Read when the tab comes on screen, and again for another target.
  $effect(() => {
    if (visible && tab.target) void load();
  });

  /** The line to show: the one asked for, else the first line holding the find text. */
  let goal = $derived.by(() => {
    if (view.status !== 'ok') return null;
    if (tab.line && tab.line > 0) return Math.min(tab.line, view.lines.length);
    const needle = tab.find?.trim();
    if (!needle) return null;
    const at = view.lines.findIndex((line) =>
      line
        .map((r) => r.text)
        .join('')
        .includes(needle),
    );
    return at >= 0 ? at + 1 : null;
  });

  $effect(() => {
    const line = goal;
    if (!line || !visible || !scroller) return;
    const row = scroller.querySelector<HTMLElement>(`[data-line="${line}"]`);
    row?.scrollIntoView({ block: 'center' });
    mark = line;
    const timer = setTimeout(() => (mark = null), 1600);
    return () => clearTimeout(timer);
  });
</script>

<div class="flex h-full min-h-0 flex-col bg-background" data-file-view>
  <div class="flex h-8 shrink-0 items-center gap-1 border-b border-border px-4 text-[12px] text-faint">
    {#each crumbs as crumb, i (i)}
      {#if i > 0}<span aria-hidden="true">›</span>{/if}
      <span class={cn('truncate', i === crumbs.length - 1 && 'text-muted-foreground')}>{crumb}</span>
    {/each}
    <span class="ml-auto shrink-0 rounded-[4px] px-1.5 text-[11px] ring-1 ring-border">
      {t('layout.viewer.readOnly')}
    </span>
  </div>

  {#if view.status === 'loading'}
    <p class="p-6 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
  {:else if view.status === 'failed'}
    <p class="p-6 text-[13px] text-muted-foreground" role="status">{view.message}</p>
  {:else}
    <div
      bind:this={scroller}
      class="min-h-0 flex-1 overflow-auto py-2 font-mono text-[12.5px] leading-5 select-text"
    >
      {#each view.lines as line, i (i)}
        {@const n = i + 1}
        <div
          class={cn('flex w-max min-w-full', mark === n && 'bg-white/[0.07] transition-colors duration-700')}
          data-line={n}
        >
          <span
            class="sticky left-0 w-14 shrink-0 bg-background pr-4 text-right text-faint tabular-nums select-none"
          >
            {n}
          </span>
          <!-- prettier-ignore -->
          <span class="pr-6 whitespace-pre text-body">{#each line as run, j (j)}<span class={run.token ? `syn-${run.token}` : undefined}>{run.text}</span>{/each}</span>
        </div>
      {/each}
      {#if view.total > MAX_LINES}
        <p class="px-14 py-3 text-[12px] text-faint">{t('layout.viewer.cut', { count: MAX_LINES })}</p>
      {/if}
    </div>
    <footer
      class="flex h-6 shrink-0 items-center justify-end gap-4 border-t border-border px-4 text-[11.5px] text-faint"
    >
      <span>{view.encoding}</span>
      <span>{view.eol}</span>
    </footer>
  {/if}
</div>
