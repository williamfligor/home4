# fnox

fnox is the secret bus. This bundle installs `fnox` and links the global config.

## Contract

- `dot-config/fnox/config.toml` owns secret references plus one encrypted
  value. The three day-to-day values live in the 1Password `Terminal` vault
  and are referenced by item/credential name; the file never contains
  plaintext credentials.
- The 1Password service-account token is the only bootstrap secret. It is
  stored as an age-encrypted value in the config itself (provider
  `bootstrap`), and `[providers.op].token` resolves it by name. Decrypting it
  needs the matching private age identity at `~/.config/fnox/age.txt`, the
  default fnox config dir — no OS keychain is involved. Only the public
  recipient is in the config.
- Rotating the token writes age ciphertext through the symlink into the
  tracked `config.toml` (`fnox set OP_SERVICE_ACCOUNT_TOKEN --provider
bootstrap --global`); commit the result.
- Three secrets are `env = true` so the zsh hook loads them into interactive
  shells. `OP_SERVICE_ACCOUNT_TOKEN` is `env = false`; only the provider reads
  it.
- `conf.d/zsh/dot-zshrc.d/20-fnox.zsh` activates the shell hook. Remove the
  `env = true` overrides and that file to return to exec-only injection.
- `conf.d/ai/dot-pi/agent/extensions/fnox-redact-bridge.ts` registers the exact
  global values with `@spences10/pi-redact`; required keys live in
  `redact-secrets.json`.
- `conf.d/ai/dot-pi/agent/auth.json` resolves Pi's model key with
  `!fnox -c $HOME/.config/fnox/config.toml get OPENCODE_API_KEY`. The config path
  is pinned so a project `fnox.toml` cannot override it, and Pi caches the result
  for the process lifetime, so a rotation needs a Pi restart.

Do not add non-secret endpoints here: they would enter the redaction list and
would stop loading whenever fnox cannot resolve them.

Setup and daily use: see the root `README.md` § Secrets.
