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
mise.linux.toml      Linux placeholder (empty on purpose — Termux may report os=linux)
miserc.toml          early-init auto_env (global file name has no leading dot)
tasks/               mise file-tasks (pi update; mac helpers ship in their bundle)

conf.d/ai/           pi + opencode + generic agent skills
conf.d/bat/          bat
conf.d/dotfiles/     ~/.dircolors, ~/.ssh/config, ~/.local/bin
conf.d/fnox/         fnox + 1Password-backed secret references
conf.d/git/          delta + difftastic + ~/.gitconfig, ~/.config/git
conf.d/herdr/        Herdr TUI/core, wake integration, config, and herdr-fork
conf.d/macos/        macOS apps + fonts as Homebrew casks, macOS-only dotfiles (mise.macos.toml)
conf.d/nvim/         neovim
conf.d/orca/         Orca keybindings + macOS app
conf.d/paseo/        Paseo CLI, Linux daemon service, Solarized theme plugin
conf.d/rex/          rex-agent-resume integration (requires Rex)
conf.d/termux/       ~/.termux (mise.android.toml)
conf.d/yazi/         yazi
conf.d/zsh/          zsh + prompt + plugins
```

Each bundle holds its own `mise.toml` plus the files it configures (`dot-…/`
payload dirs). Relative `[dotfiles]` sources and `{{ config_root }}` resolve
inside the bundle, and a bundle can add `mise.<env>.toml` for env-scoped bits
(macOS, Termux). Bundles load before the root config, so every destination is
owned by exactly one place; `mise use`/`mise set` never write to a bundle.

Dotfiles are folder-level symlinks for fully-owned static dirs, `symlink-each` for dirs that hold unmanaged neighbors or runtime writes (nvim, ~/.pi, ~/.local/bin, ~/.agents/skills), and individual links for $HOME-root files and `~/.ssh/config`.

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

Skills nobody here wrote are declared under `[skills]` in `conf.d/ai/mise.toml`,
fetched into `~/.local/share/mise/skills` and pinned by commit and digest in
`mise.lock`; `mise skills upgrade` moves them. The skills written here stay
dotfiles, so an edit is live. Details in `conf.d/ai/README.md`.

Shell activates mise via `~/.zshenv` → `~/.config/zsh/env.sh` (`mise activate zsh --shims`, `MISE_AUTO_ENV=true`) for non-interactive shells, and full `mise activate zsh` in `~/.zshrc` for interactive shells.

## Secrets (fnox + 1Password)

Contract and rationale: `conf.d/fnox/README.md`.

`conf.d/fnox` installs `fnox` and links `~/.config/fnox/config.toml`. Secret
values live in the 1Password `Terminal` vault; the config contains references
only. The bootstrap credential is the service-account token, stored in the OS
keychain.

### New machine

1. Run `mise bootstrap`. It installs `fnox` and `op`, and links the config.
2. Unlock the OS keychain:
    - macOS: the login Keychain.
    - Linux: GNOME Keyring or KWallet. If `~/.local/share/keyrings` is empty:
        ```sh
        read -rsp 'Keyring password: ' pw; echo
        printf '%s' "$pw" | gnome-keyring-daemon --unlock --components=secrets
        unset pw
        ```
3. Create a read-only service account for `Terminal` in 1Password, then store
   its token:
    ```sh
    fnox set OP_SERVICE_ACCOUNT_TOKEN --provider keychain --key-name op-service-account --global
    ```
4. Verify:
    ```sh
    fnox provider test keychain
    fnox provider test op
    fnox check --all
    ```
5. Open a new zsh. The three `env = true` secrets load via `fnox activate`.

### Daily use

```sh
fnox exec -- <command>
fnox exec --only OPENAI_API_KEY -- <command>
fnox list
fnox check --all
```

Non-interactive scripts must use `fnox exec`. `fnox export` prints plaintext.
After rotation, run `fnox daemon clear` and open a new shell. Do not put secrets
in `~/.local.sh` or tracked files.

## Notes / caveats

- Repo is **public**; never commit credentials or hostnames (`*.local.toml` is git-ignored, and a pre-commit check blocks the private domain). Every machine needs an SSH key registered with GitHub (fresh machine: generate + `ssh-add` / add to GitHub → SSH Keys, then bootstrap); the `curl | bash` form works as a fallback.
- No encryption; git only tracks filenames + the executable bit (no `0600` semantics).
- Linux baseline is glibc ≥ 2.39 (Ubuntu 24.04+ / Debian trixie+); yazi's official binaries won't start on older glibc.
- Termux needs `MISE_ENV=android`; Termux may report os=linux, so `mise.linux.toml` stays empty — and with `auto_env` on, `conf.d/paseo/mise.linux.toml` loads there too, so a Termux machine sets `MISE_AUTO_ENV=false`.
- `~/.pi`, `~/.config/nvim/lazy-lock.json` etc. are runtime state — not managed, never linked as whole dirs.
- Mac apps and fonts are Homebrew casks in `conf.d/macos/mise.macos.toml`, installed without Homebrew. Apps land in `~/Applications`, and an identical bundle already there is adopted rather than replaced. Orca and Sheprd come from vendor taps, which need a second `mise bootstrap` on a bare machine.
