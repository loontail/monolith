<script lang="ts">
  // Settings, Appearance: the theme, the palette the dark theme is drawn in, the text size and
  // the code font. All apply at once, everywhere (theme.svelte.ts). The code fonts are the ones this
  // computer has, each in its own face; a chosen one that is gone stays listed and says what is used.
  import { CardList, ChoiceTiles } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { settings } from '$lib/stores';
  import {
    CODE_FONTS,
    codeFamily,
    codeFontName,
    DARK_PALETTES,
    DEFAULT_CODE_FONT,
    installedFonts,
    TEXT_SIZES,
    THEMES,
    type DarkPalette,
    type TextSize,
    type Theme,
    type ThemeSetting,
  } from '$lib/theme.svelte';
  import SettingChoice from './SettingChoice.svelte';
  import SettingsPage from './SettingsPage.svelte';

  const t = i18n.t;
  const THEME_WORDS: Readonly<Record<ThemeSetting, MessageKey>> = {
    dark: 'settings.look.theme.dark',
    light: 'settings.look.theme.light',
    system: 'settings.look.theme.system',
  };
  const PALETTE_WORDS: Readonly<Record<DarkPalette, MessageKey>> = {
    zinc: 'settings.look.palette.zinc',
    ember: 'settings.look.palette.ember',
    midnight: 'settings.look.palette.midnight',
    dusk: 'settings.look.palette.dusk',
    pine: 'settings.look.palette.pine',
    indigo: 'settings.look.palette.indigo',
    contrast: 'settings.look.palette.contrast',
  };
  const SIZE_WORDS: Readonly<Record<TextSize, MessageKey>> = {
    small: 'settings.look.size.small',
    normal: 'settings.look.size.normal',
    large: 'settings.look.size.large',
  };
  /** The lines of text a palette's picture draws in its card, each beside a graph line's colour. */
  const LINES = ['w-3/5', 'w-2/5', 'w-1/2'] as const;

  const installed = installedFonts();
  let gone = $derived(!installed.includes(settings.codeFont));
  let fonts = $derived(CODE_FONTS.filter((font) => installed.includes(font) || font === settings.codeFont));
  let reason = $derived(settings.failed.get('ui.theme'));
  let paletteReason = $derived(settings.failed.get('ui.darkPalette'));
</script>

<!-- The pictures are drawn with the themes' own tokens, whatever the window's theme is; Black's in
     the palette chosen for it. Only Black's side bar has an edge, as drawn: Fog's and System's strips
     meet without one. -->
{#snippet picture(theme: Theme, edge: boolean)}
  <span
    class="flex h-full"
    data-theme={theme}
    data-palette={theme === 'dark' ? settings.darkPalette : undefined}
  >
    <span class={['w-[30%] surface-side', edge && 'border-r border-line']}></span>
    <span class="flex-1 surface-ground"></span>
  </span>
{/snippet}
{#snippet dark()}{@render picture('dark', true)}{/snippet}
{#snippet light()}{@render picture('light', false)}{/snippet}
{#snippet system()}
  <span class="relative block h-full">
    {@render picture('dark', false)}
    <span
      class="absolute inset-0 surface-ground [clip-path:polygon(74%_0,100%_0,100%_100%,55.1%_100%)]"
      data-theme="light"
    ></span>
  </span>
{/snippet}

<!-- A palette in small: the side bar with its chosen row, the ground, a card with lines of text
     beside the graph's first colours, and the primary button. -->
{#snippet palettePicture(palette: DarkPalette)}
  <span class="flex h-full" data-theme="dark" data-palette={palette}>
    <span class="grid w-[30%] content-start gap-1.5 border-r border-line surface-side px-1.5 pt-2">
      <span class="block h-2.5 rounded-xs bg-selected"></span>
      <span class="ml-1 block h-1 w-3/5 rounded-xs bg-faint"></span>
      <span class="ml-1 block h-1 w-2/5 rounded-xs bg-faint"></span>
    </span>
    <span class="flex flex-1 flex-col gap-2 surface-ground p-2">
      <span class="grid flex-1 content-center gap-1.5 rounded-sm border border-line surface-card px-2">
        {#each LINES as width, lane (lane)}
          <span class="flex items-center gap-1.5">
            <span class="block size-1.5 shrink-0 rounded-xs" style:background-color="var(--lane-{lane})"
            ></span>
            <span class={['block h-1 rounded-xs bg-muted', width]}></span>
          </span>
        {/each}
      </span>
      <span class="block h-2.5 w-8 self-end rounded-xs bg-primary"></span>
    </span>
  </span>
{/snippet}

<SettingsPage title={t('settings.nav.appearance')}>
  <div class="grid gap-2" data-setting-row="theme">
    <ChoiceTiles
      label={t('settings.look.theme')}
      columns={3}
      value={settings.theme}
      items={THEMES.map((theme) => ({
        value: theme,
        label: t(THEME_WORDS[theme]),
        preview: { dark, light, system }[theme],
      }))}
      onchange={(theme) => void settings.set('ui.theme', theme)}
    />
    {#if reason !== undefined}
      <p class="text-label text-error" role="alert">{t('settings.state.notSaved', { reason })}</p>
    {/if}
  </div>
  <section class="grid gap-2" aria-labelledby="settings-palette" data-setting-row="palette">
    <span id="settings-palette" class="flex min-h-5 items-center">{t('settings.look.palette')}</span>
    <ChoiceTiles
      label={t('settings.look.palette')}
      columns={4}
      value={settings.darkPalette}
      items={DARK_PALETTES.map((palette) => ({
        value: palette,
        label: t(PALETTE_WORDS[palette]),
        preview: palettePicture,
      }))}
      onchange={(palette) => void settings.set('ui.darkPalette', palette)}
    />
    {#if paletteReason !== undefined}
      <p class="text-label text-error" role="alert">
        {t('settings.state.notSaved', { reason: paletteReason })}
      </p>
    {/if}
  </section>
  <CardList label={t('settings.look.text')} density="settings" data-settings-group="text">
    <SettingChoice
      setting="ui.textSize"
      row="text-size"
      label={t('settings.look.size')}
      look="segmented"
      items={TEXT_SIZES.map((size) => ({ value: size, label: t(SIZE_WORDS[size]) }))}
    />
    <SettingChoice
      setting="ui.codeFont"
      row="code-font"
      label={t('settings.look.font')}
      detail={gone ? t('settings.look.font.gone', { font: codeFontName(DEFAULT_CODE_FONT) }) : undefined}
      items={fonts.map((font) => ({ value: font, label: codeFontName(font), font: codeFamily(font) }))}
    />
  </CardList>
</SettingsPage>
