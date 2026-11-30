<script lang="ts">
  // The Context panel's home: four rows that open its pages (Usage with how full the context is,
  // Loaded with what the chat loaded and the mark of its problems, Log with its entries and
  // problems, Session with its account, model, effort and permissions), and "Needs attention": what
  // failed or needs a sign-in, each opening its thing in Loaded. A server that needs a sign-in
  // offers it in place; the sign-in runs in the server's detail, which opens with it.
  import { Button, CardList, ItemRow, PageRow, type MarkState } from '$lib/components/ui';
  import { Gauge, Info, Layers, ScrollText } from '$lib/components/ui/icons';
  import { CONNECTOR_SETTINGS_URL } from '$lib/extensions/model';
  import { baseName, logClock, share } from '$lib/context/format';
  import { isProblem } from '$lib/context/log';
  import {
    groupMark,
    hookDetail,
    needsProcess,
    problemText,
    serverButtons,
    serverDetail,
    type ServerItem,
  } from '$lib/context/model';
  import { counted, loadedSummary, type ContextPage } from '$lib/context/pages';
  import { contextUse } from '$lib/context/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { links, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import type { LoadedView } from './loaded.svelte';
  import { sessionFacts, sessionLine } from './session';

  interface Props {
    session: LiveSession;
    chat: SessionListItem;
    loaded: LoadedView;
    onopen: (page: ContextPage) => void;
    /** Opens a thing of Loaded (`server:<name>`, `hook:<id>`, `plugin:<id>`, `problem:<file>`). */
    onreveal: (item: string) => void;
  }

  let { session, chat, loaded, onopen, onreveal }: Props = $props();
  const t = i18n.t;

  // ---- Usage ----

  let use = $derived(contextUse(session.timeline.usage, session.timeline.contextReport));
  let usageReading = $derived(
    sessions.usage.viewing.has(session.id) || (session.running && session.state === 'starting'),
  );
  let usageLine = $derived.by(() => {
    if (!use) return usageReading ? t('ctx.reading') : t('ctx.notReported');
    if (use.window === null) return share(use.used);
    const words = { used: share(use.used), window: share(use.window) };
    return use.autoCompactAt === null
      ? t('ctx.home.usagePlain', words)
      : t('ctx.home.usage', { ...words, at: share(use.autoCompactAt) });
  });

  // ---- Loaded ----

  let loadedLine = $derived(
    loadedSummary(
      {
        servers: loaded.servers.length,
        skills: loaded.skills.length,
        files: loaded.files?.length ?? 0,
        hooks: loaded.hooks.length,
      },
      t,
    ) ??
      (loaded.mcpReading || loaded.reportReading
        ? t('ctx.reading')
        : loaded.mcpKnown || loaded.reportKnown
          ? t('ctx.home.nothingLoaded')
          : t('ctx.notReported')),
  );
  let loadedMark = $derived(groupMark([...loaded.servers, ...loaded.hooks, ...loaded.plugins]));

  // ---- Log ----

  let log = $derived(session.parts.context.log);
  let logLine = $derived.by(() => {
    const last = log.at(-1);
    if (!last) return t('ctx.log.empty');
    const time = logClock(last.ts);
    return log.length === 1
      ? t('ctx.home.entries.one', { time })
      : t('ctx.home.entries.many', { count: log.length, time });
  });
  let logProblems = $derived(log.filter(isProblem).length);

  // ---- Session ----

  let sessionText = $derived(sessionLine(sessionFacts(session, chat, t)));

  // ---- Needs attention ----

  interface Problem {
    item: string;
    mark: MarkState;
    title: string;
    source: string | null;
    detail: string;
    /** A server whose sign-in this row offers. */
    signIn: ServerItem | null;
  }

  let running = $derived(session.running);
  let problems = $derived.by((): Problem[] => {
    const out: Problem[] = [];
    for (const s of loaded.servers) {
      if (s.state !== 'needsAuth') continue;
      // What needs the chat's process is not offered while none runs, as in the server's detail.
      const left = serverButtons(s).left;
      const offered = left === 'signIn' && (!needsProcess(left) || running || s.connector);
      out.push({
        item: s.key,
        mark: 'needsYou',
        title: s.name,
        source: s.source,
        detail: `${t('ctx.home.kind.server')} · ${t('ctx.home.needsSignIn')}`,
        signIn: offered ? s : null,
      });
    }
    for (const s of loaded.servers)
      if (s.state === 'failed')
        out.push({
          item: s.key,
          mark: 'failed',
          title: s.name,
          source: s.source,
          detail: `${t('ctx.home.kind.server')} · ${serverDetail(s, t)[0]?.value ?? t('ctx.server.failed')}`,
          signIn: null,
        });
    for (const h of loaded.hooks)
      if (h.state === 'failed')
        out.push({
          item: h.key,
          mark: 'failed',
          title: h.name,
          source: null,
          detail: `${t('ctx.home.kind.hook', { event: h.event })} · ${hookDetail(h, null, t)[0]?.value ?? ''}`,
          signIn: null,
        });
    for (const p of loaded.plugins)
      if (p.state === 'failed')
        out.push({
          item: p.key,
          mark: 'failed',
          title: p.name,
          source: null,
          detail: `${t('ctx.home.kind.plugin')} · ${p.why ?? t('ctx.plugin.failed')}`,
          signIn: null,
        });
    for (const problem of loaded.problems)
      out.push({
        item: `problem:${problem.file}`,
        mark: 'failed',
        title: baseName(problem.file),
        source: null,
        detail: `${t('ctx.home.kind.file')} · ${problemText(problem, t)}`,
        signIn: null,
      });
    return out;
  });

  async function signIn(item: ServerItem): Promise<void> {
    if (item.connector) {
      links.request(CONNECTOR_SETTINGS_URL);
      return;
    }
    // The sign-in goes on in the server's detail, which opens with it.
    onreveal(item.key);
    await sessions.extensions.signIn(session, item.server);
  }
</script>

<CardList data-group="doors">
  <PageRow
    icon={Gauge}
    label={t('ctx.page.usage')}
    detail={usageLine}
    meter={use && use.percent !== null ? { value: use.percent, tone: use.low ? 'attention' : 'muted' } : null}
    value={use && use.percent !== null ? `${use.percent}%` : undefined}
    onclick={() => onopen('usage')}
    data-opens="usage"
  />
  <PageRow
    icon={Layers}
    label={t('ctx.page.loaded')}
    detail={loadedLine}
    mark={loadedMark}
    onclick={() => onopen('loaded')}
    data-opens="loaded"
  />
  <PageRow
    icon={ScrollText}
    label={t('ctx.page.log')}
    detail={logLine}
    value={logProblems > 0
      ? counted(logProblems, 'ctx.home.problems.one', 'ctx.home.problems.many', t)
      : undefined}
    valueTone="error"
    onclick={() => onopen('log')}
    data-opens="log"
  />
  <PageRow
    icon={Info}
    label={t('ctx.page.session')}
    detail={sessionText}
    onclick={() => onopen('session')}
    data-opens="session"
  />
</CardList>

{#if problems.length > 0}
  <CardList label={t('ctx.home.attention')} data-group="attention">
    {#each problems as p (p.item)}
      {#if p.signIn}
        {@const server = p.signIn}
        <ItemRow
          size="two"
          mark={p.mark}
          title={p.title}
          source={p.source ?? undefined}
          detail={p.detail}
          data-attention={p.item}
        >
          {#snippet trailing()}
            <Button
              size="sm"
              class="shrink-0"
              why={server.locked ? t('ctx.org') : undefined}
              onclick={() => void signIn(server)}
              data-attention-sign-in
            >
              {t('ctx.word.signInAgain')}
            </Button>
          {/snippet}
        </ItemRow>
      {:else}
        <ItemRow
          size="two"
          mark={p.mark}
          title={p.title}
          source={p.source ?? undefined}
          detail={p.detail}
          chevron="right"
          onclick={() => onreveal(p.item)}
          data-attention={p.item}
        />
      {/if}
    {/each}
  </CardList>
{/if}
