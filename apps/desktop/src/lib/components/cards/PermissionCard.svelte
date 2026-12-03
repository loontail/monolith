<script lang="ts">
  // A permission card: what the agent wants to do, in full, and one
  // row of buttons: Allow once (its keys in its tooltip), "Always allow…" with the scopes the request
  // offered, a reason to send with Deny, and Deny. A card the user must answer himself, one with
  // hidden characters or one the CLI suggests denying opens on Deny, and no key approves it. Every
  // answer is the click's or the key's of the user, after the gate; nothing here answers on its own.
  import { untrack } from 'svelte';
  import { Button, CodeBlock, DecisionBox, DecisionFrame, MonoText } from '$lib/components/ui';
  import { workflowPlan } from '$lib/activity/workflow';
  import { editDiffs } from '$lib/cards/diff';
  import {
    alwaysGroups,
    askKind,
    askTitle,
    cardLines,
    guardText,
    type AlwaysRow,
    type CardLine,
  } from '$lib/cards/decision';
  import {
    answerFor,
    cardGuard,
    commandText,
    optionGroups,
    permissionPayload,
    prettyJson,
    type OptionView,
  } from '$lib/cards/model';
  import { visibleRuns, visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Value } from '$lib/ipc/client';
  import { app, keymap, policy, sessions } from '$lib/stores';
  import DiffBlock from '../chat/DiffBlock.svelte';
  import AlwaysMenu from './AlwaysMenu.svelte';
  import type { CardProps } from './frame';
  import KeyedButton from './KeyedButton.svelte';
  import ReasonInput from './ReasonInput.svelte';
  import VisibleText from './VisibleText.svelte';
  import WorkflowBody from './WorkflowBody.svelte';

  let { entry, gate, context, before, after }: CardProps = $props();
  const t = i18n.t;

  let request = $derived(entry.request);
  let p = $derived(permissionPayload(request));
  let kind = $derived(askKind(request));
  let guard = $derived(cardGuard(request));
  let chat = $derived(app.chat(request.sessionId)?.session);
  let live = $derived(sessions.get(request.sessionId));
  $effect(() => {
    void policy.ensure(chat?.profileId ?? null, chat?.projectId ?? null);
  });
  let rulesOff = $derived(policy.rulesOff(chat?.profileId ?? null, chat?.projectId ?? null));
  let views = $derived(optionGroups(request, { rulesOff, onlyOnce: p.requiresUserInteraction }));
  let once = $derived(views.main.find((v) => v.option.kind === 'allowOnce') ?? null);
  let deny = $derived(views.main.find((v) => v.option.kind === 'deny') ?? null);
  let groups = $derived(alwaysGroups(request, { rulesOff }));

  // What was typed stays with the card (a chat switch, another card in its place).
  const draft = untrack(() => sessions.cards.draft(entry.request, () => ({})));

  /** The button that was pressed, while its answer is on its way. */
  let pressed = $state<'allow' | 'always' | 'deny' | null>(null);
  let sending = $derived(entry.status === 'sending');
  $effect(() => {
    if (!sending) pressed = null;
  });

  let title = $derived.by(() => {
    const words = askTitle(request);
    return visibleText(t(words.key, words.values ?? {}));
  });

  // Who asks: a subagent of this chat, by its title (one this view does not know: "an agent").
  let asker = $derived.by(() => {
    const sub = live?.timeline.subagentOf(p.toolUseId, p.parentToolUseId, p.agentId) ?? null;
    const name = sub?.description || sub?.agentType || p.agentType;
    if (name) return visibleText(name);
    return p.agentId ? t('card.line.someAgent') : null;
  });
  let cwd = $derived(live?.init?.cwd ?? app.project(chat?.projectId ?? '')?.path ?? null);
  let lines = $derived(cardLines(request, { cwd, agent: asker }));
  /** A reason typed to go with Deny: no key allows the card past it. */
  let objecting = $derived(draft.reason.trim() !== '');
  let caps = $derived(keymap.caps('card.allow'));

  async function answer(view: OptionView, how: 'allow' | 'always' | 'deny', scope: string | null = null) {
    if (entry.status !== 'open') return;
    pressed = how;
    const ok = await sessions.answer(request.id, answerFor(view, null, draft.reason, scope));
    if (!ok) pressed = null;
  }

  function always(row: AlwaysRow): void {
    const view = views.always.find((v) => v.option.id === row.optionId);
    if (view && gate.armed && !sending) void answer(view, 'always', row.scope);
  }

  export function allow(): boolean {
    if (!once || !guard.keyApprove || objecting || sending) return false;
    void answer(once, 'allow');
    return true;
  }

  export function refuse(): boolean {
    if (!deny || sending) return false;
    void answer(deny, 'deny');
    return true;
  }

  function lineText(line: CardLine): string {
    switch (line.kind) {
      case 'agent':
        return t('card.line.agent', { agent: line.agent });
      case 'cwd':
        return t('card.line.cwd', { folder: line.folder });
      case 'outside':
        return t('card.line.outside', { path: line.path });
      case 'server':
        return line.source
          ? t('card.line.server', { name: line.name, source: line.source })
          : t('card.line.serverOnly', { name: line.name });
      case 'rule':
        return t('card.line.rule', {
          where: line.sourceKey ? t(line.sourceKey) : t('card.ruleSource.other', { source: line.source }),
          rule: line.rule,
        });
      case 'reason':
        return line.reason;
      case 'guard':
        return guardText(line.why, t);
    }
  }

  const field = (v: Value | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null);
  let input = $derived(
    p.input !== null && typeof p.input === 'object' && !Array.isArray(p.input) ? p.input : {},
  );
  let diffs = $derived(kind === 'edit' || kind === 'write' ? editDiffs(p.tool, p.input) : null);
  let url = $derived(kind === 'web' ? field(input.url) : null);
  let host = $derived.by(() => {
    if (!url) return null;
    try {
      const h = new URL(url).host;
      const at = url.indexOf(h);
      return at < 0 ? null : { before: url.slice(0, at), host: h, after: url.slice(at + h.length) };
    } catch {
      return null;
    }
  });
  let json = $derived(prettyJson(p.input));
  const id = $props.id();
</script>

{#snippet lineRows()}
  {#each lines as line, i (i)}
    <p
      class={line.kind === 'outside' || line.kind === 'guard' ? 'text-attention' : 'text-muted'}
      data-card-line={line.kind}
    >
      <VisibleText text={lineText(line)} />
    </p>
  {/each}
{/snippet}

{#snippet box(text: string, max = 240)}
  <DecisionBox {max} data-card-box><VisibleText {text} /></DecisionBox>
{/snippet}

<DecisionFrame
  {title}
  {context}
  {before}
  {after}
  sub={lines.length > 0 ? lineRows : undefined}
  role="group"
  tabindex={-1}
  class="min-h-0"
  aria-describedby={id}
  data-decision="permission"
  data-measure="decision"
  data-ask={kind}
>
  <div {id} class="grid gap-3">
    {#if kind === 'bash'}
      {@render box(commandText(p.tool, p.input))}
    {:else if diffs && diffs.length > 0}
      {#each diffs as diff, i (i)}
        <DiffBlock path={diff.file} {diff} {cwd} max={360} />
      {/each}
    {:else if kind === 'read' || kind === 'edit' || kind === 'write'}
      {@render box(field(input.file_path) ?? field(input.notebook_path) ?? field(input.path) ?? json)}
    {:else if kind === 'search'}
      {@render box(
        [field(input.pattern), field(input.path) ?? field(input.glob)].filter((s) => s !== null).join('\n') ||
          json,
      )}
    {:else if kind === 'web'}
      {#if host}
        <DecisionBox data-card-box>
          <VisibleText text={host.before} /><span class="font-semibold">
            <VisibleText text={host.host} />
          </span><VisibleText text={host.after} />
        </DecisionBox>
      {:else}
        {@render box(url ?? field(input.query) ?? json)}
      {/if}
    {:else if kind === 'task'}
      <div class="grid gap-0.5 wrap-anywhere select-text">
        {#if field(input.description)}<p class="font-semibold">
            <VisibleText text={field(input.description) ?? ''} />
          </p>{/if}
        {#if field(input.subagent_type)}<p class="text-label text-muted">
            {t('card.task.type', { type: visibleText(field(input.subagent_type) ?? '') })}
          </p>{/if}
      </div>
      {#if field(input.prompt)}{@render box(field(input.prompt) ?? '')}{/if}
    {:else if kind === 'skill'}
      <MonoText text={visibleText(field(input.skill) ?? field(input.command) ?? p.tool)} />
      {#if field(input.args)}{@render box(field(input.args) ?? '', 160)}{/if}
    {:else if kind === 'workflow'}
      <WorkflowBody plan={workflowPlan(p.input)} input={p.input} />
    {:else}
      <CodeBlock code={visibleText(json)} runs={visibleRuns(json)} language="json" data-card-json />
    {/if}
  </div>

  {#snippet actions()}
    {#if once}
      <KeyedButton
        label={t('card.button.allow')}
        variant={guard.denyFirst ? 'quiet' : 'primary'}
        keys={guard.denyFirst || objecting ? undefined : caps}
        disabled={!gate.armed || (sending && pressed !== 'allow')}
        busy={pressed === 'allow'}
        onclick={(e: MouseEvent) => {
          if (gate.takes(e) && once && !sending) void answer(once, 'allow');
        }}
        data-card-allow
      />
    {/if}
    {#if groups.length > 0}
      <AlwaysMenu
        {groups}
        disabled={!gate.armed || (sending && pressed !== 'always')}
        busy={pressed === 'always'}
        onpick={always}
      />
    {/if}
    {#if deny}
      <ReasonInput
        bind:value={draft.reason}
        placeholder={t('card.reason')}
        disabled={sending}
        onenter={() => {
          if (gate.armed) refuse();
        }}
      />
      <!-- At the right, also where it wraps to a row of its own. -->
      <Button
        variant="danger"
        class="ml-auto"
        disabled={!gate.armed || (sending && pressed !== 'deny')}
        busy={pressed === 'deny'}
        onclick={(e: MouseEvent) => {
          if (gate.takes(e)) refuse();
        }}
        data-card-deny
        data-card-focus={guard.denyFirst ? '' : undefined}
      >
        {t('card.button.deny')}
      </Button>
    {/if}
    {#if entry.error}
      <p class="basis-full text-label text-error select-text" role="alert" data-card-error>
        {t('card.error', { message: entry.error.message })}
      </p>
    {/if}
  {/snippet}
</DecisionFrame>
