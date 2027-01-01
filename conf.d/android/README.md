# Android

Self-contained, opt-in bundle for driving the spare Android phone with
`mobile-mcp`. Keeping it out of `conf.d/ai` lets the device stack be installed,
removed, or synced independently of the coding-agent runtimes.

## Enable on a machine

The bundle's config is `mise.android.toml`, so it loads only when the `android`
config environment is selected. On the workstation that has the phone, keep a
machine-local selection in `~/.config/mise/miserc.local.toml` (git-ignored):

```toml
env = ["android"]
```

Other machines load nothing from this directory: no tools are installed and no
configs or skill links are applied. Use `MISE_ENV=android` or `mise -E android`
for a single command instead. The bundle's tools are locked separately in
`mise.android.lock`; `mise lock --global` with the environment active refreshes
both lockfiles. To disable the environment on a machine that already applied
it, first empty the three MCP fragment files and run `mise dotfiles apply` so
`prune = true` removes the merged keys, then remove the `env = ["android"]`
selection and delete the skill symlink.

## What it owns

- `npm:@mobilenext/mobile-mcp` (shim `mcp-server-mobile`) and Google's
  platform-tools zip (`adb`, `fastboot`) through the `http:` backend, since
  mise has no registry entry for platform-tools. No Java or Android SDK is
  installed.
- `dot-agents/skills/android-use` linked at `~/.agents/skills/android-use`: the
  operational skill for `mobile-mcp`, Chrome automation, and the APKMirror
  sideload workflow.
- MCP registrations for the three agents, each a merge fragment (`merge = true`,
  `prune = true`) so other `conf.d` bundles can add their own servers to the
  same client files without owning them whole. All point at the mise shims with
  telemetry disabled and the shims on the server's `PATH` so GUI-launched
  agents find `node` and `adb`:
    - Pi: `~/.pi/agent/mcp.json`
    - OpenCode: `~/.config/opencode/opencode.jsonc` (merged with the AI bundle's
      `opencode.json`; OpenCode reads both direct config files in its config
      directory)
    - Antigravity: `~/.gemini/config/mcp_config.json`

## Wireless debugging

Pair once from the phone's Wireless debugging screen:

```sh
adb pair <ip>:<pairing-port>
adb connect <ip>:<debug-port>
adb tcpip 5555   # pin the port until the next phone reboot
```

The phone stays signed out of Google/Samsung accounts; install apps from
APKMirror in Chrome and use the skill's `install_apkm.py` helper for `.apkm`
bundles.
