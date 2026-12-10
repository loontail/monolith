// The room macOS's traffic lights take at the window's left: tauri.macos.conf.json puts the first
// at x 20, and three buttons 14 px wide end at 80 (macOS 26 sets them 23 apart; 74 on older
// systems, 20 apart), then a gap as wide as the one between the side bar's toggle and the tabs. The
// title bar's head leaves it before that toggle (TitleBar), open or folded.
export const TRAFFIC_LIGHTS_ROOM = 'pl-traffic-lights';
