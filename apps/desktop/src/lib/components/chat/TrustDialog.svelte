<script lang="ts">
  // The trust gate (docs/design/redesign/chat.md 2.16; constraint 10): before the agent runs in a
  // folder for the first time, or after what the folder runs changed, the user sees what it will run
  // and decides. Only "Trust" records a trust, for exactly the fingerprint shown, after the dialog was
  // on screen for its settle time; Cancel starts nothing. It never opens by itself: a start, a send, a
  // retry, a branch or Settings opens it and goes on afterwards. Monolith never trusts for the user.
  // Opened from Settings on a trusted folder, it shows what runs there now and can Stop trusting.
  // "Trust" settles again whenever the list it applies to comes or changes while the dialog is open.
  import { untrack } from 'svelte';
  import {
    Button,
    CardList,
    Dialog,
    Divider,
    ErrorState,
    LoadingState,
    MonoText,
    Notice,
    Tag,
  } from '$lib/components/ui';
  import { CircleAlert, TriangleAlert } from '$lib/components/ui/icons';
  import { ATTENTION_CHIPS, trustChips, trustSections } from '$lib/chat/trust';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { TrustApplies, TrustItemKind } from '$lib/runtime/types';
  import { app, sessions, worktrees } from '$lib/stores';
  import type { TrustPrompt } from '$lib/stores/sessions.svelte';

  const t = i18n.t;
  // What it shows stays as it was while it fades out: the last question, until the next one.
  let prompt = $state.raw<TrustPrompt | null>(untrack(() => sessions.trust));
  $effect.pre(() => {
    const asked = sessions.trust;
    if (asked !== null) prompt = asked;
  });
  let project = $derived(prompt ? app.project(prompt.projectId) : undefined);
  let worktree = $derived(worktrees.get(prompt?.worktreeId));
  let status = $derived(prompt?.status ?? null);
  let sections = $derived(status ? trustSections(status.items) : []);
  let blocking = $derived(status?.blocking === true);
  let folder = $derived(status?.folder ?? project?.path ?? '');
  let name = $derived(project?.name ?? folder);
  // Opened from Settings to look at a folder that is trusted: it can be left.
  let leave = $derived(prompt?.then === 'settings' && status?.trusted === true);

  let title = $derived(
    blocking
      ? t('trust.blockingTitle', { project: name })
      : leave
        ? t('trust.trustedTitle', { project: name })
        : worktree
          ? t('trust.titleWorktree', { name: worktree.branch.split('/').at(-1) ?? worktree.branch })
          : t('trust.title', { project: name }),
  );

  const HEADING: Readonly<Record<TrustItemKind, MessageKey>> = {
    hook: 'trust.hooks',
    env: 'trust.env',
    helper: 'trust.helpers',
    mcpServer: 'trust.mcp',
    mcpSetting: 'trust.mcpSettings',
    plugin: 'trust.plugins',
    instructions: 'trust.instructions',
    skill: 'trust.skills',
    agent: 'trust.agents',
    command: 'trust.commands',
    injected: 'trust.injected',
    outputStyle: 'trust.outputStyles',
    rule: 'trust.rules',
    workflow: 'trust.workflows',
    sessionMod: 'trust.sessionMods',
    unreadable: 'trust.unreadable',
    other: 'trust.other',
  };
  const SECTION: Readonly<Record<TrustApplies, MessageKey>> = {
    now: 'trust.section.now',
    cliTrust: 'trust.section.cliTrust',
  };
  const CHIP: Readonly<Record<string, MessageKey>> = {
    tooLarge: 'trust.flag.tooLarge',
    badHeader: 'trust.flag.badHeader',
    unreadable: 'trust.flag.unreadable',
    protected: 'trust.flag.protected',
    truncated: 'trust.flag.truncated',
    injected: 'trust.flag.injected',
    allowedTools: 'trust.flag.allowedTools',
    hooks: 'trust.flag.hooks',
    permissionMode: 'trust.flag.permissionMode',
    mcpServers: 'trust.flag.mcpServers',
    contextFork: 'trust.flag.contextFork',
    symlink: 'trust.flag.symlink',
    headersHelper: 'trust.flag.headersHelper',
    off: 'trust.flag.off',
    parent: 'trust.flag.parent',
    nested: 'trust.flag.nested',
  };
  const WARNING: Readonly<Record<string, MessageKey>> = {
    sessionStart: 'trust.warning.sessionStart',
    providerOverride: 'trust.warning.providerOverride',
    credentials: 'trust.warning.credentials',
  };
  /** What runs a program on its own: its chip says so in the attention colour. */
  const RUNS: ReadonlySet<TrustItemKind> = new Set(['hook', 'helper', 'mcpServer', 'injected']);
</script>

<Dialog
  open={sessions.trust !== null}
  {title}
  size="lg"
  initialFocus="safe"
  settleMs={700}
  settleOn={status?.fingerprint ?? null}
  busy={prompt?.busy === true && status !== null}
  onclose={() => sessions.cancelTrust()}
  data-trust-dialog
>
  {#if prompt}
    {#if folder}<p class="-mt-2 text-label text-muted"><MonoText text={folder} path /></p>{/if}
    {#if !status && prompt.busy}
      <LoadingState scale="row" />
    {:else if !status && prompt.error}
      <ErrorState
        scale="row"
        title={t('trust.failed')}
        text={prompt.error.message}
        actions={[{ label: t('ui.tryAgain'), onclick: () => sessions.retryTrust() }]}
      />
    {:else if blocking}
      <Notice icon={CircleAlert} tone="error">{t('trust.blockingBody')}</Notice>
    {:else if status && sections.length === 0}
      <p class="text-muted">{t('trust.nothing')}</p>
    {:else}
      {#if status?.changed}
        <Notice icon={TriangleAlert} tone="attention" data-trust-changed>{t('trust.changed')}</Notice>
      {/if}
      {#each sections as section (section.applies)}
        {#if sections.length > 1}
          <Divider
            label={t(SECTION[section.applies], { agent: t('line.agent') })}
            data-trust-section={section.applies}
          />
        {/if}
        {#each section.groups as group (group.kind)}
          <CardList label={t(HEADING[group.kind])} data-trust-group={group.kind}>
            {#each group.items as item, i (i)}
              {@const chips = trustChips(item)}
              <div class="grid gap-1 px-[13px] py-[9px]" data-trust-item>
                <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <MonoText text={visibleText(item.name)} class="min-w-0" />
                  {#if item.blocking}
                    <Tag text={t('trust.blocks')} tone="error" />
                  {:else if RUNS.has(group.kind)}
                    <Tag text={t('trust.runs')} tone="attention" />
                  {/if}
                  {#if item.warning}
                    <Tag
                      text={WARNING[item.warning] ? t(WARNING[item.warning] as MessageKey) : item.warning}
                      tone="attention"
                    />
                  {/if}
                  {#each chips as chip (chip)}
                    <Tag
                      text={CHIP[chip] ? t(CHIP[chip] as MessageKey) : chip}
                      tone={ATTENTION_CHIPS.has(chip) ? 'attention' : 'muted'}
                    />
                  {/each}
                </div>
                {#if item.detail}
                  <p class="text-label wrap-anywhere whitespace-pre-wrap text-muted select-text">
                    {visibleText(item.detail)}
                  </p>
                {/if}
                {#if item.source}
                  <p class="text-label text-faint"><MonoText text={visibleText(item.source)} path /></p>
                {/if}
              </div>
            {/each}
          </CardList>
        {/each}
      {/each}
    {/if}
    {#if status && !blocking && !leave}
      <!-- A trust also starts the language servers that are on (files-editor.md 2.15, ADR 0020). -->
      <p class="text-label text-muted" data-trust-servers>{t('trust.languageServers')}</p>
    {/if}
    {#if prompt.error && status}
      <p class="text-label text-error select-text" role="alert">
        {t(leave ? 'trust.revokeError' : 'trust.error', { message: prompt.error.message })}
      </p>
    {/if}
  {/if}
  {#snippet actions(gate)}
    {#if blocking}
      <Button variant="ghost" data-safe onclick={() => sessions.cancelTrust()}>{t('ui.close')}</Button>
    {:else if leave}
      <Button
        variant="ghost"
        data-safe
        disabled={prompt?.busy === true}
        onclick={() => sessions.cancelTrust()}
      >
        {t('ui.cancel')}
      </Button>
      <!-- Taking a trust back runs nothing: it needs no settle time. -->
      <Button
        variant="danger"
        busy={prompt?.busy === true}
        onclick={() => void sessions.revokeTrust()}
        data-trust-revoke
      >
        {t('trust.revoke')}
      </Button>
    {:else}
      <Button
        variant="ghost"
        data-safe
        disabled={prompt?.busy === true && status !== null}
        onclick={() => sessions.cancelTrust()}
      >
        {t('ui.cancel')}
      </Button>
      <Button
        variant="primary"
        busy={prompt?.busy === true && status !== null}
        disabled={!gate.armed || !status}
        onclick={(e: MouseEvent) => {
          if (gate.takes(e)) void sessions.acceptTrust();
        }}
        data-trust-accept
      >
        {t('trust.accept')}
      </Button>
    {/if}
  {/snippet}
</Dialog>
