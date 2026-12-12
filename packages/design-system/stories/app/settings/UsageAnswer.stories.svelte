<script module lang="ts">
  // The answer to a typed `/context` or `/usage` in a chat (the app's UsageAnswer): tables from its
  // structured copy instead of the CLI's text. The reports are read from payloads as the dev mocks'
  // chat sends them (`usage-report`): a context breakdown, the session's cost with every kind of
  // limit, and a report that carries no limits.
  import { defineMeta } from '@storybook/svelte-vite';
  import { answerReportOf } from '$lib/chat/events/usage';
  import type { AnswerReport } from '$lib/chat/events';
  import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/UsageAnswer',
    component: UsageAnswer,
    parameters: { mocks: 'ref', start: false },
  });

  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const now = Date.now();
  const used: [string, string, number][] = [
    ['system_prompt', 'System prompt', 3_100],
    ['system_tools', 'System tools', 11_800],
    ['mcp_tools', 'MCP tools', 1_240],
    ['memory_files', 'Memory files', 2_310],
    ['skills', 'Skills', 860],
    ['custom_agents', 'Custom agents', 420],
    ['messages', 'Messages', 61_000],
  ];
  const total = used.reduce((n, [, , tokens]) => n + tokens, 0);

  const read = (payload: Parameters<typeof answerReportOf>[0]): AnswerReport => {
    const report = answerReportOf(payload);
    if (!report) throw new Error('the payload has no report');
    return report;
  };

  const context = read({
    contextReport: {
      model: 'claude-opus-5-5',
      totalTokens: total,
      maxTokens: 200_000,
      percentage: Math.round((total / 200_000) * 100),
      autoCompactThreshold: null,
      autoCompactEnabled: true,
      categories: [
        ...used.map(([id, name, tokens]) => ({ id, name, tokens, kind: 'used' })),
        { id: 'mcp_tools_deferred', name: 'MCP tools (deferred)', tokens: 2_900, kind: 'deferred' },
        { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: 33_000, kind: 'buffer' },
        { id: 'free_space', name: 'Free space', tokens: 200_000 - total - 33_000, kind: 'free' },
      ],
    },
  });

  const limit = (kind: string, group: string, percent: number, resetsAt: number | null, more = {}) => ({
    kind,
    group,
    percent,
    resetsAt,
    severity: percent >= 90 ? 'warning' : 'normal',
    active: kind === 'session',
    ...more,
  });
  const session = {
    costUsd: 1.42,
    durationMs: 1_840_000,
    apiDurationMs: 910_000,
    linesAdded: 214,
    linesRemoved: 61,
  };
  const usage = read({
    usageReport: {
      session,
      limits: [
        limit('session', 'session', 34, now + 2 * HOUR),
        limit('weekly_all', 'weekly', 91, now + 3 * DAY),
        limit('weekly_scoped', 'weekly', 12, null, { scope: 'Fable' }),
      ],
    },
  });
  const noLimits = read({ usageReport: { session } });
</script>

<Story name="/context" asChild><div class="max-w-doc"><UsageAnswer report={context} /></div></Story>
<Story name="/usage" asChild><div class="max-w-doc"><UsageAnswer report={usage} /></div></Story>
<Story name="/usage without limits" asChild>
  <div class="max-w-doc"><UsageAnswer report={noLimits} /></div>
</Story>
<Story name="Narrow" asChild>
  <div class="grid w-[320px] gap-4"><UsageAnswer report={context} /><UsageAnswer report={usage} /></div>
</Story>
