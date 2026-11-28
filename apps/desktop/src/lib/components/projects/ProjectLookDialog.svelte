<script lang="ts">
  // How a project looks, from its menu, the head of its list and its page in Settings: its name, a
  // sign or one or two letters of its own, and a colour (or none), each drawn as the project's square
  // would be, and the square on the rail, in a menu and in a row. "Use generated" takes back the
  // letters of its name and the colour of its folder. Nothing is kept before Done; nothing is written
  // into the project's folder.
  import { tick } from 'svelte';
  import { Button, Dialog, Field, GlyphTiles, Input, ProjectMark, Segmented } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import {
    madeLook,
    PROJECT_COLORS,
    PROJECT_GLYPHS,
    projectGlyphOf,
    validLetters,
    type ProjectGlyph,
    type StoredLook,
  } from '$lib/projects/look';
  import { app, projectMeta, projects } from '$lib/stores';

  const t = i18n.t;
  /** As the core has it (projects.rs `MAX_NAME_CHARS`). */
  const MAX_NAME = 80;
  const NO_COLOR = 'none';

  const COLOR_NAMES: readonly MessageKey[] = [
    'project.color.slate',
    'project.color.steel',
    'project.color.blue',
    'project.color.indigo',
    'project.color.plum',
    'project.color.rust',
    'project.color.olive',
    'project.color.green',
    'project.color.sea',
  ];

  let project = $derived(projectMeta.editing ? app.project(projectMeta.editing.id) : undefined);

  let name = $state('');
  let mode = $state<'icon' | 'letters'>('icon');
  let glyph = $state<Exclude<ProjectGlyph, 'initial'>>('map');
  let letters = $state('');
  let color = $state<string | null>(null);
  /** The made look stands: nothing of it was picked. */
  let made = $state(true);
  let nameProblem = $state<string | null>(null);
  let busy = $state(false);
  let nameField = $state<HTMLInputElement | null>(null);

  let generated = $derived(project ? madeLook(project) : null);
  let typed = $derived(letters.trim().toLocaleUpperCase());
  let lettersOk = $derived(typed === '' || validLetters(typed));
  /** What the square shows now. */
  let shown = $derived({
    glyph: mode === 'icon' ? glyph : ('initial' as const),
    letters: typed !== '' && lettersOk ? typed : (generated?.letters ?? '?'),
    color,
  });

  // What the project has when the dialog opens.
  let opened: string | null = null;
  $effect.pre(() => {
    const id = project?.id ?? null;
    if (id === opened) return;
    opened = id;
    if (!project) return;
    const look = projectMeta.look(project);
    const stored = projectMeta.of(project.id).look;
    name = project.name;
    mode = look.glyph === 'initial' ? 'letters' : 'icon';
    glyph = look.glyph === 'initial' ? 'map' : look.glyph;
    letters = stored?.letters ?? '';
    color = look.color;
    made = stored === null;
    nameProblem = null;
    if (projectMeta.editing?.name) void tick().then(() => nameField?.select());
  });

  function changed(): void {
    made = false;
  }

  function useGenerated(): void {
    if (!generated) return;
    mode = 'letters';
    letters = '';
    color = generated.color;
    made = true;
  }

  function close(): void {
    if (busy) return;
    projectMeta.editing = null;
  }

  function checkName(value: string): string | null {
    const trimmed = value.trim();
    if (trimmed === '') return t('settings.projects.name.empty');
    if ([...trimmed].length > MAX_NAME) return t('settings.projects.name.long', { count: MAX_NAME });
    return null;
  }

  async function done(): Promise<void> {
    if (!project || busy) return;
    const id = project.id;
    nameProblem = checkName(name);
    if (nameProblem !== null || !lettersOk) return;
    busy = true;
    try {
      if (name.trim() !== project.name) {
        const refused = await projects.rename(id, name.trim(), true);
        if (refused !== null) {
          nameProblem = t('settings.state.notSaved', { reason: refused });
          return;
        }
      }
      const look: StoredLook | null = made
        ? null
        : {
            glyph: mode === 'icon' ? glyph : 'initial',
            letters: mode === 'letters' && typed !== '' ? typed : null,
            color,
          };
      const stored = projectMeta.of(id).look;
      const same =
        (look === null && stored === null) ||
        (look !== null &&
          stored !== null &&
          look.glyph === stored.glyph &&
          look.letters === stored.letters &&
          look.color === stored.color);
      if (!same && !(await projectMeta.setLook(id, look))) return;
      projectMeta.editing = null;
    } finally {
      busy = false;
    }
  }

  let glyphs = $derived(
    PROJECT_GLYPHS.filter((g) => g !== 'initial').map((value) => ({
      value,
      label: t(`project.glyph.${value}` as MessageKey),
    })),
  );
  let colors = $derived([
    { value: NO_COLOR, label: t('project.color.none') },
    ...PROJECT_COLORS.map((value, i) => ({ value, label: t(COLOR_NAMES[i] ?? 'project.color.none') })),
  ]);
</script>

<Dialog
  open={project !== undefined}
  title={t('project.look.title')}
  size="sm"
  steady
  {busy}
  onclose={close}
  data-project-look
>
  {#if project}
    <div class="grid gap-4">
      <div class="flex items-end gap-3">
        <ProjectMark glyph={shown.glyph} letters={shown.letters} color={shown.color} size={40} />
        <Field label={t('project.look.name')} error={nameProblem} class="min-w-0 flex-1">
          {#snippet children({ id, describedby, invalid })}
            <Input
              {id}
              bind:ref={nameField}
              bind:value={name}
              aria-describedby={describedby}
              {invalid}
              maxlength={MAX_NAME + 20}
              spellcheck={false}
              oninput={() => (nameProblem = null)}
              onkeydown={(e) => e.key === 'Enter' && void done()}
              data-project-look-name
            />
          {/snippet}
        </Field>
      </div>

      <Segmented
        label={t('project.look.kind')}
        value={mode}
        items={[
          { value: 'icon', label: t('project.look.icon') },
          { value: 'letters', label: t('project.look.letters') },
        ]}
        onchange={(next) => {
          mode = next;
          changed();
        }}
        class="justify-self-start"
      />

      {#if mode === 'icon'}
        <GlyphTiles
          label={t('project.look.icon')}
          items={glyphs}
          value={glyph}
          onchange={(next) => {
            glyph = projectGlyphOf(next) === 'initial' ? glyph : (next as typeof glyph);
            changed();
          }}
        >
          {#snippet mark(value)}
            <ProjectMark glyph={value} letters={shown.letters} {color} size={24} />
          {/snippet}
        </GlyphTiles>
      {:else}
        <Field
          label={t('project.look.letters')}
          hint={t('project.look.lettersHint', { letters: generated?.letters ?? '' })}
          error={lettersOk ? null : t('project.look.lettersBad')}
        >
          {#snippet children({ id, describedby, invalid })}
            <Input
              {id}
              bind:value={letters}
              aria-describedby={describedby}
              {invalid}
              maxlength={2}
              placeholder={generated?.letters ?? ''}
              spellcheck={false}
              oninput={changed}
              class="w-20"
              data-project-look-letters
            />
          {/snippet}
        </Field>
      {/if}

      <div class="grid gap-2">
        <span class="text-label text-muted" id="project-look-color">{t('project.look.color')}</span>
        <GlyphTiles
          label={t('project.look.color')}
          items={colors}
          value={color ?? NO_COLOR}
          onchange={(next) => {
            color = next === NO_COLOR ? null : next;
            changed();
          }}
          class="grid-cols-10"
        >
          {#snippet mark(value)}
            {#if value === NO_COLOR}
              <!-- No colour: the neutral ground crossed out, so it never reads as the first colour. -->
              <span class="relative grid" data-project-color-none>
                <span class="block size-6 border border-line-strong bg-selected" style:border-radius="7px"
                ></span>
                <svg
                  class="pointer-events-none absolute inset-0 text-muted"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <line
                    x1="4"
                    y1="20"
                    x2="20"
                    y2="4"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  />
                </svg>
              </span>
            {:else}
              <ProjectMark glyph={shown.glyph} letters={shown.letters} color={value} size={24} />
            {/if}
          {/snippet}
        </GlyphTiles>
      </div>

      <div class="flex items-center gap-3 rounded-md surface-side px-3 py-2.5" data-project-look-preview>
        <ProjectMark glyph={shown.glyph} letters={shown.letters} color={shown.color} size={32} />
        <ProjectMark glyph={shown.glyph} letters={shown.letters} color={shown.color} size={20} />
        <ProjectMark glyph={shown.glyph} letters={shown.letters} color={shown.color} size={16} />
        <span class="ml-auto text-caption text-faint">{t('project.look.where')}</span>
      </div>
    </div>
  {/if}
  {#snippet actions()}
    <Button
      variant="ghost"
      disabled={made || busy}
      onclick={useGenerated}
      class="mr-auto"
      data-project-look-made
    >
      {t('project.look.generated')}
    </Button>
    <Button variant="ghost" data-safe disabled={busy} onclick={close}>{t('ui.cancel')}</Button>
    <Button variant="primary" {busy} onclick={() => void done()}>{t('project.look.done')}</Button>
  {/snippet}
</Dialog>
