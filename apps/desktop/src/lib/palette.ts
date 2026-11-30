// The tokens of styles/tokens.css that JavaScript needs, for Fog and each dark palette: xterm.js and
// the log viewer take values, not CSS variables, and the tests check contrast on them.
// `palette.test.ts` compares this copy with the stylesheet, so neither can change alone. Also the
// arithmetic of contrast and of OKLCH.

import type { ITheme } from '@xterm/xterm';
import type { Palette, TextSize } from './theme.svelte';

/** The tokens of one palette, by the name of their CSS variable; alpha ones as `rgb(r g b / n%)`. */
export interface Tokens {
  readonly ground: string;
  readonly side: string;
  readonly card: string;
  readonly control: string;
  readonly 'control-edge': string;
  readonly detail: string;
  readonly 'selected-ground': string;
  readonly 'selected-side': string;
  readonly hover: string;
  readonly pressed: string;
  readonly line: string;
  readonly 'line-strong': string;
  readonly edge: string;
  readonly focus: string;
  readonly fg: string;
  readonly 'fg-nav': string;
  readonly 'fg-muted': string;
  readonly 'fg-faint': string;
  readonly 'fg-disabled': string;
  readonly 'fill-disabled': string;
  readonly 'edge-disabled': string;
  readonly primary: string;
  readonly 'primary-hover': string;
  readonly 'on-primary': string;
  readonly 'attention-text': string;
  readonly 'attention-fill': string;
  readonly 'edge-attention': string;
  readonly 'attention-soft': string;
  readonly 'attention-soft-strong': string;
  readonly 'ok-text': string;
  readonly 'ok-fill': string;
  readonly 'edge-ok': string;
  readonly 'ok-soft': string;
  readonly 'error-text': string;
  readonly 'error-fill': string;
  readonly 'error-soft': string;
  readonly 'info-text': string;
  readonly 'info-fill': string;
  readonly 'info-soft': string;
  readonly 'change-mod': string;
  readonly 'change-add': string;
  readonly 'change-del': string;
  readonly 'diff-add': string;
  readonly 'diff-del': string;
  readonly 'diff-add-strong': string;
  readonly 'diff-del-strong': string;
  readonly thumb: string;
  readonly 'thumb-hover': string;
  readonly 'terminal-selection': string;
  readonly 'terminal-selection-inactive': string;
  readonly 'syn-keyword': string;
  readonly 'syn-string': string;
  readonly 'syn-number': string;
  readonly 'syn-comment': string;
  readonly 'editor-selection': string;
  readonly 'blame-heat': string;
}

export const TOKENS: Readonly<Record<Palette, Tokens>> = {
  zinc: {
    ground: '#1b1b1b',
    side: '#121212',
    card: '#232323',
    control: '#313131',
    'control-edge': 'transparent',
    detail: '#282828',
    'selected-ground': '#343434',
    'selected-side': '#2b2b2b',
    hover: 'rgb(255 255 255 / 6%)',
    pressed: 'rgb(255 255 255 / 10%)',
    line: '#343434',
    'line-strong': '#424242',
    edge: '#555555',
    focus: '#a8a8a8',
    fg: '#f4f4f4',
    'fg-nav': '#dadada',
    'fg-muted': '#b9b9b9',
    'fg-faint': '#9e9e9e',
    'fg-disabled': '#6b6b6b',
    'fill-disabled': '#2d2d2d',
    'edge-disabled': 'transparent',
    primary: '#ededed',
    'primary-hover': '#d1d1d1',
    'on-primary': '#141414',
    'attention-text': '#f5b650',
    'attention-fill': '#f5ae39',
    'edge-attention': 'transparent',
    'attention-soft': '#3d3427',
    'attention-soft-strong': '#4c3f29',
    'ok-text': '#63d08f',
    'ok-fill': '#59bb81',
    'edge-ok': 'transparent',
    'ok-soft': '#263a30',
    'error-text': '#f9837c',
    'error-fill': '#e57972',
    'error-soft': '#3e2c2c',
    'info-text': '#76b6f8',
    'info-fill': '#6aa4df',
    'info-soft': '#283441',
    'change-mod': '#76b6f8',
    'change-add': '#63d08f',
    'change-del': '#f9837c',
    'diff-add': '#173427',
    'diff-del': '#3c2223',
    'diff-add-strong': '#26533c',
    'diff-del-strong': '#623535',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'terminal-selection': 'rgb(255 255 255 / 20%)',
    'terminal-selection-inactive': 'rgb(255 255 255 / 12%)',
    'syn-keyword': '#c7aaff',
    'syn-string': '#93d9b1',
    'syn-number': '#efc37d',
    'syn-comment': '#9e9e9e',
    'editor-selection': 'rgb(255 255 255 / 10%)',
    'blame-heat': '#5b9dff',
  },
  ember: {
    ground: '#1d1b19',
    side: '#151311',
    card: '#252220',
    control: '#35302c',
    'control-edge': 'transparent',
    detail: '#2a2724',
    'selected-ground': '#38332e',
    'selected-side': '#2f2a26',
    hover: 'rgb(255 240 225 / 6%)',
    pressed: 'rgb(255 240 225 / 10%)',
    line: '#37332f',
    'line-strong': '#48413c',
    edge: '#5c544c',
    focus: '#b2a99e',
    fg: '#f6f1ea',
    'fg-nav': '#e0d8ce',
    'fg-muted': '#c3b9ad',
    'fg-faint': '#a89c90',
    'fg-disabled': '#756d64',
    'fill-disabled': '#312d2a',
    'edge-disabled': 'transparent',
    primary: '#f1e8dc',
    'primary-hover': '#dacfc2',
    'on-primary': '#1b1713',
    'attention-text': '#f3b65c',
    'attention-fill': '#f0aa3e',
    'edge-attention': 'transparent',
    'attention-soft': '#3f3221',
    'attention-soft-strong': '#4d3c25',
    'ok-text': '#93d18c',
    'ok-fill': '#84bc7e',
    'edge-ok': 'transparent',
    'ok-soft': '#283629',
    'error-text': '#f58d7e',
    'error-fill': '#e18274',
    'error-soft': '#422a26',
    'info-text': '#8fb8ea',
    'info-fill': '#81a6d3',
    'info-soft': '#2b3340',
    'change-mod': '#8fb8ea',
    'change-add': '#93d18c',
    'change-del': '#f58d7e',
    'diff-add': '#1f3322',
    'diff-del': '#3f2322',
    'diff-add-strong': '#365337',
    'diff-del-strong': '#633834',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'terminal-selection': 'rgb(255 255 255 / 20%)',
    'terminal-selection-inactive': 'rgb(255 255 255 / 12%)',
    'syn-keyword': '#e8a8c6',
    'syn-string': '#bcd793',
    'syn-number': '#f2c07b',
    'syn-comment': '#a89c90',
    'editor-selection': 'rgb(255 255 255 / 10%)',
    'blame-heat': '#5b9dff',
  },
  midnight: {
    ground: '#0f1524',
    side: '#0a0f1b',
    card: '#161e30',
    control: '#232d44',
    'control-edge': 'transparent',
    detail: '#1a2337',
    'selected-ground': '#26324b',
    'selected-side': '#1f2a42',
    hover: 'rgb(190 210 255 / 7%)',
    pressed: 'rgb(190 210 255 / 11%)',
    line: '#243049',
    'line-strong': '#313f59',
    edge: '#42526f',
    focus: '#9eafcf',
    fg: '#eef3fc',
    'fg-nav': '#d1dbec',
    'fg-muted': '#aebcd4',
    'fg-faint': '#8f9eb9',
    'fg-disabled': '#5f6c87',
    'fill-disabled': '#222b40',
    'edge-disabled': 'transparent',
    primary: '#9cc1ff',
    'primary-hover': '#b8d2ff',
    'on-primary': '#0a1326',
    'attention-text': '#f5be5f',
    'attention-fill': '#f2ae3d',
    'edge-attention': 'transparent',
    'attention-soft': '#33301f',
    'attention-soft-strong': '#433b24',
    'ok-text': '#62d6a4',
    'ok-fill': '#58c194',
    'edge-ok': 'transparent',
    'ok-soft': '#123332',
    'error-text': '#ff9090',
    'error-fill': '#eb8484',
    'error-soft': '#3a2232',
    'info-text': '#80c6ff',
    'info-fill': '#73b2e6',
    'info-soft': '#173252',
    'change-mod': '#80c6ff',
    'change-add': '#62d6a4',
    'change-del': '#ff9090',
    'diff-add': '#0f3330',
    'diff-del': '#3a1d2a',
    'diff-add-strong': '#205447',
    'diff-del-strong': '#61343e',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'terminal-selection': 'rgb(255 255 255 / 20%)',
    'terminal-selection-inactive': 'rgb(255 255 255 / 12%)',
    'syn-keyword': '#c6aaff',
    'syn-string': '#90dec2',
    'syn-number': '#f3c481',
    'syn-comment': '#8f9eb9',
    'editor-selection': 'rgb(255 255 255 / 10%)',
    'blame-heat': '#5b9dff',
  },
  dusk: {
    ground: '#262a30',
    side: '#1f2227',
    card: '#2d3138',
    control: '#383d45',
    'control-edge': 'transparent',
    detail: '#32363d',
    'selected-ground': '#3e444d',
    'selected-side': '#363b43',
    hover: 'rgb(255 255 255 / 5%)',
    pressed: 'rgb(255 255 255 / 9%)',
    line: '#3c4149',
    'line-strong': '#484e56',
    edge: '#5b626a',
    focus: '#b0b7c0',
    fg: '#e6ecf2',
    'fg-nav': '#cdd3da',
    'fg-muted': '#c6cdd5',
    'fg-faint': '#aab2bb',
    'fg-disabled': '#767d86',
    'fill-disabled': '#373b43',
    'edge-disabled': 'transparent',
    primary: '#d6dce3',
    'primary-hover': '#c0c7cf',
    'on-primary': '#1c1f23',
    'attention-text': '#e8b868',
    'attention-fill': '#d79c38',
    'edge-attention': 'transparent',
    'attention-soft': '#423c30',
    'attention-soft-strong': '#4d4433',
    'ok-text': '#86ce9f',
    'ok-fill': '#79b98f',
    'edge-ok': 'transparent',
    'ok-soft': '#2f4039',
    'error-text': '#f39c95',
    'error-fill': '#e09089',
    'error-soft': '#45353a',
    'info-text': '#8ebde9',
    'info-fill': '#80aad2',
    'info-soft': '#323e4c',
    'change-mod': '#8ebde9',
    'change-add': '#86ce9f',
    'change-del': '#f39c95',
    'diff-add': '#28392f',
    'diff-del': '#442b34',
    'diff-add-strong': '#3b5745',
    'diff-del-strong': '#654347',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'terminal-selection': 'rgb(255 255 255 / 20%)',
    'terminal-selection-inactive': 'rgb(255 255 255 / 12%)',
    'syn-keyword': '#c4aef0',
    'syn-string': '#a4d4b8',
    'syn-number': '#e6c48e',
    'syn-comment': '#aab2bb',
    'editor-selection': 'rgb(255 255 255 / 10%)',
    'blame-heat': '#5b9dff',
  },
  pine: {
    ground: '#121a19',
    side: '#0c1312',
    card: '#192321',
    control: '#26332f',
    'control-edge': 'transparent',
    detail: '#1d2826',
    'selected-ground': '#283633',
    'selected-side': '#22302c',
    hover: 'rgb(215 255 240 / 6%)',
    pressed: 'rgb(215 255 240 / 10%)',
    line: '#273633',
    'line-strong': '#334440',
    edge: '#455754',
    focus: '#9db3ad',
    fg: '#ecf5f2',
    'fg-nav': '#d1dfda',
    'fg-muted': '#aec1bb',
    'fg-faint': '#90a59f',
    'fg-disabled': '#5e706a',
    'fill-disabled': '#232f2c',
    'edge-disabled': 'transparent',
    primary: '#8ee0c6',
    'primary-hover': '#aaebd6',
    'on-primary': '#071a14',
    'attention-text': '#f3bc60',
    'attention-fill': '#f0ac3d',
    'edge-attention': 'transparent',
    'attention-soft': '#33321f',
    'attention-soft-strong': '#433e25',
    'ok-text': '#8ad98a',
    'ok-fill': '#7cc37c',
    'edge-ok': 'transparent',
    'ok-soft': '#1f3a26',
    'error-text': '#fb8f86',
    'error-fill': '#e7847b',
    'error-soft': '#3d2a29',
    'info-text': '#7fc2f5',
    'info-fill': '#72afdd',
    'info-soft': '#1c3443',
    'change-mod': '#7fc2f5',
    'change-add': '#8ad98a',
    'change-del': '#fb8f86',
    'diff-add': '#16382a',
    'diff-del': '#3a2224',
    'diff-add-strong': '#2d583d',
    'diff-del-strong': '#613838',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'terminal-selection': 'rgb(255 255 255 / 20%)',
    'terminal-selection-inactive': 'rgb(255 255 255 / 12%)',
    'syn-keyword': '#bcb2ff',
    'syn-string': '#a8e0a2',
    'syn-number': '#f1c47c',
    'syn-comment': '#90a59f',
    'editor-selection': 'rgb(255 255 255 / 10%)',
    'blame-heat': '#5b9dff',
  },
  indigo: {
    ground: '#17151f',
    side: '#100e17',
    card: '#1f1c2a',
    control: '#2e2a3c',
    'control-edge': 'transparent',
    detail: '#231f30',
    'selected-ground': '#302b41',
    'selected-side': '#282338',
    hover: 'rgb(235 225 255 / 6%)',
    pressed: 'rgb(235 225 255 / 10%)',
    line: '#322e42',
    'line-strong': '#423c56',
    edge: '#554e6b',
    focus: '#a8a1c0',
    fg: '#f3f1f9',
    'fg-nav': '#dad6e8',
    'fg-muted': '#bcb6ce',
    'fg-faint': '#9e97b2',
    'fg-disabled': '#69627f',
    'fill-disabled': '#2a263b',
    'edge-disabled': 'transparent',
    primary: '#c6b8ff',
    'primary-hover': '#d8ceff',
    'on-primary': '#160f2c',
    'attention-text': '#f6bd65',
    'attention-fill': '#f2ae3f',
    'edge-attention': 'transparent',
    'attention-soft': '#382f2c',
    'attention-soft-strong': '#473a2e',
    'ok-text': '#70d69d',
    'ok-fill': '#65c18d',
    'edge-ok': 'transparent',
    'ok-soft': '#213431',
    'error-text': '#ff8d9e',
    'error-fill': '#eb8291',
    'error-soft': '#3e2433',
    'info-text': '#8dbaff',
    'info-fill': '#7fa7e6',
    'info-soft': '#272e4a',
    'change-mod': '#8dbaff',
    'change-add': '#70d69d',
    'change-del': '#ff8d9e',
    'diff-add': '#17332b',
    'diff-del': '#3e1f2e',
    'diff-add-strong': '#295442',
    'diff-del-strong': '#653544',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'terminal-selection': 'rgb(255 255 255 / 20%)',
    'terminal-selection-inactive': 'rgb(255 255 255 / 12%)',
    'syn-keyword': '#f2a8da',
    'syn-string': '#a1e1c2',
    'syn-number': '#f4c581',
    'syn-comment': '#9e97b2',
    'editor-selection': 'rgb(255 255 255 / 10%)',
    'blame-heat': '#5b9dff',
  },
  contrast: {
    ground: '#0b0b0c',
    side: '#000000',
    card: '#141416',
    control: '#232427',
    'control-edge': 'transparent',
    detail: '#1a1a1d',
    'selected-ground': '#2d2e32',
    'selected-side': '#27282c',
    hover: 'rgb(255 255 255 / 10%)',
    pressed: 'rgb(255 255 255 / 14%)',
    line: '#3e3f44',
    'line-strong': '#4f5257',
    edge: '#6a6c72',
    focus: '#e9ecf0',
    fg: '#ffffff',
    'fg-nav': '#ffffff',
    'fg-muted': '#e4e6e9',
    'fg-faint': '#c5c8cd',
    'fg-disabled': '#6e7177',
    'fill-disabled': '#222226',
    'edge-disabled': '#6e7177',
    primary: '#ffffff',
    'primary-hover': '#dcdee2',
    'on-primary': '#000000',
    'attention-text': '#ffc561',
    'attention-fill': '#ffb938',
    'edge-attention': 'transparent',
    'attention-soft': '#3a2c12',
    'attention-soft-strong': '#4a3714',
    'ok-text': '#72eaa4',
    'ok-fill': '#67d394',
    'edge-ok': 'transparent',
    'ok-soft': '#0f3020',
    'error-text': '#ff9c93',
    'error-fill': '#eb9087',
    'error-soft': '#3d1716',
    'info-text': '#8fcaff',
    'info-fill': '#81b6e6',
    'info-soft': '#0f2a45',
    'change-mod': '#8fcaff',
    'change-add': '#72eaa4',
    'change-del': '#ff9c93',
    'diff-add': '#0d3221',
    'diff-del': '#3c1518',
    'diff-add-strong': '#21573b',
    'diff-del-strong': '#633031',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'terminal-selection': 'rgb(255 255 255 / 20%)',
    'terminal-selection-inactive': 'rgb(255 255 255 / 12%)',
    'syn-keyword': '#d9c2ff',
    'syn-string': '#a0f2c6',
    'syn-number': '#ffd48c',
    'syn-comment': '#c5c8cd',
    'editor-selection': 'rgb(255 255 255 / 10%)',
    'blame-heat': '#5b9dff',
  },
  fog: {
    ground: '#f5f7f9',
    side: '#e8ebef',
    card: '#ffffff',
    control: '#dce0e6',
    'control-edge': 'transparent',
    detail: '#eceff2',
    'selected-ground': '#dce2ea',
    'selected-side': '#cdd3dc',
    hover: 'rgb(0 0 0 / 5%)',
    pressed: 'rgb(0 0 0 / 8%)',
    line: '#d2d6dc',
    'line-strong': '#c3c8ce',
    edge: '#a4aab1',
    focus: '#585e67',
    fg: '#15191e',
    'fg-nav': '#2c3137',
    'fg-muted': '#3b424a',
    'fg-faint': '#545a62',
    'fg-disabled': '#848990',
    'fill-disabled': '#dee2e7',
    'edge-disabled': 'transparent',
    primary: '#1d2228',
    'primary-hover': '#33383f',
    'on-primary': '#ffffff',
    'attention-text': '#874c02',
    'attention-fill': '#f5a420',
    'edge-attention': '#b97515',
    'attention-soft': '#fef2e0',
    'attention-soft-strong': '#fde4bc',
    'ok-text': '#166837',
    'ok-fill': '#259f56',
    'edge-ok': '#227c45',
    'ok-soft': '#e0f2e7',
    'error-text': '#ad2724',
    'error-fill': '#c9302d',
    'error-soft': '#f7e2e2',
    'info-text': '#115aae',
    'info-fill': '#2072d5',
    'info-soft': '#e0ebf9',
    'change-mod': '#115aae',
    'change-add': '#166837',
    'change-del': '#ad2724',
    'diff-add': '#cbe5d8',
    'diff-del': '#f0d3d3',
    'diff-add-strong': '#a2d4b8',
    'diff-del-strong': '#ebafad',
    thumb: 'rgb(0 0 0 / 20%)',
    'thumb-hover': 'rgb(0 0 0 / 34%)',
    'terminal-selection': 'rgb(0 0 0 / 12%)',
    'terminal-selection-inactive': 'rgb(0 0 0 / 8%)',
    'syn-keyword': '#6d35c9',
    'syn-string': '#026933',
    'syn-number': '#7f5101',
    'syn-comment': '#545a62',
    'editor-selection': 'rgb(0 0 0 / 11%)',
    'blame-heat': '#0c5fd1',
  },
};

/** The 16 terminal colours: black, red, green, yellow, blue, magenta, cyan, white, then bright. */
export const ANSI: Readonly<Record<Palette, readonly string[]>> = {
  zinc: [
    '#3a3a3a',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#d4d4d4',
    '#8c8c8c',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#f5f5f5',
  ],
  ember: [
    '#3e3933',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#ddd2c6',
    '#948b7f',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#fef3e7',
  ],
  midnight: [
    '#343a46',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#c7d5ee',
    '#808da4',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#f0f5ff',
  ],
  dusk: [
    '#373a3e',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#ced5dd',
    '#939aa1',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#eff6fe',
  ],
  pine: [
    '#333d3a',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#c6d9d3',
    '#7f918b',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#e7faf4',
  ],
  indigo: [
    '#3b3844',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#d6d0e9',
    '#8e889f',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#f6f3fe',
  ],
  contrast: [
    '#393a3c',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#d2d4d7',
    '#8a8c8f',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#f3f5f8',
  ],
  fog: [
    '#14181c',
    '#b02a19',
    '#156b39',
    '#825200',
    '#1f5fa8',
    '#6d35c9',
    '#0f6b64',
    '#48515a',
    '#525c66',
    '#bc2e27',
    '#037439',
    '#8d5901',
    '#0c5fd1',
    '#8441c7',
    '#01716b',
    '#14181c',
  ],
};

/** The lines of the commit graph: blue, orange, aqua, red, violet, green. */
export const LANES: Readonly<Record<Palette, readonly string[]>> = {
  zinc: ['#4895f3', '#de721e', '#05ab96', '#e56660', '#9c7cea', '#58ab45'],
  ember: ['#4895f3', '#de721e', '#05ab96', '#e56660', '#9c7cea', '#58ab45'],
  midnight: ['#4390ee', '#d96d15', '#00a692', '#e0615c', '#9878e5', '#53a640'],
  dusk: ['#5aa3ff', '#ed8031', '#2abaa4', '#f5746d', '#aa8afa', '#66b953'],
  pine: ['#4592f0', '#db701a', '#0aa894', '#e2645e', '#9a7ae8', '#55a842'],
  indigo: ['#4491ee', '#da6e17', '#04a792', '#e1625c', '#9878e6', '#54a741'],
  contrast: ['#519efd', '#e87b2b', '#22b59f', '#f06f69', '#a586f5', '#61b44e'],
  fog: ['#2474cf', '#b45700', '#038777', '#c04442', '#7d5cc7', '#378a21'],
};

/** The grounds of ref pills in each palette, under white text (`--on-ref`, the same in all). */
export const REFS: Readonly<Record<Palette, { head: string; local: string; worktree: string }>> = {
  zinc: { head: '#1762b6', local: '#404040', worktree: '#057558' },
  ember: { head: '#1762b6', local: '#473e34', worktree: '#057558' },
  midnight: { head: '#1762b6', local: '#313c4f', worktree: '#057558' },
  dusk: { head: '#1762b6', local: '#464b52', worktree: '#057558' },
  pine: { head: '#1762b6', local: '#31413c', worktree: '#057558' },
  indigo: { head: '#1762b6', local: '#3e3a4d', worktree: '#057558' },
  contrast: { head: '#1762b6', local: '#353738', worktree: '#057558' },
  fog: { head: '#0961bb', local: '#4d535b', worktree: '#016f53' },
};
export const REF_INK = '#ffffff';

/** The marks of Git hosts in their own colours (`--host-*`): GitHub's is the text's. */
export const HOST_TONES: Readonly<Record<Palette, Readonly<Record<'gitlab' | 'bitbucket', string>>>> = {
  zinc: { gitlab: '#fc6d26', bitbucket: '#2684ff' },
  ember: { gitlab: '#fc6d26', bitbucket: '#2684ff' },
  midnight: { gitlab: '#fc6d26', bitbucket: '#2684ff' },
  dusk: { gitlab: '#fc6d26', bitbucket: '#4090ff' },
  pine: { gitlab: '#fc6d26', bitbucket: '#2684ff' },
  indigo: { gitlab: '#fc6d26', bitbucket: '#2684ff' },
  contrast: { gitlab: '#fc6d26', bitbucket: '#2684ff' },
  fog: { gitlab: '#e24329', bitbucket: '#0052cc' },
};

// ---- The terminal ----

/** A translucent token, `rgb(r g b / n%)`, as xterm.js reads it: `rgba(r, g, b, a)`. */
export function xtermColor(token: string): string {
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([0-9.]+)%\)$/.exec(token);
  if (!m) return token;
  return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${Number(m[4]) / 100})`;
}

/**
 * xterm.js's colours for a palette: the ground of the side surfaces, the text colour as cursor, the
 * terminal's selection and the scroll bars' thumb.
 */
export function terminalTheme(palette: Palette): ITheme {
  const t = TOKENS[palette];
  const a = ANSI[palette] as string[];
  return {
    background: t.side,
    foreground: t.fg,
    cursor: t.fg,
    cursorAccent: t.side,
    selectionBackground: xtermColor(t['terminal-selection']),
    selectionInactiveBackground: xtermColor(t['terminal-selection-inactive']),
    scrollbarSliderBackground: xtermColor(t.thumb),
    scrollbarSliderHoverBackground: xtermColor(t['thumb-hover']),
    scrollbarSliderActiveBackground: xtermColor(t['thumb-hover']),
    black: a[0],
    red: a[1],
    green: a[2],
    yellow: a[3],
    blue: a[4],
    magenta: a[5],
    cyan: a[6],
    white: a[7],
    brightBlack: a[8],
    brightRed: a[9],
    brightGreen: a[10],
    brightYellow: a[11],
    brightBlue: a[12],
    brightMagenta: a[13],
    brightCyan: a[14],
    brightWhite: a[15],
  };
}

/** The size and line of code by text size, in CSS pixels (tokens `--fs-code`, `--lh-code`). */
export function codeMetrics(size: TextSize): { fontSize: number; lineHeight: number } {
  if (size === 'small') return { fontSize: 12, lineHeight: 20 };
  if (size === 'large') return { fontSize: 13.5, lineHeight: 22 };
  return { fontSize: 12.5, lineHeight: 21 };
}

// ---- Contrast (WCAG 2) ----

export type Rgb = readonly [number, number, number];

/** A #rrggbb colour as numbers, or null. */
export function parseHex(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return null;
  return [parseInt(m[1] as string, 16), parseInt(m[2] as string, 16), parseInt(m[3] as string, 16)];
}

export function toHex(rgb: Rgb): string {
  const part = (v: number) =>
    Math.min(255, Math.max(0, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${part(rgb[0])}${part(rgb[1])}${part(rgb[2])}`;
}

/** A channel, 0 to 255, as linear light, 0 to 1. */
function linear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance, 0 (black) to 1 (white). */
export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(linear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two opaque colours, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `a` with `share` (0 to 1) of `b` mixed in: a translucent `b` over `a`, too. */
export function mix(a: Rgb, b: Rgb, share: number): Rgb {
  const at = (i: 0 | 1 | 2) => a[i] + (b[i] - a[i]) * share;
  return [at(0), at(1), at(2)];
}

/** A token over a ground: opaque ones as they are, `rgb(r g b / n%)` composited. */
export function over(token: string, ground: Rgb): Rgb {
  const solid = parseHex(token);
  if (solid) return solid;
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([0-9.]+)%\)$/.exec(token);
  if (!m) throw new Error(`not a token colour: ${token}`);
  return mix(ground, [Number(m[1]), Number(m[2]), Number(m[3])], Number(m[4]) / 100);
}

// ---- OKLCH ----

/** A colour in OKLCH: lightness 0 to 1, chroma, hue in degrees. */
export type Lch = readonly [lightness: number, chroma: number, hue: number];

/** Linear light, 0 to 1, as a channel, 0 to 255. */
const encoded = (v: number): number => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** A colour as it is shown: whole channels, 0 to 255. */
const whole = (rgb: Rgb): Rgb => parseHex(toHex(rgb)) ?? [0, 0, 0];

export function toOklch(rgb: Rgb): Lch {
  const [r, g, b] = rgb.map(linear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lab = [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ] as const;
  return [lab[0], Math.hypot(lab[1], lab[2]), ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360];
}

/** An OKLab colour as linear light; outside sRGB a channel leaves 0 to 1. */
function labLinear(lightness: number, a: number, b: number): Rgb {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/**
 * An OKLCH colour as it is shown, in whole channels: where sRGB has no such colour, its chroma gives
 * way, its lightness and hue stay.
 */
export function fromOklch(lightness: number, chroma: number, hue: number): Rgb {
  const channel = (v: number) => encoded(Math.min(1, Math.max(0, v)));
  const shown = ([r, g, b]: Rgb): Rgb => whole([channel(r), channel(g), channel(b)]);
  const rad = ((((hue % 360) + 360) % 360) * Math.PI) / 180;
  for (let c = chroma; c >= 0; c -= 0.002) {
    const light = labLinear(lightness, c * Math.cos(rad), c * Math.sin(rad));
    if (light.every((v) => v >= -1e-4 && v <= 1 + 1e-4)) return shown(light);
  }
  return shown(labLinear(lightness, 0, 0));
}

/** Black or white, whichever reads better on a ground: on any ground one of the two has 4.5:1. */
export function blackOrWhite(ground: Rgb): Rgb {
  const white: Rgb = [255, 255, 255];
  const black: Rgb = [0, 0, 0];
  return contrast(white, ground) >= contrast(black, ground) ? white : black;
}

const ANSWERS = new Map<string, string>();
/** Enough for a screenful of true-colour output; then it starts over. */
const ANSWERS_MAX = 4096;

/** Remembers an answer: output asks for the same few colours over and over. */
function remembered(key: string, answer: () => string): string {
  const known = ANSWERS.get(key);
  if (known) return known;
  const hex = answer();
  if (ANSWERS.size >= ANSWERS_MAX) ANSWERS.clear();
  ANSWERS.set(key, hex);
  return hex;
}

/** Whether a colour, as it is shown (whole numbers), has 4.5:1 on a ground. */
const reads = (hex: string, ground: Rgb): boolean => contrast(parseHex(hex) ?? ground, ground) >= 4.5;

/**
 * A colour a program asked for, made readable on a ground: mixed towards the text colour `ink`
 * until it has 4.5:1.
 */
export function readable(color: Rgb, ground: Rgb, ink: Rgb): string {
  return remembered(`${color.join()}|${ground.join()}|${ink.join()}`, () => {
    let hex = toHex(color);
    for (let step = 1; step <= 20 && !reads(hex, ground); step++) hex = toHex(mix(color, ink, step / 20));
    return hex;
  });
}

/**
 * The same for text a program asked to be dim: it steps back towards the ground, at most half the
 * way and only as far as 4.5:1 allows.
 */
export function dimmed(color: Rgb, ground: Rgb, ink: Rgb): string {
  return remembered(`dim|${color.join()}|${ground.join()}|${ink.join()}`, () => {
    for (let step = 10; step > 0; step--) {
      const hex = toHex(mix(color, ground, step / 20));
      if (reads(hex, ground)) return hex;
    }
    return readable(color, ground, ink);
  });
}
