// The room macOS's traffic lights take at the window's left: tauri.macos.conf.json puts the first
// at x 20, and three buttons 14 px wide end at 80 (macOS 26 sets them 23 apart; 74 on older
// systems, 20 apart), then a gap as wide as the one between the band's toggle and the tabs. Both
// bands that can stand there use it (SideBar, TitleBar), so their first button lines up with the
// other's.
export const TRAFFIC_LIGHTS_ROOM = 'pl-[96px]';
