<script lang="ts">
  // A plugin's detail (context-tools.md 2.1, Plugins): its state, why it failed, its version and
  // where it comes from; Reload for a failed one, and the chat's own "Turn off here" where a choice
  // can name it (`name@marketplace`; a plugin that only failed may be known by its name alone).
  import { Button } from '$lib/components/ui';
  import { pluginDetail, type PluginItem } from '$lib/context/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import KeyValues from './KeyValues.svelte';
  import { refocus } from './refocus';

  let { session, item, running }: { session: LiveSession; item: PluginItem; running: boolean } = $props();
  const t = i18n.t;

  let part = $derived(session.parts.extensions);
  let busy = $derived(part.busy.has(item.key));
  let error = $derived(part.errors.get(item.key) ?? null);
  let off = $derived(item.state === 'offHere' || item.state === 'offNext');

  /** The button whose click runs: it is busy (and keeps the focus), the other one disabled. */
  let pressed = $state<'reload' | 'choice' | null>(null);

  async function choose(id: string, next: boolean): Promise<void> {
    pressed = 'choice';
    await sessions.extensions.choose(session, item.key, { kind: 'plugin', id, off: next });
    pressed = null;
    void refocus(item.key, [`[data-plugin-action="${next ? 'on' : 'off'}"]`, '[data-plugin-action]']);
  }

  async function reload(): Promise<void> {
    pressed = 'reload';
    await sessions.extensions.reload(session, item.key);
    pressed = null;
    void refocus(item.key, ['[data-plugin-action]']);
  }
</script>

<KeyValues rows={pluginDetail(item, t)} />
<div class="flex items-center gap-2">
  {#if item.state === 'failed'}
    <Button
      variant="quiet"
      size="sm"
      busy={busy && pressed !== 'choice'}
      disabled={busy && pressed === 'choice'}
      why={running ? undefined : t('ctx.notRunning', { program: t('ctx.program') })}
      onclick={() => void reload()}
      data-plugin-action="reload"
    >
      {t('ctx.reload')}
    </Button>
  {/if}
  <span class="flex-1"></span>
  {#if item.plugin === null}
    <!-- No id: no choice can name it. -->
  {:else if off}
    {@const id = item.plugin}
    <Button
      variant="quiet"
      size="sm"
      busy={busy && pressed === 'choice'}
      disabled={busy && pressed !== 'choice'}
      onclick={() => void choose(id, false)}
      data-plugin-action="on"
    >
      {t('ctx.turnOnHere')}
    </Button>
  {:else}
    {@const id = item.plugin}
    <Button
      variant="ghost"
      size="sm"
      busy={busy && pressed === 'choice'}
      disabled={busy && pressed !== 'choice'}
      onclick={() => void choose(id, true)}
      data-plugin-action="off"
    >
      {t('ctx.turnOffHere')}
    </Button>
  {/if}
</div>
{#if error}<p class="text-error wrap-anywhere" role="alert">{error.message || error.code}</p>{/if}
