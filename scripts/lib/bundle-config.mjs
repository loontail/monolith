// The bundle config `pnpm build` passes to `tauri build` (scripts/build.mjs), relative to
// apps/desktop.

/**
 * @param {string} platform `process.platform`
 * @returns {string}
 */
export function bundleConfig(platform) {
  if (platform === 'win32') return 'src-tauri/tauri.bundle.conf.json';
  if (platform === 'darwin') return 'src-tauri/tauri.bundle.macos.conf.json';
  throw new Error(`no release bundle is set up for ${platform}`);
}
