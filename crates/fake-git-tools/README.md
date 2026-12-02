# fake-git-tools

Dev-only stand-ins for the programs beside git that sign in, connect and sign, and for the Git hosts' interfaces. No test and no development run uses the real ones, the Windows Credential Manager, `~/.ssh` or `~/.gitconfig`. They are never shipped.

| Program | Stands in for |
|---|---|
| `fake-gcm` | Git Credential Manager 2.6.1: `get`, `store`, `erase` over stdin, `github list`, `github login`, `github logout`, `--version` |
| `fake-gh` | GitHub CLI: `auth login --web` (prints a one-time code and its page), `auth status`, `auth switch`, `auth logout`, `auth git-credential`, `api` |
| `fake-glab` | GitLab CLI: the same, one sign-in per host |
| `fake-ssh` | OpenSSH's `ssh`: `-G`, and a connection that checks `$HOME/.ssh/known_hosts`, may want a key's passphrase through `SSH_ASKPASS` (in batch mode `-v` says the host accepts the key) and greets as GitHub does |
| `fake-ssh-keyscan` | `ssh-keyscan`: a host's key (from the store, else a fixed one made from its name); `*.invalid` cannot be reached |
| `fake-gpg` | GnuPG: `--list-secret-keys --with-colons` and `-bsau` |
| `fake-askpass` | the window that asks an SSH passphrase |
| `fake-git-host` | the hosts' interfaces, and git's reading of a repository (an empty one, over smart HTTP, for a basic pair): an HTTPS server on 127.0.0.1 with its own test CA; who a sign-in is, two open pull requests per repository in each host's shape (`pulls.rs`), the owners a new repository may have, and the OAuth token endpoints of Monolith's browser sign-in (`oauth.rs`; `authorize_target` is where a host's page sends the browser). It makes no repository: what git would push to is no stand-in |

The library holds the same HTTPS fixture for tests (`host::HostFixture`) and the store.

## The store

Everything is kept in one JSON file, named by `FAKE_GIT_TOOLS_STORE`; without it a run keeps nothing and finds nothing. A file of another shape counts as empty. It holds:

- `credentials`: the manager's sign-ins, by namespace, protocol, host, path and user name;
- `gh`, `glab`: what the command lines keep in the key store (gh: per host and login, plus the slot the last sign-in of any folder fills; glab: one per host) and in each config folder;
- `answer`: what the user does in a window or the browser, `<user>:<password>`; a password `*` is a new token for that user (`fake-<user>-<n>`, or `fakeoauth-<user>-<n>` for GitLab's browser sign-in, which may read repositories only);
- `host_keys`, `gpg`, `locked`: the hosts' SSH keys, the GPG secret keys in colon form, the GPG keys that cannot sign.

## The stand-ins as the real ones

- `fake-gcm` keeps sign-ins apart by namespace (`GCM_NAMESPACE`, else `credential.<url>.namespace` and `credential.namespace` of git's settings, else `git`), finds one by protocol, host (with its port), path and, when one is asked for, the user name, keeps GitLab's browser sign-in itself under `oauth2`, and never asks with `GCM_INTERACTIVE=never` or `credential.interactive=false` ("Cannot prompt because user interactivity has been disabled.", exit 1).
- `fake-gh` keys its tokens by host and login, not by folder: two folders with one login share it, and a sign-out takes it from both. A folder that knows no host is answered by `auth git-credential` with the token the last sign-in left.
- `fake-git-host` knows every token the stand-ins handed out: `fake-sam-1` is the account `sam` on every kind of host. `fakeapi-sam-1` is a Bitbucket Cloud API token: taken only as a basic pair with an e-mail, never as a bearer.

Knobs for tests (the environment of the run; a development run reads `answer` from the store): `FAKE_GCM_ANSWER`, `FAKE_GCM_WAIT_MS` (how long the user takes), `FAKE_GCM_BROWSER=<file>` (a browser that outlives the sign-in writes `<file>.started` at once and the file a moment later), `FAKE_GCM_QUIET_FAIL=1` (a look that asks nobody fails as a renewal over the network would), `FAKE_GH_LOGIN`, `FAKE_GLAB_LOGIN`, `FAKE_CLI_WAIT_MS`, `FAKE_GH_PLAIN_TEXT=1`, `FAKE_SSH_DENY=1`, `FAKE_SSH_PASSPHRASE` (the key of `-i` wants it), `FAKE_ASKPASS_ANSWER`, `FAKE_ASKPASS_LOG`, `FAKE_OAUTH_LOGIN` (the account that authorizes Monolith's app), `FAKE_OAUTH_DENY=1` (the user says no on the host's page).

The development app uses them with `MONOLITH_DEV_GIT_TOOLS=target/debug` through `node scripts/clean-env.mjs` (debug builds only). Its git then reads no settings of the user's either (the global ones are `<MONOLITH_HOME>\dev-gitconfig`, the home folder of its SSH tools `<MONOLITH_HOME>\dev-home`), and it asks the hosts through `fake-git-host`.

```powershell
cargo build -p fake-git-tools
cargo test -p fake-git-tools
```
