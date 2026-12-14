<script lang="ts">
  // What a page asks, one question at a time, the oldest first: a
  // feature of the computer, the page's own dialog, a download. It stands between the bar and the page,
  // never over it. Nothing answers by itself: Esc and Enter outside its buttons do nothing, and a "yes"
  // counts once the strip was on screen for 500 ms and is a single click of the user's (the strip's
  // gate). The page's words (its message, a file's name) are quoted apart from Monolith's.
  import { untrack } from 'svelte';
  import { sizeText, type Prompt } from '$lib/browser/model';
  import type { Answer, SiteFeature } from '$lib/browser/port';
  import { Button, Input, QuestionStrip } from '@monolith/design-system';
  import type { IconComponent } from '@monolith/design-system';
  import {
    ArrowDownToLine,
    CircleQuestionMark,
    Clipboard,
    MapPin,
    Mic,
    Shield,
    Video,
  } from '@monolith/design-system/icons';
  import { Gate, type UserEvent } from '@monolith/design-system/gate';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';

  let { prompt }: { prompt: Prompt } = $props();
  const t = i18n.t;

  let ask = $derived(prompt.ask);
  let remember = $state(false);
  let reply = $state(untrack(() => (prompt.ask.kind === 'dialog' ? prompt.ask.defaultText : '')));
  /**
   * The gate of Enter in a prompt's field, which follows the question, apart from the strip's
   * buttons: it settles as the strip's own does, the strip being one question.
   */
  const typed = new Gate(500);
  $effect(() => {
    typed.show();
    return () => typed.hide();
  });

  const FEATURE: Readonly<Record<SiteFeature, { icon: IconComponent; text: MessageKey }>> = {
    camera: { icon: Video, text: 'browser.ask.camera' },
    microphone: { icon: Mic, text: 'browser.ask.microphone' },
    location: { icon: MapPin, text: 'browser.ask.location' },
    clipboardRead: { icon: Clipboard, text: 'browser.ask.clipboardRead' },
  };

  /** The site as the strip names it: its host with the port. */
  function hostOf(origin: string): string {
    try {
      return new URL(origin).host;
    } catch {
      return origin;
    }
  }

  function send(answer: Answer): void {
    void browser.answer(prompt, answer);
  }

  /** A "no" counts at once. */
  function no(): void {
    send(remember && ask.kind === 'feature' ? { kind: 'remember', allow: false } : { kind: 'refuse' });
  }

  /** A "yes" only when the user meant it for the strip as it is. */
  function yes(gate: Gate, event: UserEvent, text: string | null = null): void {
    if (!gate.takes(event)) return;
    send(remember && ask.kind === 'feature' ? { kind: 'remember', allow: true } : { kind: 'accept', text });
  }
</script>

{#if ask.kind === 'feature'}
  {@const feature = FEATURE[ask.feature]}
  <QuestionStrip
    icon={feature.icon}
    tone="attention"
    bind:remember
    data-browser-prompt="feature"
    data-measure="browser-strip"
  >
    <span><span class="font-semibold">{hostOf(ask.origin)}</span> {t(feature.text)}</span>
    {#snippet actions(gate)}
      <Button size="strip" onclick={no} data-answer="refuse">{t('browser.ask.block')}</Button>
      <Button
        size="strip"
        variant="primary"
        disabled={!gate.armed}
        onclick={(e) => yes(gate, e)}
        data-answer="accept"
      >
        {t('browser.ask.allow')}
      </Button>
    {/snippet}
  </QuestionStrip>
{:else if ask.kind === 'dialog'}
  {@const dialog = ask}
  <QuestionStrip icon={CircleQuestionMark} data-browser-prompt={dialog.dialog} data-measure="browser-strip">
    {#if dialog.dialog === 'beforeUnload'}
      <span>{t('browser.dialog.leave')}</span>
    {:else}
      {#snippet words()}
        <span class="text-muted">
          {dialog.host ? t('browser.dialog.says', { host: dialog.host }) : t('browser.dialog.fileSays')}
        </span>
        <span class="max-h-ask min-w-0 overflow-y-auto whitespace-pre-wrap select-text" data-page-words>
          {dialog.message}
        </span>
      {/snippet}
      {#if dialog.dialog === 'prompt'}
        <!-- The answer's field follows the question it answers, not the buttons at the strip's end,
             in the middle of its line; it wraps under the question where the strip is narrow. -->
        <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1.5">
          {@render words()}
          <Input
            bind:value={reply}
            size="sm"
            class="max-w-field min-w-field-sm flex-1"
            aria-label={t('browser.dialog.input')}
            onkeydown={(e) => {
              if (e.key === 'Enter') yes(typed, e, reply);
            }}
            data-browser-reply
          />
        </span>
      {:else}
        {@render words()}
      {/if}
    {/if}
    {#snippet actions(gate)}
      {#if dialog.dialog === 'beforeUnload'}
        <Button size="strip" onclick={no} data-answer="refuse">{t('browser.dialog.stay')}</Button>
        <Button
          size="strip"
          variant="primary"
          disabled={!gate.armed}
          onclick={(e) => yes(gate, e)}
          data-answer="accept"
        >
          {t('browser.dialog.leaveYes')}
        </Button>
      {:else}
        <Button
          size="strip"
          variant="ghost"
          onclick={() => send({ kind: 'refuseAll' })}
          data-answer="refuseAll"
        >
          {t('browser.dialog.mute')}
        </Button>
        {#if dialog.dialog !== 'alert'}
          <Button size="strip" onclick={no} data-answer="refuse">{t('browser.dialog.cancel')}</Button>
        {/if}
        <Button
          size="strip"
          variant="primary"
          disabled={!gate.armed}
          onclick={(e) => yes(gate, e, dialog.dialog === 'prompt' ? reply : null)}
          data-answer="accept"
        >
          {t('browser.dialog.ok')}
        </Button>
      {/if}
    {/snippet}
  </QuestionStrip>
{:else}
  {@const download = ask}
  <QuestionStrip
    icon={download.runs ? Shield : ArrowDownToLine}
    tone={download.runs ? 'attention' : 'fg'}
    data-browser-prompt="download"
    data-measure="browser-strip"
  >
    <span>
      <span class="font-semibold select-text" data-page-words>{download.fileName}</span>
      {#if download.host}
        <span class="text-muted">
          {download.size === null
            ? t('browser.download.from', { host: download.host })
            : t('browser.download.sizeFrom', { size: sizeText(download.size), host: download.host })}
        </span>
      {:else if download.size !== null}
        <span class="text-muted">{sizeText(download.size)}</span>
      {/if}
    </span>
    {#if download.runs}<span class="text-attention" data-download-runs>
        {t('browser.download.runs')}
      </span>{/if}
    {#snippet actions(gate)}
      {#if download.runs}
        <Button
          size="strip"
          variant="ghost"
          disabled={!gate.armed}
          onclick={(e) => yes(gate, e)}
          data-answer="accept"
        >
          {t('browser.download.saveAnyway')}
        </Button>
        <Button size="strip" onclick={no} data-answer="refuse">{t('browser.download.cancel')}</Button>
      {:else}
        <Button size="strip" variant="ghost" onclick={no} data-answer="refuse">
          {t('browser.download.cancel')}
        </Button>
        <Button
          size="strip"
          variant="primary"
          disabled={!gate.armed}
          onclick={(e) => yes(gate, e)}
          data-answer="accept"
        >
          {t('browser.download.save')}
        </Button>
      {/if}
    {/snippet}
  </QuestionStrip>
{/if}
