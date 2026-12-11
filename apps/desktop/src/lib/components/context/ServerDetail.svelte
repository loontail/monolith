<script lang="ts">
  // An MCP server's detail: its state, how long it runs, what it runs
  // and the names of its variables, its tools with this conversation's calls, and the one or two
  // things a click can do; what the chat's process does (Reconnect, Restart, Turn on, Sign in) only
  // while one runs. "Turn off here" is the chat's own choice: it applies at the next message.
  // The pressed button keeps the focus while its click runs; when the click changed what the detail
  // offers, the focus goes to what took its place.
  import { untrack } from 'svelte';
  import { Button, CutText, Pressable } from '@monolith/design-system';
  import { CONNECTOR_SETTINGS_URL } from '$lib/extensions/model';
  import type { ContextReads } from '$lib/context/reads';
  import { needsProcess, serverButtons, serverDetail, toolLines, type ServerItem } from '$lib/context/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links, sessions } from '$lib/stores';
  import { serverKey } from '$lib/stores/extensions.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import KeyValues from './KeyValues.svelte';
  import { focusShown, refocus } from './refocus';
  import SignInInline from './SignInInline.svelte';

  let {
    session,
    item,
    calls,
    running,
    reads,
  }: {
    session: LiveSession;
    item: ServerItem;
    calls: ReadonlyMap<string, { count: number; ms: number }>;
    running: boolean;
    reads: ContextReads;
  } = $props();
  const t = i18n.t;
  /** More tools than this wait behind "Show all". */
  const TOOLS_SHOWN = 12;

  let part = $derived(session.parts.extensions);
  let key = $derived(serverKey(item.server));
  let signIn = $derived(part.signIn?.server === item.server ? part.signIn : null);
  // The sign-in in its place: its own line and buttons stand where the left button was. Once the
  // CLI ended with 0 the reconnect runs as part of the same click: the button is busy until then.
  let signingIn = $derived(signIn !== null && signIn.phase !== 'ended');
  let ending = $derived(signIn?.phase === 'ended');
  let clicking = $derived(part.busy.has(key));
  /** The button whose click runs: it is busy (and keeps the focus), the other one disabled. */
  let pressed = $state<'left' | 'right' | null>(null);
  let leftBusy = $derived(ending || (clicking && pressed !== 'right'));
  let rightBusy = $derived(clicking && pressed === 'right');
  let error = $derived(part.errors.get(key) ?? null);
  let offered = $derived(serverButtons(item));
  /** What needs the chat's process is not offered while none runs: its next message starts one. */
  let buttons = $derived(
    offered.left !== null &&
      needsProcess(offered.left) &&
      !running &&
      !(offered.left === 'signIn' && item.connector)
      ? { ...offered, left: null }
      : offered,
  );
  let tools = $derived(item.connector ? [] : toolLines(item.view, calls, t));
  let allTools = $state(false);
  let shown = $derived(allTools ? tools : tools.slice(0, TOOLS_SHOWN));

  function showAllTools(): void {
    allTools = true;
    void focusShown(`[data-detail="${CSS.escape(key)}"] [data-tool]`, TOOLS_SHOWN);
  }

  const LEFT = {
    reconnect: 'ctx.reconnect',
    signIn: 'ctx.signIn',
    restart: 'ctx.restart',
    turnOnHere: 'ctx.turnOnHere',
    turnOn: 'ctx.turnOn',
  } as const;

  /** Why the buttons cannot be pressed: the organization set the server. */
  let why = $derived(item.locked ? t('ctx.org') : undefined);

  const action = (name: string) => `[data-server-action="${name}"]`;
  /** Where the focus goes once the sign-in's line or the left button changed. */
  const AFTER_LEFT = ['[data-sign-in-cancel]', '[data-sign-in-again]', '[data-server-action]'];

  async function left(): Promise<void> {
    const button = buttons.left;
    pressed = 'left';
    switch (button) {
      case 'reconnect':
      case 'restart':
        reads.after(await sessions.extensions.reconnect(session, item.server));
        break;
      case 'signIn':
        if (item.connector) links.request(CONNECTOR_SETTINGS_URL);
        else await sessions.extensions.signIn(session, item.server);
        break;
      case 'turnOnHere':
        await sessions.extensions.choose(session, key, { kind: 'server', name: item.server, off: false });
        break;
      case 'turnOn':
        reads.after(await sessions.extensions.enable(session, item.server));
        break;
      case null:
        break;
    }
    pressed = null;
    // On again: what turns it off; else the same button, the sign-in's, or the other.
    const on = button === 'turnOnHere' || button === 'turnOn';
    void refocus(key, on ? [action('turnOffHere'), ...AFTER_LEFT] : [action(button ?? ''), ...AFTER_LEFT]);
  }

  async function turnOff(): Promise<void> {
    pressed = 'right';
    await sessions.extensions.choose(session, key, { kind: 'server', name: item.server, off: true });
    pressed = null;
    void refocus(key, [action('turnOnHere'), action('turnOffHere'), '[data-server-action]']);
  }

  // The sign-in moves on (its Cancel comes or goes, the console closes, the row connects): the focus
  // that was in what went goes to what is there now. While the browser opens there is nothing to
  // take it yet.
  let phase: string | null | undefined;
  $effect(() => {
    const now = signIn?.phase ?? null;
    if (phase !== undefined && now !== phase && now !== 'starting')
      untrack(() => void refocus(key, AFTER_LEFT));
    phase = now;
  });
</script>

<KeyValues rows={serverDetail(item, t)} />
{#if tools.length > 0}
  <div class="border-t border-line" data-tools>
    {#each shown as tool (tool.name)}
      <!-- Not a tab stop: the focus comes here only from "Show all", to the first row it showed. -->
      <div
        tabindex="-1"
        class="flex min-h-row-tree min-w-0 items-center gap-2.5 border-b border-line focus-inset"
        data-tool={tool.name}
      >
        <CutText text={tool.name} tip class="mono flex-1" />
        <span class={tool.writes ? 'text-attention' : 'text-muted'}>
          {tool.writes ? t('ctx.tool.writes') : t('ctx.tool.reads')}
        </span>
        <span class="w-[8ch] shrink-0 text-right text-muted tabular-nums">{tool.calls}</span>
      </div>
    {/each}
    {#if tools.length > TOOLS_SHOWN && !allTools}
      <Pressable
        class="flex min-h-row-tree w-full items-center border-b border-line text-left text-muted focus-inset hover:text-fg"
        onclick={showAllTools}
      >
        {t('ctx.showAll')}
      </Pressable>
    {/if}
  </div>
{/if}
{#if (buttons.left && !signingIn) || buttons.right}
  <div class="flex items-center gap-2" data-server-buttons>
    {#if buttons.left && !signingIn}
      <Button
        variant="quiet"
        size="sm"
        busy={leftBusy}
        disabled={rightBusy}
        {why}
        onclick={() => void left()}
        data-server-action={buttons.left}
      >
        {t(LEFT[buttons.left])}
      </Button>
    {/if}
    <span class="flex-1"></span>
    {#if buttons.right}
      <Button
        variant="ghost"
        size="sm"
        busy={rightBusy}
        disabled={leftBusy}
        {why}
        onclick={() => void turnOff()}
        data-server-action="turnOffHere"
      >
        {t('ctx.turnOffHere')}
      </Button>
    {/if}
  </div>
{/if}
{#if error}<p class="text-error wrap-anywhere" role="alert">{error.message || error.code}</p>{/if}
<SignInInline {session} server={item.server} name={item.name} />
