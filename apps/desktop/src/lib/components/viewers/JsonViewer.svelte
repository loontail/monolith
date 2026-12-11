<script lang="ts">
  // JSON and JSONC as a tree: parsed in a worker (up to 50 MB) that
  // keeps the value; each expanded node asks for its children, 200 at a time. The bar expands and
  // collapses everything (as far as 5,000 nodes) and filters keys and values (500 matches, with the
  // way to them). A parse error names its line and column, with the source one click away. YAML,
  // TOML and XML (`tree`) come as JSON from the core and use the same tree. A new version on
  // disk is parsed again with the same nodes open. What it cannot show offers the text first, then
  // Show in Explorer.
  import {
    CutText,
    EmptyState,
    IconButton,
    Input,
    LoadingState,
    Pressable,
    scrollStop,
  } from '@monolith/design-system';
  import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Search } from '@monolith/design-system/icons';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import { workspace } from '$lib/workspace';
  import { JsonClient } from '$lib/workspace/jsonClient';
  import {
    CHILD_PAGE,
    MAX_JSON_BYTES,
    pathId,
    type ChildPage,
    type JsonNode,
    type JsonPath,
    type TreeView,
  } from '$lib/workspace/jsonTree';
  import { openFile } from '$lib/workspace/open';
  import { extensionOf } from '$lib/workspace/preview';
  import { problemKey } from '$lib/workspace/previewData';
  import BarGap from './BarGap.svelte';
  import CannotShow from './CannotShow.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let { root, target, stat, viewer, onfacts }: ViewerProps = $props();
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
  /** The source can be opened instead (a parse error, a file too large for the tree). */
  let asText = $state(false);
  let rootNode = $state<JsonNode | null>(null);
  /** Children per expanded node id, as loaded so far. */
  let kids = $state<Record<string, ChildPage>>({});
  /** Open nodes by id; the root is always open. */
  let open = $state<Record<string, boolean>>({ '[]': true });
  let query = $state('');
  /** What the filter found; null while there is no filter. */
  let found = $state.raw<TreeView | null>(null);
  /** Expand all stopped at its cap. */
  let cut = $state(false);
  let client: JsonClient | null = null;

  async function expand(path: JsonPath, more = false): Promise<void> {
    if (!client) return;
    const id = pathId(path);
    const have = kids[id];
    const start = more && have ? have.items.length : 0;
    const page = await client.children(path, start, CHILD_PAGE);
    const items = more && have ? [...have.items, ...page.items] : page.items;
    kids = { ...kids, [id]: { items, total: page.total } };
  }

  function toggle(path: JsonPath): void {
    const id = pathId(path);
    const next = !open[id];
    open = { ...open, [id]: next };
    if (next && !kids[id]) void expand(path);
  }

  async function expandAll(): Promise<void> {
    if (!client) return;
    const view = await client.expandAll();
    kids = { ...kids, ...view.kids };
    open = { ...open, ...Object.fromEntries(Object.keys(view.kids).map((id) => [id, true])) };
    cut = view.cut;
  }

  function collapseAll(): void {
    open = { '[]': true };
    cut = false;
  }

  /** What could not be read: why, and whether its text can be opened instead. */
  type Unread = { message: string; asText: boolean };

  async function jsonText(id: string, path: string): Promise<string | Unread> {
    const r = await workspace.fsReadText(id, path, null);
    return r.status === 'ok' ? r.data.text : { message: t('layout.viewer.failed'), asText: false };
  }

  async function treeText(id: string, path: string): Promise<string | Unread> {
    const r = await workspace.previewTree(id, path);
    if (r.status === 'ok') return r.data;
    // The core could not make a tree of it; it is text all the same.
    return { message: t(problemKey(r.error.code), { size: formatBytes(stat.size) }), asText: true };
  }

  // What shows, the tree or why there is none, stays until the next reading came to something.
  $effect(() => {
    const id = root.id;
    const path = target.path;
    void stat.version.tag;
    const jsonc =
      ['jsonc', 'json5'].includes(extensionOf(path)) ||
      /(^|\/)(tsconfig|jsconfig|\.vscode\/[^/]+)\.json$/u.test(path);
    if (stat.size > MAX_JSON_BYTES) {
      status = 'failed';
      asText = true;
      message = t('preview.json.tooLarge', { size: formatBytes(MAX_JSON_BYTES) });
      return;
    }
    const c = new JsonClient();
    let alive = true;
    void (async () => {
      const text = viewer === 'tree' ? await treeText(id, path) : await jsonText(id, path);
      if (!alive) return;
      if (typeof text !== 'string') {
        status = 'failed';
        ({ message, asText } = text);
        return;
      }
      const parsed = await c.parse(text, jsonc);
      if (!alive) return;
      if (!parsed.ok) {
        status = 'failed';
        asText = true;
        message =
          parsed.line !== null
            ? t('preview.json.errorAt', { line: parsed.line, column: parsed.column ?? 0 })
            : t('preview.json.error');
        return;
      }
      // The nodes that were open stay open, read from the new value before it shows: the tree that
      // shows stays as it was until then, and gives way to the new one whole.
      const ids = Object.keys(open).filter((key) => open[key]);
      const next: Record<string, ChildPage> = {};
      for (const key of ids) {
        const page = await c.children(JSON.parse(key) as JsonPath, 0, CHILD_PAGE);
        if (!alive) return;
        next[key] = { items: page.items, total: page.total };
      }
      const q = query.trim();
      const filtered = q ? await c.filter(q) : null;
      if (!alive) return;
      client?.close();
      client = c;
      rootNode = parsed.root;
      kids = next;
      if (filtered) found = filtered;
      status = 'ok';
    })().catch(() => {
      if (alive) {
        status = 'failed';
        asText = false;
        message = t('layout.viewer.failed');
      }
    });
    return () => {
      alive = false;
      if (client !== c) c.close();
    };
  });

  $effect(() => () => client?.close());

  // The filter, a moment after the last key.
  $effect(() => {
    const q = query.trim();
    if (!q) {
      found = null;
      return;
    }
    const timer = setTimeout(() => void client?.filter(q).then((view) => (found = view)), 200);
    return () => clearTimeout(timer);
  });

  /** The visible rows: the tree flattened through the open nodes, or what the filter found. */
  let rows = $derived.by((): (Row | More)[] => {
    const out: (Row | More)[] = [];
    if (!rootNode) return out;
    const lists = found ? found.kids : kids;
    const walk = (path: JsonPath, depth: number) => {
      const id = pathId(path);
      const list = lists[id];
      if ((!found && !open[id]) || !list) return;
      for (const item of list.items) {
        const child = [...path, item.step];
        out.push({ id: pathId(child), path: child, depth, node: item });
        if (item.size > 0) walk(child, depth + 1);
      }
      if (!found && list.items.length < list.total)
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

  $effect(() => {
    onfacts?.(rootNode ? [{ key: 'viewer.fact.topLevel', value: sizeText(rootNode) }] : []);
  });

  const COLORS: Record<string, string> = {
    string: 'text-syn-string',
    number: 'text-syn-number',
    boolean: 'text-syn-constant',
    null: 'text-syn-constant',
    object: 'text-faint',
    array: 'text-faint',
  };

  let notes = $derived.by(() => {
    const out: { id: string; text: string }[] = [];
    if (found?.cut)
      out.push({ id: 'filterCut', text: t('viewer.note.firstMatches', { count: found.count }) });
    else if (cut && !found) out.push({ id: 'expandCut', text: t('viewer.note.expandCut') });
    return out;
  });
</script>

<div class="flex h-full min-h-0 flex-col" data-json-viewer={status}>
  {#if status === 'loading'}
    <LoadingState scale="page" />
  {:else if status === 'failed'}
    <CannotShow
      {root}
      path={target.path}
      {stat}
      text={message}
      failed
      action={asText
        ? {
            label: t('viewer.do.asText'),
            onclick: () => openFile(target, null, { mode: 'edit' }),
          }
        : null}
      data-json-error
    />
  {:else if rootNode}
    <div class="relative min-h-0 flex-1">
      <div
        class="absolute inset-0 overflow-auto pt-2.5 pb-float-room font-mono text-code select-text focus-inset"
        {@attach scrollStop}
      >
        <!-- What it says when nothing shows stands outside the tree, which holds its items only. -->
        {#if rootNode.size === 0}
          <p class="px-4 text-faint">{rootNode.preview}</p>
        {:else if found && found.count === 0}
          <div class="font-sans"><EmptyState text={t('viewer.none')} /></div>
        {/if}
        {#if rows.length > 0}
          <div role="tree">
            {#each rows as row (row.id)}
              {#if 'node' in row}
                {@const node = row.node}
                {@const unfolded = found !== null || !!open[row.id]}
                <div
                  class="flex h-[1lh] items-center gap-1 pr-4 whitespace-nowrap over:bg-hover"
                  style:padding-left="{12 + row.depth * 16}px"
                  role="treeitem"
                  aria-selected="false"
                  aria-expanded={node.size > 0 ? unfolded : undefined}
                >
                  {#if node.size > 0 && !found}
                    <Pressable
                      class="grid size-4 shrink-0 place-items-center text-faint over:text-fg"
                      aria-label={open[row.id] ? t('preview.json.collapse') : t('preview.json.expand')}
                      onclick={() => toggle(row.path)}
                    >
                      <ChevronRight
                        size={12}
                        class={cn('transition-transform', open[row.id] && 'rotate-90')}
                      />
                    </Pressable>
                  {:else}
                    <span class="size-4 shrink-0"></span>
                  {/if}
                  <!-- The colon sticks to its key, as JSON and YAML write it. -->
                  <span class="shrink-0">
                    <span class="text-syn-property">{node.key}</span><span class="text-faint">:</span>
                  </span>
                  <CutText text={node.preview} tip class={COLORS[node.type]} />
                  {#if node.size > 0}
                    <span class="text-caption text-faint">{sizeText(node)}</span>
                  {/if}
                </div>
              {:else}
                <div role="treeitem" aria-selected="false">
                  <Pressable
                    class="block py-0.5 text-left text-label text-muted over:text-fg"
                    style="padding-left: {32 + row.depth * 16}px"
                    onclick={() => void expand(row.path, true)}
                  >
                    {t('preview.json.more', { shown: row.shown, total: row.total })}
                  </Pressable>
                </div>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
      <ViewerBar label={t('viewer.bar.tree')}>
        <IconButton
          size="md"
          icon={ChevronsUpDown}
          label={t('viewer.bar.expandAll')}
          onclick={() => void expandAll()}
        />
        <IconButton
          size="md"
          icon={ChevronsDownUp}
          label={t('viewer.bar.collapseAll')}
          onclick={collapseAll}
        />
        <BarGap />
        <Input
          size="sm"
          class="w-field-sm"
          bind:value={query}
          placeholder={t('viewer.bar.filter')}
          aria-label={t('viewer.bar.filter')}
          data-json-filter
        >
          {#snippet leading()}<Search size={14} class="text-faint" />{/snippet}
        </Input>
      </ViewerBar>
    </div>
    <ViewerNote {notes} />
  {/if}
</div>
