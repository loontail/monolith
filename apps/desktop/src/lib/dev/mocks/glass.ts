// DEV ONLY: a stand-in for the system's material under the window, for the dev mocks in a browser
// (scripts/ui-snapshot.mjs), which has no material: a wallpaper, blurred as Mica and the side bar's
// material blur the desktop, behind the transparent page, so a capture shows the glass as the window
// will (lib/glass.ts). The app's own window has the real material (src-tauri/src/look.rs); this is
// never there.

/** Two wallpapers, each in a light and a dark version, as a desktop has them. */
const WALLS = {
  dunes: `<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="glass-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:light-dark(#b9cbe6,#2d3a5c)"/><stop offset="0.55" style="stop-color:light-dark(#efc9d0,#b0647a)"/><stop offset="1" style="stop-color:light-dark(#f8dcbc,#f0a86a)"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#glass-sky)"/><circle cx="1180" cy="300" r="150" style="fill:light-dark(#fff3df,#ffd39a)" opacity="0.85"/><path d="M0 640C260 560 470 600 700 660S1180 760 1600 600V1000H0Z" style="fill:light-dark(#dcb3c2,#7a3f5c)"/><path d="M0 760C300 700 560 740 860 800S1300 860 1600 760V1000H0Z" style="fill:light-dark(#c79fb3,#4a2a4a)"/><path d="M0 880C380 830 760 870 1100 910S1460 930 1600 900V1000H0Z" style="fill:light-dark(#ad8aa2,#2a1c33)"/></svg>`,
  lake: `<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="glass-lake" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:light-dark(#d2ebee,#5f9aa6)"/><stop offset="0.5" style="stop-color:light-dark(#9cc6d6,#2f6882)"/><stop offset="1" style="stop-color:light-dark(#5f8fae,#16304a)"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#glass-lake)"/><circle cx="380" cy="260" r="210" style="fill:light-dark(#fff6dc,#f6e3b4)" opacity="0.7"/><path d="M0 560L260 380L520 560L820 300L1120 560L1400 400L1600 520V1000H0Z" style="fill:light-dark(#86afc2,#2f5a6e)"/><path d="M0 700H1600V1000H0Z" style="fill:light-dark(#6a94ad,#183247)"/></svg>`,
} as const;

export type Wall = keyof typeof WALLS;
export const isWall = (name: string): name is Wall => name in WALLS;

/**
 * Puts the stand-in under the page and says the material is there, and that the system lets windows
 * be transparent whatever this computer's own switch says: the window is active from now on, as the
 * user's is while they look at it.
 */
export function standInMaterial(wall: Wall): void {
  const root = document.documentElement;
  document.querySelector('[data-dev-wall]')?.remove();
  const layer = document.createElement('div');
  layer.dataset.devWall = wall;
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, {
    position: 'fixed',
    inset: '-100px',
    zIndex: '-1',
    pointerEvents: 'none',
    filter: 'blur(56px) saturate(1.25)',
  });
  layer.innerHTML = WALLS[wall];
  const picture = layer.firstElementChild;
  if (picture instanceof SVGElement)
    Object.assign(picture.style, { display: 'block', width: '100%', height: '100%' });
  document.body.prepend(layer);
  root.dataset.material = '';
  root.dataset.reduceTransparency = 'false';
  window.dispatchEvent(new Event('focus'));
}
