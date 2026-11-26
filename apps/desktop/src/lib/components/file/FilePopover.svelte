<script lang="ts">
  // Everything there is to know of a file, under its name (files-editor.md 2.6): its path, the facts of
  // its text or of what the preview shows, and where else it opens. A fact that can be chosen opens
  // its choice here: a menu, or a step with a list.
  import { tick } from 'svelte';
  import {
    CardList,
    Input,
    KeyValueRow,
    Menu,
    PickList,
    Popover,
    Pressable,
    Switch,
  } from '$lib/components/ui';
  import { Copy, ExternalLink, File, FolderOpen, RotateCcw } from '$lib/components/ui/icons';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { ExternalTarget } from '$lib/ipc/bindings';
  import type { FileMode, TabRef } from '$lib/layout/strip';
  import { plainPlace } from '$lib/layout/title';
  import { lsp, ui } from '$lib/stores';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { copyText, defaultAppAllows, installedApps, openWith } from '$lib/workspace/external';
  import {
    breaksText,
    chosenEncoding,
    encodingText,
    ENCODINGS,
    indentText,
    kindText,
    languageText,
    positionText,
    relativeOf,
  } from '$lib/workspace/fileFacts';
  import { reopenDoc } from '$lib/workspace/files';
  import type { Indentation } from '$lib/workspace/indent';
  import { activeLsp } from '$lib/workspace/lsp/active.svelte';
  import { servedLanguage } from '$lib/workspace/lsp/languages';
  import type { LspServer } from '$lib/workspace/lsp/server.svelte';
  import { openFile } from '$lib/workspace/open';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import { filePath } from '../shell/paths';
  import ActionRow from './ActionRow.svelte';
  import FactRow from './FactRow.svelte';
  import { filePopover, type FileStep } from './popover.svelte';

  interface Props {
    tab: TabRef;
    doc: FileDoc;
    mode: FileMode;
    name: string;
  }

  let { tab, doc, mode, name }: Props = $props();
  const t = i18n.t;

  let open = $state(false);
  let step = $state<FileStep>('facts');
  let typing = $state(false);
  let line = $state('');
  let field: HTMLInputElement | null = $state(null);
  let query = $state('');
  let languages = $state.raw<readonly string[]>([]);
  let installed = $state.raw<readonly ExternalTarget[]>([]);
  /** "Open in the default app" can work: the core's answer (never programs and scripts). */
  let defaultApp = $state(false);

  /** The text of the file, while the tab edits it. */
  let buffer = $derived(mode === 'edit' && doc.status === 'ready' ? (doc.buffer as Buffer | null) : null);
  let path = $derived(plainPlace(filePath(tab) ?? ''));
  let relative = $derived(tab.target ? relativeOf(tab.target) : null);

  // A strip asks for a choice of the popover ("Reopen with").
  $effect(() => {
    const asked = filePopover.take(tab.id);
    if (asked) {
      step = asked;
      open = true;
    }
  });

  $effect(() => {
    if (open) {
      void installedApps().then((list) => (installed = list));
      // What Settings says of the file's language, for the Language server row.
      void lsp.ensure();
      const name = doc.name;
      void defaultAppAllows(name).then((ok) => (defaultApp = ok && doc.name === name));
    } else {
      step = 'facts';
      typing = false;
      query = '';
    }
  });

  $effect(() => {
    if (typing) field?.select();
  });

  async function goTo(next: FileStep): Promise<void> {
    query = '';
    step = next;
    if (next !== 'language') return;
    // With the editor, which knows them: a text is on screen, so it is loaded.
    languages = (await import('$lib/workspace/editor/languages')).languageNames();
  }

  async function typeLine(): Promise<void> {
    line = String(doc.cursor.line);
    typing = true;
    await tick();
    field?.focus();
  }

  function gone(): void {
    const n = Number.parseInt(line, 10);
    if (!Number.isFinite(n) || n < 1) return;
    open = false;
    if (tab.target) openFile(tab.target, null, { mode: 'edit', line: n, focus: 'editor' });
  }

  // ---- The text's choices ----

  const INDENTS: readonly { id: string; indent: Indentation }[] = [2, 4, 8].map((size) => ({
    id: String(size),
    indent: { tabs: false, size },
  }));
  let tabs = $derived<Indentation>({ tabs: true, size: doc.indentation.tabs ? doc.indentation.size : 4 });
  let indentId = $derived(doc.indentation.tabs ? 'tabs' : String(doc.indentation.size));

  function indent(id: string): void {
    buffer?.setIndent(INDENTS.find((one) => one.id === id)?.indent ?? tabs);
  }

  let shownLanguages = $derived(
    languages.filter((one) => one.toLowerCase().includes(query.trim().toLowerCase())),
  );
  let shownEncodings = $derived(
    ENCODINGS.filter(([id, label]) => `${id} ${t(label)}`.toLowerCase().includes(query.trim().toLowerCase())),
  );

  function language(next: string | null): void {
    open = false;
    void buffer?.setLanguage(next);
  }

  function encoding(id: string): void {
    const saves = step === 'saveWith';
    open = false;
    if (!saves) {
      void reopenDoc(doc, id);
      return;
    }
    // A Unicode file keeps its byte order mark, or has the one its encoding needs.
    const bom = id.startsWith('UTF-16') || (id === 'UTF-8' && doc.meta?.encoding === 'UTF-8' && doc.meta.bom);
    void buffer?.saveWith({ encoding: id, bom });
  }

  // ---- The language server ----

  const SERVER: Readonly<Record<LspServer['status'], MessageKey | null>> = {
    starting: 'file.pop.server.starting',
    restarting: 'file.pop.server.starting',
    running: null,
    crashed: 'file.pop.server.stopped',
    failed: 'file.pop.server.stopped',
    stopped: 'file.pop.server.stopped',
  };

  let clients = $derived(activeLsp.clients);
  let entry = $derived(clients?.entryKeyOf(doc.key) ?? null);
  let served = $derived(clients?.stateOf(doc.key) ?? null);
  let server = $derived(served?.kind === 'server' ? served.server : null);
  /** The catalog's language of the file, and what the manager says of it (Settings). */
  let catalogLanguage = $derived(servedLanguage(doc.name)?.language ?? null);
  let view = $derived(catalogLanguage ? lsp.language(catalogLanguage) : null);
  let serverText = $derived.by((): string | null => {
    if (!catalogLanguage || !view) return null;
    if (view.state === 'notInstalled' || served?.kind === 'notConfigured')
      return t('file.pop.server.missing');
    if (!view.on || served?.kind === 'off') return t('file.pop.server.off');
    if (!served) return null;
    if (server) {
      const key = SERVER[server.status];
      return key ? t(key) : server.name;
    }
    switch (served.kind) {
      case 'checking':
        return t('file.pop.server.starting');
      case 'untrusted':
        return t('file.pop.server.untrusted');
      case 'needsReview':
        return served.preview.launch.name;
      default:
        return t('file.pop.server.stopped');
    }
  });

  /** Settings, Editor and terminal, at the file's language. */
  function languageSettings(): void {
    open = false;
    ui.openSettings('editor', catalogLanguage ? { row: catalogLanguage } : null);
  }

  // ---- Where else ----

  const APPS: readonly { target: ExternalTarget; name: string }[] = [
    { target: 'vscode', name: 'VS Code' },
    { target: 'cursor', name: 'Cursor' },
    { target: 'zed', name: 'Zed' },
  ];

  function away(target: ExternalTarget): void {
    open = false;
    if (!doc.root || !tab.target) return;
    const at = buffer ? doc.cursor.line : (tab.reveal?.line ?? null);
    void openWith(doc.root, tab.target.path, target, APPS.some((app) => app.target === target) ? at : null);
  }

  function copy(text: string): void {
    open = false;
    void copyText(text);
  }

  function reload(): void {
    open = false;
    if (mode === 'edit' || doc.buffer) void reopenDoc(doc, chosenEncoding(doc.meta));
    else doc.touched += 1;
  }
</script>

{#snippet choices(
  label: string,
  placeholder: string,
  rows: readonly { value: string; label: string; hint?: string }[],
  onpick: (value: string) => void,
)}
  <PickList.Root bind:value={query} {label}>
    <PickList.Field {placeholder} class="mb-1.5 w-full shrink-0" spellcheck={false} />
    <PickList.List max={8 * 36}>
      {#each rows as row (row.value)}
        <PickList.Item
          value={row.value}
          label={row.label}
          hint={row.hint}
          onselect={() => onpick(row.value)}
        />
      {/each}
      <PickList.Empty />
    </PickList.List>
  </PickList.Root>
{/snippet}

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Pressable
        {...props}
        aria-label={t('file.pop.open', { name })}
        class="min-w-0 truncate rounded-xs font-semibold text-fg underline-offset-3 over:underline"
        data-file-name
      >
        {name}
      </Pressable>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    width={344}
    pad="info"
    offset={8}
    label={name}
    data-measure="file-popover"
    data-file-popover={step}
  >
    {#if step === 'language'}
      <Popover.Head title={t('file.pop.language')} onback={() => void goTo('facts')} />
      {@render choices(
        t('file.pop.language'),
        t('file.pop.findLanguage'),
        [
          ...(query.trim() === '' ? [{ value: '', label: t('file.pop.plain') }] : []),
          ...shownLanguages.map((one) => ({ value: one, label: one })),
        ],
        (value) => language(value === '' ? null : value),
      )}
    {:else if step === 'reopen' || step === 'saveWith'}
      <Popover.Head
        title={t(step === 'reopen' ? 'file.pop.reopen' : 'file.pop.saveWith')}
        onback={() => void goTo('facts')}
      />
      {@render choices(
        t(step === 'reopen' ? 'file.pop.reopen' : 'file.pop.saveWith'),
        t('file.pop.findEncoding'),
        shownEncodings.map(([id, label]) => ({ value: id, label: id, hint: t(label) })),
        encoding,
      )}
    {:else if step === 'server'}
      <Popover.Head title={t('file.pop.server')} onback={() => void goTo('facts')} />
      <!-- Their clicks must be the user's own: rows, not a menu's. -->
      <div class="grid" role="group" aria-label={t('file.pop.server')}>
        {#if entry && server}
          {@const key = entry}
          <ActionRow
            label={t('file.pop.restart')}
            onclick={(e) => {
              open = false;
              void clients?.restart(key, e);
            }}
          />
          {#if server.status === 'running'}
            <ActionRow
              label={t('file.pop.stop')}
              onclick={(e) => {
                open = false;
                void clients?.stop(key, e);
              }}
            />
          {/if}
          <ActionRow
            label={t('file.pop.output')}
            onclick={(e) => {
              open = false;
              void clients?.showOutput(key, e);
            }}
          />
        {:else if entry && served?.kind === 'untrusted'}
          {@const key = entry}
          <ActionRow
            label={t('file.pop.trust')}
            onclick={(e) => {
              open = false;
              clients?.trust(key, e);
            }}
          />
        {:else if entry && served?.kind === 'needsReview'}
          {@const key = entry}
          <ActionRow
            label={t('file.pop.review')}
            onclick={() => {
              open = false;
              activeLsp.reviewing = key;
            }}
          />
        {:else if entry && served?.kind === 'error'}
          {@const key = entry}
          <ActionRow
            label={t('file.pop.restart')}
            onclick={(e) => {
              open = false;
              void clients?.restart(key, e);
            }}
          />
        {:else if view?.state === 'notInstalled' || served?.kind === 'notConfigured'}
          <ActionRow label={t('file.pop.install')} onclick={languageSettings} />
        {:else}
          <ActionRow label={t('file.pop.settings')} onclick={languageSettings} />
        {/if}
      </div>
    {:else}
      <div class="flex gap-3 pb-3.5">
        <File size={17} class="mt-px shrink-0 text-muted" />
        <div class="min-w-0 flex-1">
          <div class="font-semibold wrap-anywhere">{name}</div>
          <div class="text-label wrap-anywhere text-muted select-text" data-file-path>{path}</div>
        </div>
      </div>

      {#if buffer}
        <CardList>
          {#if typing}
            <KeyValueRow name={t('file.pop.position')}>
              <Input
                bind:ref={field}
                bind:value={line}
                size="xs"
                inputmode="numeric"
                aria-label={t('file.pop.goTo')}
                placeholder={t('file.pop.goTo')}
                class="w-28"
                onkeydown={(e) => {
                  if (e.key !== 'Enter' || e.isComposing) return;
                  // The key is the field's: the text it goes to never gets it as a line break.
                  e.preventDefault();
                  e.stopPropagation();
                  gone();
                }}
              />
            </KeyValueRow>
          {:else}
            <FactRow
              name={t('file.pop.position')}
              value={positionText(doc.cursor)}
              choice={false}
              onclick={() => void typeLine()}
              data-fact="position"
            />
          {/if}
          <FactRow
            name={t('file.pop.language')}
            value={languageText(doc.language, doc.band === 'plain')}
            onclick={() => void goTo('language')}
            data-fact="language"
          />
          <Menu.Root kind="action">
            <Menu.Trigger>
              {#snippet child({ props })}
                <FactRow
                  {...props}
                  name={t('file.pop.indent')}
                  value={indentText(doc.indentation)}
                  data-fact="indent"
                />
              {/snippet}
            </Menu.Trigger>
            <Menu.Content align="end" width={200} label={t('file.pop.indent')}>
              <Menu.Picks value={indentId} onchange={indent} label={t('file.pop.indent')}>
                {#each INDENTS as one (one.id)}
                  <Menu.Pick value={one.id}>{indentText(one.indent)}</Menu.Pick>
                {/each}
                <Menu.Pick value="tabs">{t('file.pop.useTabs')}</Menu.Pick>
              </Menu.Picks>
              <Menu.Divider />
              <Menu.Item
                why={doc.writable ? undefined : t('file.pop.readOnly')}
                onselect={() => buffer?.convertIndent({ ...doc.indentation, tabs: false })}
              >
                {t('file.pop.toSpaces')}
              </Menu.Item>
              <Menu.Item
                why={doc.writable ? undefined : t('file.pop.readOnly')}
                onselect={() => buffer?.convertIndent({ ...doc.indentation, tabs: true })}
              >
                {t('file.pop.toTabs')}
              </Menu.Item>
            </Menu.Content>
          </Menu.Root>
          {#if doc.meta}
            <Menu.Root kind="action">
              <Menu.Trigger>
                {#snippet child({ props })}
                  <FactRow
                    {...props}
                    name={t('file.pop.encoding')}
                    value={doc.meta ? encodingText(doc.meta) : ''}
                    data-fact="encoding"
                  />
                {/snippet}
              </Menu.Trigger>
              <Menu.Content align="end" width={200} label={t('file.pop.encoding')}>
                <Menu.Item
                  more
                  why={doc.isDirty ? t('file.pop.reopenDirty') : undefined}
                  onselect={() => void goTo('reopen')}
                >
                  {t('file.pop.reopen')}
                </Menu.Item>
                <Menu.Item
                  more
                  why={doc.writable ? undefined : t('file.pop.readOnly')}
                  onselect={() => void goTo('saveWith')}
                >
                  {t('file.pop.saveWith')}
                </Menu.Item>
              </Menu.Content>
            </Menu.Root>
          {/if}
          <Menu.Root kind="pick">
            <Menu.Trigger disabled={!doc.writable}>
              {#snippet child({ props })}
                <FactRow
                  {...props}
                  name={t('file.pop.breaks')}
                  value={breaksText(doc.eolKind)}
                  why={doc.writable ? undefined : t('file.pop.readOnly')}
                  data-fact="breaks"
                />
              {/snippet}
            </Menu.Trigger>
            <Menu.Content align="end" width={200} label={t('file.pop.breaks')}>
              <Menu.Picks
                value={doc.eolKind}
                label={t('file.pop.breaks')}
                onchange={(kind) => buffer?.setEol(kind === 'lf' ? 'lf' : 'crlf')}
              >
                <Menu.Pick value="lf">LF</Menu.Pick>
                <Menu.Pick value="crlf">CRLF</Menu.Pick>
              </Menu.Picks>
            </Menu.Content>
          </Menu.Root>
          <KeyValueRow name={t('file.pop.wrap')}>
            <Switch label={t('file.pop.wrap')} checked={doc.wrap} onchange={(on) => buffer?.setWrap(on)} />
          </KeyValueRow>
          <KeyValueRow name={t('file.pop.showSpaces')}>
            <Switch
              label={t('file.pop.showSpaces')}
              checked={doc.whitespace}
              onchange={(on) => buffer?.setWhitespace(on)}
            />
          </KeyValueRow>
          {#if serverText !== null}
            <FactRow
              name={t('file.pop.server')}
              value={serverText}
              onclick={() => void goTo('server')}
              data-fact="server"
            />
          {/if}
        </CardList>
      {:else if doc.stat}
        <!-- What the viewer knows of the file; rows without a value are absent. -->
        <CardList>
          <KeyValueRow name={t('file.pop.type')} value={kindText(doc.stat.kind)} />
          {#each doc.facts as fact (fact.key)}
            <KeyValueRow name={t(fact.key)} value={fact.value} data-fact={fact.key} />
          {/each}
          <KeyValueRow name={t('file.pop.size')} value={formatBytes(doc.stat.size)} />
        </CardList>
      {/if}

      <div class="-mx-2 -mb-2 grid pt-2" role="group" aria-label={t('file.pop.actions')}>
        <ActionRow icon={Copy} label={t('file.pop.copyPath')} onclick={() => copy(path)} data-do="path" />
        {#if relative !== null}
          {@const text = relative}
          <ActionRow
            icon={Copy}
            label={t('file.pop.copyRelative')}
            onclick={() => copy(text)}
            data-do="relative"
          />
        {/if}
        {#if doc.root}
          <ActionRow
            icon={FolderOpen}
            label={t('file.pop.reveal')}
            onclick={() => away('explorer')}
            data-do="explorer"
          />
          {#each APPS.filter((app) => installed.includes(app.target)) as app (app.target)}
            <ActionRow
              icon={ExternalLink}
              label={t('file.pop.openIn', { app: app.name })}
              onclick={() => away(app.target)}
              data-do={app.target}
            />
          {/each}
          {#if defaultApp}
            <ActionRow
              icon={ExternalLink}
              label={t('file.pop.openDefault')}
              onclick={() => away('default')}
              data-do="default"
            />
          {/if}
          {#if !doc.isDirty}
            <ActionRow icon={RotateCcw} label={t('file.pop.reload')} onclick={reload} data-do="reload" />
          {/if}
        {/if}
      </div>
    {/if}
  </Popover.Content>
</Popover.Root>
