# fnox

fnox is the secret bus. This bundle installs `fnox` and links the global config
and its bootstrap provider plugin.

## Contract

- `dot-config/fnox/config.toml` holds only secret references and provider
  settings; no secret value or ciphertext is stored in it. The day-to-day
  values live in the 1Password `Terminal` vault and are referenced by
  item/credential name.
- The 1Password service-account token is the only bootstrap secret. It lives
  in the OS keyring, never in the repo: the macOS login Keychain (`security`,
  service `fnox-bootstrap`) or the Linux kernel user keyring (`@u`, `keyctl`,
  description `fnox-bootstrap:OP_SERVICE_ACCOUNT_TOKEN`). The Lua provider
  `bootstrap_keyring` (`plugins/bootstrap-keyring.lua`) serves it on both
  platforms, and `[providers.op].token` resolves it by name.
- `conf.d/fnox/mise.toml` declares `apt:keyutils` in `[bootstrap.packages]` so
  Linux has `keyctl`; macOS uses the built-in `security` CLI.
- The Linux keyring is RAM only: after every reboot, re-seed
  `OP_SERVICE_ACCOUNT_TOKEN` (`fnox set OP_SERVICE_ACCOUNT_TOKEN --provider
bootstrap_keyring --global`, `mise run fnox-ssh <host>` from a machine whose
  keyring holds the token, e.g. the Mac, or pipe it with `keyctl padd user
fnox-bootstrap:OP_SERVICE_ACCOUNT_TOKEN @u`) before any fnox consumer works.
  The macOS Keychain persists across reboots.
- Rotating the token re-seeds the keyring on each machine with `fnox set
OP_SERVICE_ACCOUNT_TOKEN --provider bootstrap_keyring --global`; the tracked
  config does not change.
- No secret is exported into interactive shells. `GITHUB_TOKEN`,
  `OPENAI_API_KEY` and `OPENCODE_API_KEY` are `env = "exec"` (injected only by
  `fnox exec` and the `gh` wrapper); the rest are `env = false` and read with
  `fnox get`.
- `conf.d/ai/dot-pi/agent/extensions/fnox-redact-bridge.ts` registers the exact
  global values with `@spences10/pi-redact`; required keys live in
  `redact-secrets.json`.
- `conf.d/ai/dot-pi/agent/auth.json` resolves Pi's model key with
  `!fnox -c $HOME/.config/fnox/config.toml get OPENCODE_API_KEY`. The config path
  is pinned so a project `fnox.toml` cannot override it, and Pi caches the result
  for the process lifetime, so a rotation needs a Pi restart.
- HTTPS GitHub auth uses a fnox credential helper in
  `conf.d/git/dot-gitconfig`; no credential file is written.

Do not add non-secret endpoints here: they would enter the redaction list and
would stop loading whenever fnox cannot resolve them.

Setup and daily use: see the root `README.md` § Secrets.
