// Every story: the app's fonts and stylesheet, the toolbar's look (Dusk or Fog, the text size, Windows
// or macOS), the frame round it (./Frame.svelte), the app's dev mocks where a story asks for them
// (./mocks.ts), and the keys' focus ring only where the keys moved the focus, as in the window.

import '../src/fonts';
import './preview.css';
import type { Decorator, Preview } from '@storybook/svelte-vite';
import { followModality } from '$lib/keys/modality';
import { followScrollbars } from '../src/base/scrollbars';
import Frame from './Frame.svelte';
import { putLook, type LookGlobals } from './look';
import { mockLoader } from './mocks';

// The window's own listeners, once for the page.
followModality();
followScrollbars();

const frame: Decorator = (_story, context) => {
  putLook(context.globals as LookGlobals);
  return {
    Component: Frame,
    props: {
      frame: context.parameters.frame ?? 'island',
      pseudo: context.parameters.pseudo,
      tips: context.parameters.tips ?? true,
    },
  };
};

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'The theme: Dusk (dark) or Fog (light)',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'dark', title: 'Dusk' },
          { value: 'light', title: 'Fog' },
        ],
        dynamicTitle: true,
      },
    },
    textSize: {
      description: 'The text size of Settings > Appearance',
      toolbar: {
        title: 'Text',
        icon: 'paragraph',
        items: [
          { value: 'small', title: 'Small text' },
          { value: 'normal', title: 'Normal text' },
          { value: 'large', title: 'Large text' },
        ],
        dynamicTitle: true,
      },
    },
    os: {
      description: 'The platform the window runs on',
      toolbar: {
        title: 'Platform',
        icon: 'browser',
        items: [
          { value: 'windows', title: 'Windows' },
          { value: 'macos', title: 'macOS' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'dark', textSize: 'normal', os: 'windows' },
  decorators: [frame],
  loaders: [mockLoader],
  parameters: {
    layout: 'fullscreen',
    controls: { expanded: true, sort: 'requiredFirst' },
    // The frame is the story's ground: no backgrounds of Storybook's own.
    backgrounds: { disable: true },
    options: {
      storySort: {
        order: [
          'Foundations',
          ['Colours', 'Type', 'Spacing', 'Radii', 'Elevation & glass', 'Motion', 'Icons', 'Scrollbars'],
          'Kit',
          ['Controls', 'Fields', 'Overlays', 'Rows & lists', 'Containers & feedback', 'Data & identity'],
          'App',
          ['Shell', 'Chat', 'Git', 'Files & viewers', 'Settings & accounts'],
        ],
      },
    },
  },
};

export default preview;
