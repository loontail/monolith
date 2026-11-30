<script lang="ts">
  // "Changed files" of a turn: one file opens its tab in Diff against the last commit,
  // several are a list that opens each the same way. Where git shows no change of a file (no
  // repository, committed since) it opens in Edit at the first line the turn changed (the line its
  // patch numbers, else the one that holds what it wrote). The numbers are the turn's own patches. A
  // file that is gone says so and opens nothing.
  import { Button, Menu, StatusLetter } from '$lib/components/ui';
  import { FileTypeIcon } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { baseName, relativePath } from '$lib/chat/tools';
  import { firstAdded, firstLine, type TurnFile } from '$lib/chat/turnFiles';
  import { againstHead, hasDiff } from '$lib/git/diff/changed';
  import type { Resolved } from '$lib/workspace/links';
  import { chatPaths } from '../paths';

  let { files }: { files: readonly TurnFile[] } = $props();
  const t = i18n.t;
  const paths = chatPaths();

  let open = $state(false);
  let asking = $state(false);
  /** Where each file is now; null: it is gone. */
  let found = $state.raw<ReadonlyMap<string, Resolved | null>>(new Map());

  async function find(): Promise<ReadonlyMap<string, Resolved | null>> {
    const all = await Promise.all(
      files.map(async (f) => [f.key, (await paths?.resolve(f.path)) ?? null] as const),
    );
    found = new Map(all);
    return found;
  }

  async function show(file: TurnFile, known: Resolved | null | undefined): Promise<void> {
    const at = known === undefined ? ((await find()).get(file.key) ?? null) : known;
    if (!paths || !at || at.isDir) return;
    if (await hasDiff(at.root, at.target.path)) {
      againstHead(at.target);
      paths.open(at, null, { mode: 'diff', keep: true });
      return;
    }
    const line = firstLine(file);
    paths.open(at, line, { mode: 'edit', keep: true, find: line === null ? firstAdded(file) : null });
  }

  async function one(file: TurnFile): Promise<void> {
    asking = true;
    try {
      const at = (await find()).get(file.key) ?? null;
      if (at) await show(file, at);
      // It is gone: the list says so.
      else open = true;
    } finally {
      asking = false;
    }
  }

  const folder = (file: TurnFile): string => {
    const at = found.get(file.key);
    const shown = at ? relativePath(at.display, at.root.path) : file.path.replaceAll('\\', '/');
    return shown.split('/').slice(0, -1).join('/');
  };
</script>

{#snippet numbers(file: TurnFile)}
  <span class="shrink-0 text-label whitespace-nowrap tabular-nums">
    {#if file.added}<span class="text-change-add">+{file.added}</span>{/if}
    {#if file.removed}<span class="text-change-del">−{file.removed}</span>{/if}
  </span>
{/snippet}

{#if files.length === 1 && files[0] && !open}
  {@const file = files[0]}
  <Button variant="quiet" size="sm" busy={asking} onclick={() => void one(file)} data-changed-files>
    {t('work.changedFiles')}
  </Button>
{:else}
  <Menu.Root
    kind="action"
    bind:open={
      () => open,
      (next) => {
        open = next;
        if (next) void find();
      }
    }
  >
    <Menu.Trigger>
      {#snippet child({ props })}
        <Button {...props} variant="quiet" size="sm" data-changed-files>{t('work.changedFiles')}</Button>
      {/snippet}
    </Menu.Trigger>
    <Menu.Content width={330} maxPicks={10}>
      {#each files as file (file.key)}
        {@const gone = found.get(file.key) === null}
        <Menu.Item disabled={gone} onselect={() => void show(file, found.get(file.key))}>
          <span class="flex min-w-0 items-center gap-2.5">
            <StatusLetter status={gone ? 'D' : file.created ? 'A' : 'M'} />
            <FileTypeIcon name={baseName(file.path)} />
            <span class="flex min-w-0 flex-1 items-baseline gap-[7px]">
              <span class="min-w-0 truncate">{baseName(file.path)}</span>
              <span class="min-w-0 shrink-[999] truncate text-label text-faint">
                {gone ? t('work.deleted') : folder(file)}
              </span>
            </span>
            {@render numbers(file)}
          </span>
        </Menu.Item>
      {/each}
    </Menu.Content>
  </Menu.Root>
{/if}
