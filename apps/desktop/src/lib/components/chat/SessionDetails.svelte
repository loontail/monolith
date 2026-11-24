<script lang="ts">
  // What the Session popover shows (ux-audit quick win 11), from data the UI already keeps:
  // the model, mode and effort as the chips show them, this chat's own account (C5: never
  // another one), the folder, the MCP servers with the status the CLI's init reported, the
  // tool count and the warnings of this run. W3-02a extends it with the loaded extensions
  // (ExtensionsSummary), an Extensions view while the popover is open (D1: `mcp_status` on
  // open and while a server is pending); nothing else here reaches the CLI.
  import { EFFORT_LABEL, modeName } from '$lib/chat/composer';
  import { modelLabel, reportedLabel } from '$lib/chat/models';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { sessions } from '$lib/stores';
  import { chipView } from '$lib/stores/options.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import ExtensionsSummary from '../extensions/ExtensionsSummary.svelte';

  let {
    chat,
    session,
    open = false,
  }: { chat: SessionListItem; session: LiveSession | undefined; open?: boolean } = $props();
  const t = i18n.t;

  let catalog = $derived(sessions.catalog(session, chat.session.profileId));
  let view = $derived(session ? chipView(session) : null);
  let init = $derived(session?.init ?? null);
  let model = $derived(
    view?.runningModel
      ? reportedLabel(catalog, view.runningModel)
      : (modelLabel(catalog, view?.model ?? null, init?.model ?? null) ?? t('model.default')),
  );
  let effort = $derived.by(() => {
    const level = view?.effort ?? session?.effective?.effort ?? null;
    const text = level ? t(EFFORT_LABEL[level === 'ultracode' ? 'xhigh' : level]) : t('effort.default');
    if (!view?.ultracode) return text;
    return `${text} · ${t(view.ultracodeOff ? 'effort.ultracode.off' : 'effort.ultracode')}`;
  });
  let tools = $derived(init?.tools.length ?? 0);
  let warnings = $derived(session?.warnings ?? []);
</script>

<div class="flex flex-col gap-3 p-3.5" data-session-details>
  <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12.5px] leading-5">
    <dt class="text-muted-foreground">{t('chat.session.model')}</dt>
    <dd class="min-w-0 truncate text-foreground" title={init?.model ?? undefined}>{model}</dd>
    <dt class="text-muted-foreground">{t('chat.session.mode')}</dt>
    <dd class="text-foreground">{modeName(view?.mode ?? 'default', t)}</dd>
    <dt class="text-muted-foreground">{t('chat.session.effort')}</dt>
    <dd class="text-foreground">{effort}</dd>
    <dt class="text-muted-foreground">{t('chat.session.account')}</dt>
    <dd class="min-w-0 truncate text-foreground">{chat.profileLabel}</dd>
    <dt class="text-muted-foreground">{t('chat.session.folder')}</dt>
    <dd class="min-w-0 truncate font-mono text-[11.5px] text-body" title={init?.cwd ?? chat.projectPath}>
      {init?.cwd ?? chat.projectPath}
    </dd>
    <dt class="text-muted-foreground">{t('chat.session.tools')}</dt>
    <dd class="text-foreground">
      {#if init}
        {tools === 1 ? t('chat.session.toolCount.one') : t('chat.session.toolCount', { count: tools })}
      {:else}
        –
      {/if}
    </dd>
  </dl>

  <ExtensionsSummary {session} {open} />

  {#if warnings.length > 0}
    <section aria-labelledby="session-warnings">
      <h3 id="session-warnings" class="eyebrow mb-1 text-faint">{t('chat.session.warnings')}</h3>
      <ul class="flex flex-wrap gap-1.5">
        {#each warnings as code (code)}
          <li class="rounded-md border border-border px-1.5 font-mono text-[11px] text-body">{code}</li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if !init || !session?.running}
    <p class="text-[11.5px] leading-4 text-faint">
      {init ? t('chat.session.reported') : t('chat.session.notYet')}
    </p>
  {/if}
</div>
