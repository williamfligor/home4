# home4 — personal dotfiles & machine bootstrap

Declarative personal dotfiles + machine setup, managed by [`mise bootstrap`](https://mise.jdx.dev/bootstrap/) — the repo itself is the global mise config.

## Bootstrap

The repo is **public**, and these steps use SSH, so the machine needs an SSH
key registered with GitHub first:

```sh
curl -fsSL https://mise.run | MISE_SELF_UPDATE_MINIMUM_RELEASE_AGE=0s sh   # install mise (skip if present)
MISE_AUTO_ENV=true mise bootstrap --adopt git@github.com:williamfligor/home4.git
```

`mise bootstrap --adopt <repo>` (mise ≥ 2026.9.3):

1. clones this repo into `~/.config/mise` so the repo-root `mise.toml` **is** the global mise config (global settings + `conf.d/` bundles + tasks),
2. runs the full bootstrap (dotfiles → tools → repos → post-tools hook).

**Before you run it on an existing machine:** back up / move aside any existing `~/.config/mise` that isn't a clone of this repo (--adopt refuses to touch it).

`install.sh`:

1. installs mise into `~/.local/bin` (if absent),
2. clones this repo into `~/.config/mise` so the repo-root `mise.toml` **is** the global mise config (global settings + `conf.d/` bundles + tasks),
3. runs `MISE_AUTO_ENV=true mise bootstrap --yes` (dotfiles → tools → post-tools hook).

**Before you run it on an existing machine:** back up / move aside any existing `~/.config/mise` that isn't a clone of this repo (install.sh refuses to touch it).

## Layout

Global settings and config-less tools live in `mise.toml`. Anything that pairs a
tool with dotfiles lives in a self-contained bundle under `conf.d/`:

```
mise.toml            global: min_version, [settings], [tools] (config-less tools)
miserc.toml          early-init auto_env (global file name has no leading dot)
tasks/               mise file-tasks (repo checks, pi update)

conf.d/ai/           pi + opencode + antigravity-cli + generic agent skills
conf.d/android/      mobile-mcp, adb/fastboot + android-use skill (env android)
conf.d/fnox/         fnox + 1Password-backed secret references
conf.d/git/          ~/.gitconfig, ~/.config/git
conf.d/herdr/        Herdr TUI/core, wake integration, config
conf.d/macos/        macOS apps + fonts as Homebrew casks, macOS-only dotfiles (mise.macos.toml)
conf.d/nvim/         neovim
conf.d/paseo/        Paseo CLI, Linux daemon service, Solarized theme plugin
conf.d/ssh/          ~/.ssh/config + ~/.local/bin/ssh-reset
conf.d/yazi/         yazi
conf.d/zsh/          zsh + prompt + plugins
```

Each bundle holds its own `mise.toml` plus the files it configures (`dot-…/`
payload dirs). Relative `[dotfiles]` sources and `{{ config_root }}` resolve
inside the bundle, and a bundle can add `mise.<env>.toml` for env-scoped bits
(macOS). Bundles load before the root config, so every destination is
owned by exactly one place; `mise use`/`mise set` never write to a bundle.

Dotfiles are folder-level symlinks for fully-owned static dirs, `symlink-each` for dirs that hold unmanaged neighbors or runtime writes (nvim, ~/.pi, ~/.agents/skills), and individual links for $HOME-root files and `~/.ssh/config`.

## Daily usage

```sh
mise bootstrap        # converge everything (or: mzb)
mzs / mzd / mza / mzadd  # dotfiles status / diff / apply / add (or: mz …)
mise run update-pi    # run a file-task (tasks/)
mise lock --global    # refresh mise.lock; plain `mise lock` finds no project here
mise skills sync      # link tool and fetched skills into ~/.agents/skills
```

Because the repo root _is_ the global config, plain `mise lock` reports “No tools
configured to lock”: `mise lock --global` reads and writes `mise.lock`, and
`mise -E macos lock --global` does the same for the cask-only `mise.macos.lock`.
The opt-in `android` environment is enabled per machine with `env = ["android"]`
in `~/.config/mise/miserc.local.toml`; its tools lock to `mise.android.lock`, and
`mise lock --global` with that environment active refreshes both lockfiles.

Skills nobody here wrote are declared under `[skills]` in `conf.d/ai/mise.toml`,
fetched into `~/.local/share/mise/skills` and pinned by commit and digest in
`mise.lock`; `mise skills upgrade` moves them. The skills written here stay
dotfiles, so an edit is live. Details in `conf.d/ai/README.md`.

Shell activates mise via `~/.zshenv` (`mise activate zsh --shims`, `MISE_AUTO_ENV=true`) for non-interactive shells, and full `mise activate zsh` in `~/.zshrc` for interactive shells.

## Secrets (fnox + 1Password)

Contract and rationale: `conf.d/fnox/README.md`.

`conf.d/fnox` installs `fnox` and `op` and symlinks
`~/.config/fnox/config.toml`. The three day-to-day secrets are references to
items in the 1Password `Terminal` vault. The exception is the 1Password
service-account token: it is stored as an age-encrypted value in the config
itself (provider `bootstrap`), so a machine needs only the matching age
identity to decrypt it. Nothing plaintext is committed.

### New machine

1. Run `mise bootstrap`. It installs `fnox` and `op` and symlinks the config.
2. Restore the age identity from your secure backup: copy the private key
   (`AGE-SECRET-KEY-…`) to `~/.config/fnox/age.txt` and set it `0600`. This
   is the only local secret file; the public recipient it matches lives in
   `config.toml`. Never commit or paste the private key.
3. Verify:
    ```sh
    fnox provider test bootstrap
    fnox provider test op
    fnox check --all
    ```
4. Open a new zsh. The three `env = true` secrets load via `fnox activate`.

If `provider test op` fails, the service-account token has been rotated or
revoked — rotate it (below) rather than re-creating it by hand. If you
generated a new age identity instead of restoring one, re-encrypt the token
to its public recipient and update `recipients` in `config.toml`, then
commit.

### Rotating the service-account token

1. Create a new read-only service account for `Terminal` in 1Password.
2. Store its token (hidden prompt; writes age ciphertext through the
   symlink into the tracked `config.toml`):
    ```sh
    fnox set OP_SERVICE_ACCOUNT_TOKEN --provider bootstrap --global
    ```
3. Commit the updated `config.toml`, verify with `fnox provider test
bootstrap`, `fnox provider test op`, and `fnox check --all`, then revoke
   the old service account. Run `fnox daemon clear` and open a new shell.

### Daily use

```sh
fnox exec -- <command>
fnox exec --only OPENAI_API_KEY -- <command>
fnox list
fnox check --all
```

Non-interactive scripts must use `fnox exec`. `fnox export` prints plaintext.
Do not put secrets in `~/.local.sh`. The only tracked secret material is the
age-encrypted `OP_SERVICE_ACCOUNT_TOKEN` — never commit a plaintext value or
the age identity.

## Notes / caveats

- Repo is **public**; never commit credentials or hostnames (`*.local.toml` is git-ignored). Every machine needs an SSH key registered with GitHub (fresh machine: generate + `ssh-add` / add to GitHub → SSH Keys, then bootstrap); the `curl | bash` form works as a fallback.
- No encryption; git only tracks filenames + the executable bit (no `0600` semantics).
- Linux baseline is glibc ≥ 2.39 (Ubuntu 24.04+ / Debian trixie+); yazi's official binaries won't start on older glibc.
- `~/.pi`, `~/.config/nvim/lazy-lock.json` etc. are runtime state — not managed, never linked as whole dirs.
- Mac apps and fonts are Homebrew casks in `conf.d/macos/mise.macos.toml`, installed without Homebrew. Apps land in `~/Applications`, and an identical bundle already there is adopted rather than replaced.
