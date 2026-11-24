# Browser pane memory (W4-08b, 2026-11-24)

The Accept line "memory with the pane open and closed". One run of the dev app (`tauri dev`, debug core, unbundled UI: the app's own webview is larger than in a release build), WebView2 158.0.4370.33, Windows 11 Pro 10.0.26200, other agents building beside it. Sums over each process tree, private bytes and working set, from `Get-Process`. Each environment also has a crash handler of about 3 MB, not counted.

| State | Process tree | Processes | Private | Working set |
|---|---|---|---|---|
| Pane closed (no browser tab yet) | app core | 1 | 13 MB | 65 MB |
| | the app's own webview | 6 | 449 MB | 477 MB |
| One HTML file with a running animation, shown | `local` | 5 | 250 MB | 343 MB |
| | the app's own webview | 6 | 412 MB | 533 MB |
| Two identities, one page each (the second one shown) | `acct-…` | 5 | 163 MB | 298 MB |
| | `clean` | 5 | 160 MB | 298 MB |
| | the app's own webview | 6 | 402 MB | 554 MB |
| | app core | 1 | 13 MB | 70 MB |
| After closing the app | all of them | 0 | | |

- A closed pane costs nothing: no process starts before the first tab, and the core does not grow.
- An identity in use costs about 160 MB private (W4-08a: 177-188 MB with one tab). A page of 250 MB is the animation's GPU buffers (S8 2.7).
- A local page with web access is one more environment of its own while it is on.
- A hidden tab is paused after 60 s (`TrySuspend`, low memory target). S8 2.7: that mostly frees working set (598 to 449 MB over four tabs), hardly private bytes (306 to 295 MB). It was not measured again.

Method: `Get-CimInstance Win32_Process` (parents and command lines name the tree), then `Get-Process`.
