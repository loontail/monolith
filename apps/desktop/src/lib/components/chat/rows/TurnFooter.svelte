<script lang="ts">
  // After a turn: a muted line with its duration, tokens (in, out, of the output thinking),
  // and Copy for the turn's answer. A
  // turn the CLI started itself says why, from its `origin` (W3-01a, G13): "After Agent
  // Explore finished", "Started by a wakeup", "Started by a scheduled job" (the runtime takes
  // these two from the turn's lifecycle frame, V1), "From another session". A turn that
  // changed files has "Changed files" (chat.md 2.6): one opens its tab in Diff, several are a menu
  // of them; a file git shows no change of (no repository, committed since) opens in Edit at the
  // first line the turn changed.
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import { formatDuration, formatTokens } from '$lib/chat/format';
  import type { TurnItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { baseName } from '$lib/chat/tools';
  import { buildTurns, firstAdded, firstLine, type TurnFile } from '$lib/chat/turnFiles';
  import { Button, Menu, StatusLetter } from '$lib/components/ui';
  import { againstHead, hasDiff } from '$lib/git/diff/changed';
  import { sessions } from '$lib/stores';
  import type { Resolved } from '$lib/workspace/links';
  import { KIND_LABEL } from '../../activity/kinds';
  import { chatPaths } from '../paths';

  let { item }: { item: TurnItem } = $props();
  const t = i18n.t;
  let copied = $state(false);

  let input = $derived(item.usage.input + item.usage.cacheRead + item.usage.cacheWrite);
  let duration = $derived(formatDuration(item.durationMs));

  // What the turn changed, of this chat's own turns (a branch also shows its parents').
  const paths = chatPaths();
  let changed = $derived.by(() => {
    const own = paths ? sessions.get(paths.chatId)?.timeline : undefined;
    if (!own || !item.owner || own !== item.owner) return null;
    return buildTurns(own.edits.filter((edit) => (edit.turn ?? 0) === item.turn))[0] ?? null;
  });

  /** Where the chat's folders find each file the turn changed; null: it is gone. */
  let found = $state.raw<ReadonlyMap<string, Resolved | null>>(new Map());
  $effect(() => {
    const list = changed?.files ?? [];
    if (!paths || list.length === 0) return;
    let alive = true;
    void Promise.all(list.map(async (f) => [f.key, await paths.resolve(f.path)] as const)).then((pairs) => {
      if (alive) found = new Map(pairs);
    });
    return () => {
      alive = false;
    };
  });

  /**
   * Its tab in Diff against the last commit, or in Edit at the first line the turn changed where git
   * shows no change of it (the line its patch numbers, else the one that holds what it wrote).
   */
  async function openChange(file: TurnFile): Promise<void> {
    const resolved = found.get(file.key) ?? (await paths?.resolve(file.path));
    if (!resolved || !paths) return;
    if (await hasDiff(resolved.root, resolved.target.path)) {
      againstHead(resolved.target);
      paths.open(resolved, null, { mode: 'diff', keep: true });
      return;
    }
    const line = firstLine(file);
    paths.open(resolved, line, { mode: 'edit', keep: true, find: line === null ? firstAdded(file) : null });
  }

  /** Its folder, as the chat's roots name it (as the tool named it when it is gone). */
  function folderOf(file: TurnFile): string {
    const at = found.get(file.key);
    const path = at ? at.target.path : file.path.replaceAll('\\', '/');
    return path.split('/').slice(0, -1).join('/');
  }

  /** The task whose end started the turn (by its run), in whichever chat knows it. */
  function taskName(runId: string | null): string | null {
    if (!runId) return null;
    for (const session of sessions.live.values())
      for (const task of session.parts.activity.tasks.values())
        if (task.runId === runId) {
          const kind = t(KIND_LABEL[task.kind]);
          const name = task.kind === 'agent' ? (task.subagentType ?? task.title) : task.title;
          return name ? `${kind} ${name}` : kind;
        }
    return null;
  }
  let origin = $derived.by((): string | null => {
    const o = item.origin;
    if (!o || o.kind === 'human') return null;
    switch (o.kind) {
      case 'task-notification': {
        const name = taskName(o.runId);
        return name ? t('activity.origin.task', { name }) : t('activity.origin.taskNotification');
      }
      case 'peer':
        return t('activity.origin.peer');
      case 'channel':
        return t('activity.origin.channel');
      case 'auto-continuation':
        return t('activity.origin.auto');
      case 'wakeup':
        return t('activity.origin.wakeup');
      case 'cron':
        return t('activity.origin.cron');
      default:
        // A scheduled fire of another kind.
        return t('activity.origin.scheduled');
    }
  });

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(item.answer);
      copied = true;
      setTimeout(() => (copied = false), 1400);
    } catch {
      // No clipboard access.
    }
  }
</script>

<div class="flex h-7 items-center gap-1 text-caption text-faint" data-turn-footer>
  {#if item.answer}
    <button
      type="button"
      class="-ml-1.5 flex h-6 items-center gap-1.5 rounded-sm px-1.5 text-faint transition-colors hover:bg-hover hover:text-fg"
      aria-label={copied ? t('code.copied') : t('turn.copy')}
      title={copied ? t('code.copied') : t('turn.copy')}
      onclick={() => void copy()}
    >
      {#if copied}<Check class="size-3.5" />{:else}<Copy class="size-3.5" />{/if}
    </button>
  {/if}
  <span class="flex items-center gap-1.5 tabular-nums">
    {#if origin}
      <span class="text-muted" data-turn-origin={item.origin?.kind}>{origin}</span>
      {#if duration || input > 0 || item.usage.output > 0}<span aria-hidden="true">·</span>{/if}
    {/if}
    {#if duration}<span>{duration}</span>{/if}
    {#if input > 0 || item.usage.output > 0}
      {#if duration}<span aria-hidden="true">·</span>{/if}
      <span
        title={t('turn.tokensTitle', {
          input: item.usage.input,
          cacheRead: item.usage.cacheRead,
          cacheWrite: item.usage.cacheWrite,
          output: item.usage.output,
        })}
      >
        {t('turn.tokens', { input: formatTokens(input), output: formatTokens(item.usage.output) })}
      </span>
      {#if item.usage.thinking > 0}
        <span title={t('turn.thinkingTitle', { tokens: item.usage.thinking })}>
          ({t('turn.thinking', { tokens: formatTokens(item.usage.thinking) })})
        </span>
      {/if}
    {/if}
  </span>
  {#if changed}
    {@const [only] = changed.files}
    <span class="ml-3 flex shrink-0 items-center" data-turn-changes={changed.files.length}>
      {#if changed.files.length === 1 && only}
        <Button
          size="sm"
          variant="quiet"
          why={found.get(only.key) === null ? t('file.strip.deleted') : undefined}
          onclick={() => void openChange(only)}
        >
          {t('turn.changed')}
        </Button>
      {:else}
        <Menu.Root kind="action">
          <Menu.Trigger>
            {#snippet child({ props })}
              <Button {...props} size="sm" variant="quiet">{t('turn.changed')}</Button>
            {/snippet}
          </Menu.Trigger>
          <Menu.Content width={330} label={t('turn.changed')}>
            {#each changed.files as file (file.key)}
              {@const gone = found.get(file.key) === null}
              {#snippet letter()}
                <StatusLetter status={gone ? 'D' : file.created ? 'A' : 'M'} />
              {/snippet}
              <Menu.Item leading={letter} disabled={gone} onselect={() => void openChange(file)}>
                <span class="flex min-w-0 items-baseline gap-[7px]" data-turn-file={baseName(file.path)}>
                  <span class="min-w-0 truncate">{baseName(file.path)}</span>
                  <span
                    class="min-w-0 flex-1 shrink-[999] truncate text-label {gone
                      ? 'text-muted'
                      : 'text-faint'}"
                  >
                    {gone ? t('turn.changed.deleted') : folderOf(file)}
                  </span>
                  {#if !gone && (file.added || file.removed)}
                    <span class="shrink-0 text-label whitespace-nowrap tabular-nums">
                      {#if file.added}<span class="text-ok">+{file.added}</span>{/if}
                      {#if file.removed}<span class="text-error">−{file.removed}</span>{/if}
                    </span>
                  {/if}
                </span>
              </Menu.Item>
            {/each}
          </Menu.Content>
        </Menu.Root>
      {/if}
    </span>
  {/if}
</div>
