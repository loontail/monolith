<script lang="ts">
  // What happened between messages, in one line: a turn that failed, with at most one thing to do; a
  // turn that was stopped; a refusal; that the approvals given in the chat are asked again (the runtime
  // closed its process; the Context Log says why). Never another account.
  import { Button, Notice, Pressable, Tip } from '$lib/components/ui';
  import {
    ChevronDown,
    ChevronRight,
    CircleAlert,
    Clock,
    Info,
    Shield,
    Stop,
  } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { lineOf, type LineAction } from '$lib/chat/failure';
  import type { LineData } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';
  import { staysInLog } from '../focus';

  interface Props {
    line: LineData;
    /** The chat's own account, the model it asked for, and where it was continued last. */
    account: string;
    model: string;
    movedTo: string | null;
    /** The things to do, where the line is the conversation's last and nothing runs. */
    act?: ((action: LineAction) => void) | undefined;
    /** A message of the user's began the turn: Try again sends it. A turn the CLI began has none. */
    asked?: boolean;
    busy?: boolean;
  }

  let { line, account, model, movedTo, act, asked = false, busy = false }: Props = $props();
  const t = i18n.t;

  let failed = $derived(
    line.kind === 'failed'
      ? lineOf(line.item.failure, { t, now: line.item.ts, account, model, movedTo })
      : null,
  );
  let action = $derived.by(() => {
    const todo = act ? (failed?.action ?? null) : null;
    return todo === 'retry' && !asked ? null : todo;
  });

  let open = $state(false);
  let says = $state<HTMLElement | null>(null);
  let cut = $state(false);
  $effect(() => {
    const el = says;
    if (!el || typeof ResizeObserver !== 'function') return;
    const look = () => {
      if (!open) cut = el.scrollHeight > el.clientHeight + 1;
    };
    const observer = new ResizeObserver(look);
    observer.observe(el);
    return () => observer.disconnect();
  });
</script>

{#snippet button()}
  {#if action}
    {@const todo = action}
    <Button
      variant="ghost"
      size="sm"
      {busy}
      onclick={(e: MouseEvent) => {
        // The line's action mostly goes with what it does.
        staysInLog(e);
        act?.(todo);
      }}
      data-line-action={todo}
    >
      {t(`line.action.${todo}`)}
    </Button>
  {/if}
{/snippet}

<div data-turn-line={line.kind === 'failed' ? line.item.failure.cause : line.kind}>
  {#if failed}
    <Notice
      icon={failed.icon === 'clock' ? Clock : CircleAlert}
      tone={failed.icon === 'clock' ? 'fg' : 'error'}
      actions={button}
      data-measure="turn-notice"
    >
      <span class="block">{failed.text}</span>
      {#if failed.says}
        <span
          bind:this={says}
          class={[
            'block text-label wrap-anywhere whitespace-pre-wrap text-muted select-text',
            !open && 'line-clamp-3',
          ]}
        >
          <VisibleText text={failed.says} />
        </span>
      {/if}
      {#if failed.details || cut || open}
        {#if open && failed.details}
          <span
            class="mono mt-1 block max-h-60 overflow-y-auto text-label wrap-anywhere whitespace-pre-wrap text-muted select-text"
          >
            <VisibleText text={failed.details} />
          </span>
        {/if}
        <Pressable
          class="mt-1 inline-flex h-[26px] items-center gap-1.5 rounded-sm text-label text-muted over:text-fg"
          aria-expanded={open}
          onclick={() => (open = !open)}
        >
          {#if open}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
          {t('ui.details')}
        </Pressable>
      {/if}
    </Notice>
  {:else if line.kind === 'refusal'}
    <Notice icon={Shield}>
      <span class="select-text"><VisibleText text={line.item.text || t('line.refusal')} /></span>
    </Notice>
  {:else if line.kind === 'error'}
    <Notice icon={CircleAlert} tone="error">
      <span class="select-text"><VisibleText text={line.item.text} /></span>
    </Notice>
  {:else if line.kind !== 'failed'}
    {@const Icon = line.kind === 'stopped' ? Stop : line.kind === 'restart' ? Info : Shield}
    <Tip text={line.kind === 'answeredBy' ? visibleText(line.item.text) : ''} lines>
      {#snippet children({ props })}
        <p {...props} class="flex min-h-[26px] items-center gap-[9px] text-muted">
          <Icon size={line.kind === 'stopped' ? 14 : 16} class="shrink-0" />
          <span class="min-w-0 wrap-anywhere">
            {#if line.kind === 'stopped'}
              {t('line.stopped')}
            {:else if line.kind === 'answeredBy'}
              {t('line.answeredBy', { model: line.item.model ?? '' })}
            {:else if line.kind === 'restart'}
              {t('line.approvalsAgain')}
            {:else}
              <VisibleText text={line.item.text} />
            {/if}
          </span>
        </p>
      {/snippet}
    </Tip>
  {/if}
</div>
