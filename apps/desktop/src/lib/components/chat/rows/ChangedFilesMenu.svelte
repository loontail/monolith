<script lang="ts">
  // "Changed files" of a turn: one opens what the chat changed in it, several are a list. The numbers
  // are the turn's own patches. A file that is gone says so and opens nothing.
  import { Button, Menu, StatusLetter } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { baseName, relativePath } from '$lib/chat/tools';
  import type { TurnFile } from '$lib/chat/turnFiles';
  import type { Resolved } from '$lib/workspace/links';
  import { openChatDiff } from '$lib/workspace/open';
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

  function show(file: TurnFile, at: Resolved | null | undefined): void {
    if (paths && at && !at.isDir) openChatDiff(paths.chatId, at);
    else if (paths && at === undefined) void find().then((now) => show(file, now.get(file.key) ?? null));
  }

  async function one(file: TurnFile): Promise<void> {
    asking = true;
    const at = (await find()).get(file.key) ?? null;
    asking = false;
    if (at) show(file, at);
    // It is gone: the list says so.
    else open = true;
  }

  const folder = (file: TurnFile): string => {
    const at = found.get(file.key);
    const shown = at ? relativePath(at.display, at.root.path) : file.path.replaceAll('\\', '/');
    return shown.split('/').slice(0, -1).join('/');
  };
</script>

{#snippet numbers(file: TurnFile)}
  <span class="shrink-0 text-label whitespace-nowrap tabular-nums">
    {#if file.added}<span class="text-ok">+{file.added}</span>{/if}
    {#if file.removed}<span class="text-error">−{file.removed}</span>{/if}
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
        <Menu.Item disabled={gone} onselect={() => show(file, found.get(file.key))}>
          <span class="flex min-w-0 items-center gap-2.5">
            <StatusLetter status={gone ? 'D' : file.status} />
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
