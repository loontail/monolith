<script lang="ts">
  // A plugin's detail (context-tools.md 2.1, Plugins): its state, why it failed, its version and
  // where it comes from; Reload for a failed one, and the chat's own "Turn off here".
  import { Button } from '$lib/components/ui';
  import { pluginDetail, type PluginItem } from '$lib/context/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import KeyValues from './KeyValues.svelte';

  let { session, item, running }: { session: LiveSession; item: PluginItem; running: boolean } = $props();
  const t = i18n.t;

  let part = $derived(session.parts.extensions);
  let busy = $derived(part.busy.has(item.key));
  let error = $derived(part.errors.get(item.key) ?? null);
  let off = $derived(item.state === 'offHere' || item.state === 'offNext');

  function choose(next: boolean): void {
    void sessions.extensions.choose(session, item.key, { kind: 'plugin', id: item.plugin, off: next });
  }
</script>

<KeyValues rows={pluginDetail(item, t)} />
<div class="flex items-center gap-2">
  {#if item.state === 'failed'}
    <Button
      variant="quiet"
      size="sm"
      {busy}
      disabled={busy}
      why={running ? undefined : t('ctx.notRunning', { program: t('ctx.program') })}
      onclick={() => void sessions.extensions.reload(session, item.key)}
    >
      {t('ctx.reload')}
    </Button>
  {/if}
  <span class="flex-1"></span>
  {#if off}
    <Button variant="quiet" size="sm" disabled={busy} onclick={() => choose(false)}>
      {t('ctx.turnOnHere')}
    </Button>
  {:else}
    <Button variant="ghost" size="sm" disabled={busy} onclick={() => choose(true)}>
      {t('ctx.turnOffHere')}
    </Button>
  {/if}
</div>
{#if error}<p class="text-error wrap-anywhere" role="alert">{error.message || error.code}</p>{/if}
