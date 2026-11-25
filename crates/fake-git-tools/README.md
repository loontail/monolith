# fake-git-tools

Dev-only stand-ins for the programs beside git that sign in. No test and no development run uses the real ones, the Windows Credential Manager, `~/.ssh` or `~/.gitconfig`. They are never shipped.

| Program | Stands in for |
|---|---|
| `fake-gcm` | Git Credential Manager 2.6.1: `get`, `store`, `erase` over stdin, `github list`, `github login`, `github logout`, `--version` |

Everything is kept in one JSON file, named by `FAKE_GIT_TOOLS_STORE`; without it a run keeps nothing and finds nothing.

As the real one, `fake-gcm`

- keeps sign-ins apart by namespace: `GCM_NAMESPACE`, else `credential.<url>.namespace` and `credential.namespace` of the settings git runs it with, else `git`;
- finds a sign-in by protocol, host (with its port) and, when one is asked for, the user name;
- never asks with `GCM_INTERACTIVE=never` or `credential.interactive=false`: it ends with 1 and "Cannot prompt because user interactivity has been disabled.";
- lists GitHub accounts by their names only.

Where it would open a window or the browser it takes `FAKE_GCM_ANSWER=<user>:<password>`; without that the user closed it, and it ends with 1.

The development app uses them with `MONOLITH_DEV_GIT_TOOLS=target\debug` through `scripts/clean-env.ps1` (debug builds only). Its git then reads no settings of the user's either: the global ones are `<MONOLITH_HOME>\dev-gitconfig`.

```powershell
cargo build -p fake-git-tools
cargo test -p fake-git-tools
```
