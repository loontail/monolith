<script lang="ts">
  // The Agents panel's list (docs/design/redesign/agents-inbox.md 2.1): Working as a tree by parent
  // on one unbroken line, Background (commands, watchers, then schedules), Finished (the last 50,
  // then "Show all"). A group without rows is not shown. Tokens only, under one column head. Rows
  // are buttons: Up and Down move between them, Enter opens one. A row that stops says so where its
  // number stands, so it keeps its height.
  import {
    FINISHED_MAX,
    firstLine,
    nowLine,
    treeRows,
    type AgentNode,
    type AgentsView,
    type CommandNode,
  } from '$lib/agents/model';
  import { agentTitle, nowText, scheduleTitle } from '$lib/agents/words';
  import { formatMoment } from '$lib/chat/format';
  import {
    CardList,
    ItemRow,
    KidList,
    KidRow,
    PanelBody,
    Pressable,
    type MarkState,
  } from '$lib/components/ui';
  import { Clock } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { kTokens } from '$lib/usage/tokens';
  import { focusShown } from './focus.svelte';

  interface Props {
    view: AgentsView;
    /** Rows "Started agents" points out. */
    marked: ReadonlySet<string>;
    onopen: (key: string) => void;
  }

  let { view, marked, onopen }: Props = $props();
  const t = i18n.t;

  let all = $state(false);
  let finished = $derived(all ? view.finished : view.finished.slice(0, FINISHED_MAX));
  let empty = $derived(view.working.length + view.background.length + view.finished.length === 0);

  /** The column head stands over the first group with numbers. */
  let head = $derived.by(() => {
    const counted = (rows: readonly (AgentNode | CommandNode)[]) =>
      rows.some((n) => n.type === 'agent' && kTokens(n.tokens) !== '');
    if (counted(view.working.flatMap((r) => treeRows([r]).map((row) => row.node)))) return 'working';
    return counted(view.finished) ? 'finished' : null;
  });

  const MARK: Readonly<Record<AgentNode['state'], MarkState>> = {
    working: 'working',
    needsYou: 'needsYou',
    done: 'done',
    failed: 'failed',
    stopped: 'stopped',
  };
  /** Deeper than three, an agent keeps the third indent. */
  const DEEPEST = 3;

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-agent-row]')];
    const at = rows.findIndex((r) => r === document.activeElement);
    if (at < 0) return;
    const next = rows[event.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1) : Math.max(0, at - 1)];
    event.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  }
</script>

{#if empty}
  <div class="p-2" data-agents-state="empty">
    <p class="px-2.5 py-2 text-muted">{t('agents.empty')}</p>
  </div>
{:else}
  <PanelBody {onkeydown} data-agents-list>
    {#if view.working.length > 0}
      <CardList
        label={t('agents.working')}
        hint={head === 'working' ? t('agents.tokens') : undefined}
        data-agents-group="working"
      >
        {#each view.working as root (root.key)}
          {@const rows = treeRows([root]).slice(1)}
          <ItemRow
            mark={MARK[root.state]}
            title={agentTitle(root, t)}
            detail={nowText(nowLine(root, view), t)}
            value={kTokens(root.tokens)}
            hasKids={rows.length > 0}
            selected={marked.has(root.key)}
            onclick={() => onopen(root.key)}
            data-agent-row={root.key}
          />
          {#if rows.length > 0}
            <KidList>
              {#each rows as row (row.node.key)}
                <KidRow
                  mark={MARK[row.node.state]}
                  title={agentTitle(row.node, t)}
                  value={row.node.stopping ? t('agents.now.stopping') : kTokens(row.node.tokens)}
                  level={Math.min(row.level, DEEPEST)}
                  bars={row.bars.slice(0, DEEPEST - 1)}
                  last={row.last}
                  hasKids={row.node.children.length > 0 && row.level < DEEPEST}
                  selected={marked.has(row.node.key)}
                  onclick={() => onopen(row.node.key)}
                  data-agent-row={row.node.key}
                />
              {/each}
            </KidList>
          {/if}
        {/each}
      </CardList>
    {/if}

    {#if view.background.length > 0}
      <CardList label={t('agents.background')} data-agents-group="background">
        {#each view.background as node (node.key)}
          {#if node.type === 'command'}
            <ItemRow
              mark="working"
              title={firstLine(node.command)}
              value={node.stopping ? t('agents.now.stopping') : undefined}
              selected={marked.has(node.key)}
              onclick={() => onopen(node.key)}
              data-agent-row={node.key}
            />
          {:else}
            <ItemRow
              icon={Clock}
              title={scheduleTitle(node, t)}
              value={node.job.nextFireAt === null ? undefined : formatMoment(node.job.nextFireAt)}
              onclick={() => onopen(node.key)}
              data-agent-row={node.key}
            />
          {/if}
        {/each}
      </CardList>
    {/if}

    {#if view.finished.length > 0}
      <CardList
        label={t('agents.finished')}
        hint={head === 'finished' ? t('agents.tokens') : undefined}
        data-agents-group="finished"
      >
        {#each finished as node (node.key)}
          {#if node.type === 'agent'}
            <ItemRow
              mark={MARK[node.state]}
              title={agentTitle(node, t)}
              detail={node.state === 'failed' && node.error ? firstLine(node.error) : undefined}
              detailTone="error"
              value={kTokens(node.tokens)}
              selected={marked.has(node.key)}
              onclick={() => onopen(node.key)}
              data-agent-row={node.key}
            />
          {:else}
            <ItemRow
              mark={MARK[node.state]}
              title={firstLine(node.command)}
              onclick={() => onopen(node.key)}
              data-agent-row={node.key}
            />
          {/if}
        {/each}
        {#if !all && view.finished.length > FINISHED_MAX}
          <Pressable
            inset
            class="flex min-h-[38px] w-full items-center px-[13px] text-left text-muted over:bg-hover over:text-fg"
            onclick={(event) => {
              const group = event.currentTarget.closest('[data-agents-group]');
              all = true;
              void focusShown(group, '[data-agent-row]', FINISHED_MAX);
            }}
            data-agents-all
          >
            {t('ui.showAll')}
          </Pressable>
        {/if}
      </CardList>
    {/if}
  </PanelBody>
{/if}
