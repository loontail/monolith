<script lang="ts">
  // DEV ONLY: a bare browser pane over the real engine (W4-08a), to look at it before W4-08b
  // builds the real one. Mounted from AppShell only in development builds with
  // `VITE_DEV_BROWSER` set (apps/desktop/.env.local, git-ignored): "1" shows the pane, an
  // address also opens it. Marker for scripts/check-dev-mocks.mjs: dev browser pane.
  import { onMount } from 'svelte';
  import { commands, events, type EngineEvent, type Identity, type TabInfo } from '$lib/ipc/bindings';

  type Status = Extract<Awaited<ReturnType<typeof commands.browserStatus>>, { status: 'ok' }>['data'];

  let status = $state<Status | null>(null);
  let tabs = $state<TabInfo[]>([]);
  let active = $state<number | null>(null);
  let address = $state('');
  let identity = $state<Identity>({ kind: 'clean' });
  let log = $state<string[]>([]);
  let slot = $state<HTMLElement | null>(null);
  let shown = $state(true);

  const current = $derived(tabs.find((t) => t.id === active));
  const note = (line: string): void => {
    log = [line, ...log].slice(0, 40);
  };

  async function call(
    what: string,
    run: Promise<{ status: string; error?: { code: string | null; message: string } }>,
  ) {
    const r = await run;
    if (r.status === 'error') note(`${what}: ${r.error?.code ?? ''} ${r.error?.message ?? ''}`);
    return r;
  }

  async function place(): Promise<void> {
    const r = shown && slot ? slot.getBoundingClientRect() : null;
    const rect = r && { x: r.x, y: r.y, width: r.width, height: r.height };
    await call('place', commands.browserPlace(rect, active));
  }

  async function open(at: string | null): Promise<void> {
    const r = await commands.browserOpen(identity, at);
    if (r.status === 'error') return note(`open: ${r.error.code ?? ''} ${r.error.message}`);
    if (!tabs.some((t) => t.id === r.data.id)) tabs = [...tabs, r.data];
    active = r.data.id;
    await place();
  }

  async function openLocal(folder: string, file: string): Promise<void> {
    const project = await commands.projectAdd(folder);
    if (project.status === 'error') return note(`project: ${project.error.message}`);
    const roots = await commands.wsRoots({ kind: 'project', id: project.data.id });
    if (roots.status === 'error') return note(`roots: ${roots.error.message}`);
    const root = roots.data[0];
    if (!root) return note('no root');
    const r = await commands.browserOpenFile(root.id, file);
    if (r.status === 'error') return note(`local: ${r.error.code ?? ''} ${r.error.message}`);
    if (!tabs.some((t) => t.id === r.data.id)) tabs = [...tabs, r.data];
    active = r.data.id;
    await place();
  }

  function apply(event: EngineEvent): void {
    if (event.kind === 'tab') {
      const tab = event.tab;
      tabs = tabs.some((t) => t.id === tab.id)
        ? tabs.map((t) => (t.id === tab.id ? tab : t))
        : [...tabs, tab];
      if (tab.id === active && document.activeElement?.id !== 'dev-browser-address') address = tab.url;
    } else if (event.kind === 'closed') {
      tabs = tabs.filter((t) => t.id !== event.tab);
      if (active === event.tab) active = tabs.at(-1)?.id ?? null;
      note(`tab ${event.tab} closed (${event.reason})`);
      void place();
    } else if (event.kind === 'refused') {
      note(`refused ${event.what} ${event.reason ?? ''} ${event.host ?? ''}`);
    } else {
      note(JSON.stringify(event));
    }
  }

  onMount(() => {
    const initial = String(import.meta.env.VITE_DEV_BROWSER ?? '');
    const unlisten = events.browserChanged.listen((e) => {
      for (const event of e.payload.events) apply(event);
      if (e.payload.dropped > 0) note(`${e.payload.dropped} refusals left out`);
    });
    const observer = new ResizeObserver(() => void place());
    if (slot) observer.observe(slot);
    void (async () => {
      const r = await commands.browserStatus();
      if (r.status === 'error') return note(`status: ${r.error.message}`);
      status = r.data;
      tabs = r.data.tabs;
      identity = r.data.identities.at(-1)?.identity ?? identity;
      for (const reason of r.data.refusals) note(`guard: ${reason}`);
      if (initial !== '1') await open(initial);
      // "<project folder>|<html file in it>": the file as a local page.
      const [folder, file] = String(import.meta.env.VITE_DEV_BROWSER_LOCAL ?? '').split('|');
      if (folder && file) await openLocal(folder, file);
    })();
    return () => {
      observer.disconnect();
      void unlisten.then((stop) => stop());
    };
  });
</script>

<div
  class="border-border bg-background fixed top-12 right-3 bottom-9 left-[320px] z-40 flex flex-col border shadow-xl"
  data-dev-browser
>
  <div class="flex items-center gap-1 px-2 py-1 text-xs">
    <span class="text-muted-foreground">dev browser pane</span>
    {#each tabs as tab (tab.id)}
      <button
        class="max-w-40 truncate border px-2 py-0.5 {tab.id === active ? 'bg-accent' : ''}"
        onclick={() => {
          active = tab.id;
          address = tab.url;
          void place();
        }}
        ondblclick={() => void call('close', commands.browserClose(tab.id))}
      >
        {tab.identity.kind}: {tab.title || tab.url}{tab.loading ? ' …' : ''}{tab.error
          ? ` (${tab.error})`
          : ''}
      </button>
    {/each}
    <select class="bg-background ml-auto border" bind:value={identity}>
      {#each status?.identities ?? [] as view, i (i)}
        <option value={view.identity}>
          {view.identity.kind === 'account' ? view.identity.id : view.identity.kind}
        </option>
      {/each}
    </select>
    <button class="border px-2" onclick={() => void open(null)}>new tab</button>
    <button
      class="border px-2"
      onclick={() => {
        shown = !shown;
        void place();
      }}
    >
      {shown ? 'hide' : 'show'}
    </button>
  </div>
  <form
    class="flex items-center gap-1 px-2 pb-1 text-xs"
    onsubmit={(e) => {
      e.preventDefault();
      if (active === null) void open(address);
      else void call('navigate', commands.browserNavigate(active, address));
    }}
  >
    {#each ['back', 'forward', 'reload', 'stop'] as const as action (action)}
      <button
        type="button"
        class="border px-2 disabled:opacity-40"
        disabled={active === null ||
          (action === 'back' && !current?.canGoBack) ||
          (action === 'forward' && !current?.canGoForward)}
        onclick={() => active !== null && void call(action, commands.browserHistory(active, action))}
      >
        {action}
      </button>
    {/each}
    <input
      id="dev-browser-address"
      class="bg-background flex-1 border px-2 py-0.5 font-mono"
      bind:value={address}
    />
  </form>
  <div class="min-h-0 flex-1 bg-neutral-500/20" bind:this={slot}></div>
  <pre class="h-24 overflow-auto border-t px-2 py-1 text-[11px]">{log.join('\n')}</pre>
</div>
