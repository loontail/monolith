<script lang="ts">
  // JSON and JSONC as a tree (W3-06b; ide-program §2.2): parsed in a worker (up to 50 MB)
  // that keeps the value; each expanded node asks for its children, 200 at a time. A parse
  // error names its line and column, with the source one click away ("Open as text"). YAML,
  // TOML and XML (`tree`, W5-05) come as JSON from the core and use the same tree.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { JsonClient } from '$lib/workspace/jsonClient';
  import { CHILD_PAGE, MAX_JSON_BYTES, type JsonNode, type JsonPath } from '$lib/workspace/jsonTree';
  import { extensionOf } from '$lib/workspace/preview';
  import { problemKey } from '$lib/workspace/previewData';
  import type { ViewerProps } from './types';

  let { root, target, stat, viewer }: ViewerProps = $props();
  const t = i18n.t;

  interface Row {
    id: string;
    path: JsonPath;
    depth: number;
    node: JsonNode;
  }
  interface More {
    id: string;
    path: JsonPath;
    depth: number;
    shown: number;
    total: number;
  }

  let status = $state<'loading' | 'ok' | 'failed'>('loading');
  let message = $state('');
  let rootNode = $state<JsonNode | null>(null);
  /** Children per expanded node id, as loaded so far. */
  let kids = $state<Record<string, { items: (JsonNode & { step: string | number })[]; total: number }>>({});
  /** Open nodes by id; the root is always open. */
  let open = $state<Record<string, boolean>>({ '[]': true });
  let client: JsonClient | null = null;

  const idOf = (path: JsonPath) => JSON.stringify(path);

  async function expand(path: JsonPath, more = false): Promise<void> {
    if (!client) return;
    const id = idOf(path);
    const have = kids[id];
    const start = more && have ? have.items.length : 0;
    const page = await client.children(path, start, CHILD_PAGE);
    const items = more && have ? [...have.items, ...page.items] : page.items;
    kids = { ...kids, [id]: { items, total: page.total } };
  }

  function toggle(path: JsonPath): void {
    const id = idOf(path);
    const next = !open[id];
    open = { ...open, [id]: next };
    if (next && !kids[id]) void expand(path);
  }

  async function jsonText(id: string, path: string): Promise<string | null> {
    const r = await workspace.fsReadText(id, path, null);
    return r.status === 'ok' ? r.data.text : null;
  }

  async function treeText(id: string, path: string): Promise<string | null> {
    const r = await workspace.previewTree(id, path);
    if (r.status === 'ok') return r.data;
    message = t(problemKey(r.error.code), { size: formatBytes(stat.size) });
    return null;
  }

  $effect(() => {
    const id = root.id;
    const path = target.path;
    const jsonc =
      ['jsonc', 'json5'].includes(extensionOf(path)) ||
      /(^|\/)(tsconfig|jsconfig|\.vscode\/[^/]+)\.json$/u.test(path);
    if (stat.size > MAX_JSON_BYTES) {
      status = 'failed';
      message = t('preview.json.tooLarge', { size: formatBytes(MAX_JSON_BYTES) });
      return;
    }
    const c = new JsonClient();
    client = c;
    let alive = true;
    void (async () => {
      const text = viewer === 'tree' ? await treeText(id, path) : await jsonText(id, path);
      if (!alive) return;
      if (text === null) {
        status = 'failed';
        message ||= t('layout.viewer.failed');
        return;
      }
      const parsed = await c.parse(text, jsonc);
      if (!alive) return;
      if (!parsed.ok) {
        status = 'failed';
        message =
          parsed.line !== null
            ? t('preview.json.errorAt', { line: parsed.line, column: parsed.column ?? 0 })
            : t('preview.json.error');
        return;
      }
      rootNode = parsed.root;
      status = 'ok';
      if (parsed.root.size > 0) await expand([]);
    })().catch(() => {
      if (alive) {
        status = 'failed';
        message = t('layout.viewer.failed');
      }
    });
    return () => {
      alive = false;
      c.close();
      client = null;
    };
  });

  /** The visible rows: the tree flattened through the open nodes. */
  let rows = $derived.by((): (Row | More)[] => {
    const out: (Row | More)[] = [];
    if (!rootNode) return out;
    const walk = (path: JsonPath, depth: number) => {
      const id = idOf(path);
      const list = kids[id];
      if (!open[id] || !list) return;
      for (const item of list.items) {
        const child = [...path, item.step];
        out.push({ id: idOf(child), path: child, depth, node: item });
        if (item.size > 0) walk(child, depth + 1);
      }
      if (list.items.length < list.total)
        out.push({ id: `${id}+`, path, depth, shown: list.items.length, total: list.total });
    };
    walk([], 0);
    return out;
  });

  function sizeText(node: JsonNode): string {
    const one = node.size === 1;
    if (node.type === 'array')
      return t(one ? 'preview.json.item' : 'preview.json.items', { count: node.size });
    if (node.type === 'object')
      return t(one ? 'preview.json.key' : 'preview.json.keys', { count: node.size });
    return t('preview.json.value');
  }

  const COLORS: Record<string, string> = {
    string: 'text-[#ce9178]',
    number: 'text-[#b5cea8]',
    boolean: 'text-[#569cd6]',
    null: 'text-[#569cd6]',
    object: 'text-faint',
    array: 'text-faint',
  };
</script>

<div class="flex h-full min-h-0 flex-col" data-json-viewer={status}>
  {#if status === 'loading'}
    <p class="p-6 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
  {:else if status === 'failed'}
    <p class="p-6 text-[13px] text-muted-foreground" role="status" data-json-error>{message}</p>
  {:else if rootNode}
    <div
      class="min-h-0 flex-1 overflow-auto py-2 font-mono text-[12.5px] leading-[22px] select-text"
      role="tree"
    >
      {#if rootNode.size === 0}
        <p class="px-4 text-faint">{rootNode.preview}</p>
      {/if}
      {#each rows as row (row.id)}
        {#if 'node' in row}
          {@const node = row.node}
          <div
            class="flex items-baseline gap-1 pr-4 whitespace-nowrap hover:bg-hover"
            style:padding-left="{12 + row.depth * 16}px"
            role="treeitem"
            aria-selected="false"
            aria-expanded={node.size > 0 ? !!open[row.id] : undefined}
          >
            {#if node.size > 0}
              <button
                type="button"
                class="grid size-4 shrink-0 place-items-center self-center text-faint hover:text-foreground"
                aria-label={open[row.id] ? t('preview.json.collapse') : t('preview.json.expand')}
                onclick={() => toggle(row.path)}
              >
                <ChevronRight class={cn('size-3 transition-transform', open[row.id] && 'rotate-90')} />
              </button>
            {:else}
              <span class="size-4 shrink-0"></span>
            {/if}
            <span class="text-[#9cdcfe]">{node.key}</span><span class="text-faint">:</span>
            <span class={cn('min-w-0 truncate', COLORS[node.type])}>{node.preview}</span>
            {#if node.size > 0}
              <span class="text-[11px] text-faint">
                {sizeText(node)}
              </span>
            {/if}
          </div>
        {:else}
          <button
            type="button"
            class="block py-0.5 text-left text-[12px] text-muted-foreground hover:text-foreground"
            style:padding-left="{32 + row.depth * 16}px"
            onclick={() => void expand(row.path, true)}
          >
            {t('preview.json.more', { shown: row.shown, total: row.total })}
          </button>
        {/if}
      {/each}
    </div>
  {/if}
  <footer
    class="flex h-7 shrink-0 items-center gap-1.5 border-t border-border px-3 text-[11.5px] text-faint tabular-nums"
  >
    {#if rootNode}
      <span>{sizeText(rootNode)}</span>
    {/if}
    <span class="flex-1"></span>
    <span>{formatBytes(stat.size)}</span>
  </footer>
</div>
