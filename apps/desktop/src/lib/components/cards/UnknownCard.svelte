<script lang="ts">
  // A request this build cannot show as a card of its kind (docs/design/redesign/chat.md 2.18): what it
  // holds, in full, and Deny. Nothing approves it.
  import { Button, CodeBlock, DecisionFrame } from '$lib/components/ui';
  import { prettyJson } from '$lib/cards/model';
  import { visibleRuns, visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { CardProps } from './frame';

  let { entry, gate, context, before, after }: CardProps = $props();
  const t = i18n.t;

  let request = $derived(entry.request);
  let json = $derived(prettyJson(request.payload));
  let sending = $derived(entry.status === 'sending');

  /** A refusal of any request: no option denies it (an MCP server's is cancelled). */
  async function deny(): Promise<void> {
    if (entry.status !== 'open') return;
    await sessions.answer(request.id, {
      optionId: null,
      formValues: null,
      message: null,
      destination: null,
      interrupt: false,
    });
  }

  export function allow(): boolean {
    return false;
  }

  export function refuse(): boolean {
    if (sending) return false;
    void deny();
    return true;
  }

  const id = $props.id();
</script>

<DecisionFrame
  title={t('card.title.unknown', { agent: t('line.agent') })}
  {context}
  {before}
  {after}
  role="group"
  tabindex={-1}
  class="min-h-0"
  aria-describedby={id}
  data-decision="unknown"
  data-measure="decision"
>
  <div {id}>
    <CodeBlock code={visibleText(json)} runs={visibleRuns(json)} language="json" data-card-json />
  </div>
  {#snippet actions()}
    <span class="flex-1"></span>
    <Button
      variant="danger"
      disabled={!gate.armed}
      busy={sending}
      onclick={(e: MouseEvent) => {
        if (gate.takes(e)) refuse();
      }}
      data-card-deny
      data-card-focus
    >
      {t('card.button.deny')}
    </Button>
    {#if entry.error}
      <p class="basis-full text-label text-error select-text" role="alert" data-card-error>
        {t('card.error', { message: entry.error.message })}
      </p>
    {/if}
  {/snippet}
</DecisionFrame>
