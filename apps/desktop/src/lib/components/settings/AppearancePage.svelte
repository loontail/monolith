<script lang="ts">
  // Settings, Appearance: the theme, the text size and the code font. All apply at once, everywhere
  // (theme.svelte.ts). The code fonts are the ones this computer has, each in its own face; a chosen
  // one that is gone stays listed and says what is used.
  import { CardList, ChoiceTiles } from '@monolith/design-system';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { settings } from '$lib/stores';
  import {
    CODE_FONTS,
    codeFamily,
    codeFontName,
    DEFAULT_CODE_FONT,
    installedFonts,
    TEXT_SIZES,
    THEMES,
    type TextSize,
    type Theme,
    type ThemeSetting,
  } from '@monolith/design-system/theme';
  import SettingChoice from './SettingChoice.svelte';
  import SettingsPage from './SettingsPage.svelte';

  const t = i18n.t;
  const THEME_WORDS: Readonly<Record<ThemeSetting, MessageKey>> = {
    dark: 'settings.look.theme.dark',
    light: 'settings.look.theme.light',
    system: 'settings.look.theme.system',
  };
  const SIZE_WORDS: Readonly<Record<TextSize, MessageKey>> = {
    small: 'settings.look.size.small',
    normal: 'settings.look.size.normal',
    large: 'settings.look.size.large',
  };

  const installed = installedFonts();
  let gone = $derived(!installed.includes(settings.codeFont));
  let fonts = $derived(CODE_FONTS.filter((font) => installed.includes(font) || font === settings.codeFont));
  let reason = $derived(settings.failed.get('ui.theme'));
</script>

<!-- The pictures are drawn with the themes' own tokens, whatever the window's theme is: the app as it
     stands, a frame (its row at the top, the side bar at the left) and the row of rounded islands set
     into it, a view's and the right panel's with the frame between them, and in the row over them the
     tab on screen, a plate of the islands' tone joined to none. The theme stands on a box of its
     own: a theme's element takes the ground for its surface. -->
{#snippet picture(theme: Theme)}
  <span class="block h-full" data-theme={theme}>
    <span class="relative flex h-full gap-0.5 surface-frame pt-3 pr-1 pb-1 pl-[26%]">
      <span class="absolute top-0 left-[26%] flex h-3 w-[18%] items-center">
        <span class="h-1.5 w-full rounded-2xs surface-sheet"></span>
      </span>
      <span class="flex-1 rounded-2xs surface-sheet" data-picture-sheet></span>
      <span class="w-[24%] rounded-2xs surface-sheet" data-picture-sheet></span>
    </span>
  </span>
{/snippet}
{#snippet dark()}{@render picture('dark')}{/snippet}
{#snippet light()}{@render picture('light')}{/snippet}
{#snippet system()}
  <span class="relative block h-full">
    {@render picture('dark')}
    <span class="absolute inset-0 [clip-path:polygon(74%_0,100%_0,100%_100%,55.1%_100%)]" data-theme="light">
      {@render picture('light')}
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
