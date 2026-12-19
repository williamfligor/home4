# AI

This bundle installs the Pi and OpenCode coding agents and their configuration:
Pi extensions under `dot-pi/agent/extensions/` and model overrides in
`dot-pi/agent/models.json`, OpenCode config and llama-swap plugin under
`dot-config/opencode/`, and the shared agent skills in `dot-agents/skills/`.

## Skills

Pi and OpenCode both read `~/.agents/skills/`, and this bundle fills it from
three places.

| where the skill comes from                         | how it arrives                                                                                          | to change it                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| written here, in `dot-agents/skills/`              | `[dotfiles]` `symlink-each`, so each file is a live link                                                | edit the file, run `mza`                        |
| shipped by a tool (`fnox` today)                   | `mise skills sync` links the copy in the tool's install dir                                             | upgrade the tool                                |
| declared under `[skills]` in `conf.d/ai/mise.toml` | `mise install` fetches it into `~/.local/share/mise/skills`, pinned by commit and digest in `mise.lock` | commit, push, bump `ref`, `mise skills upgrade` |

A fetched skill is a pinned copy, so declare only what nobody here writes and
keep edits to a declared skill in its repository. mise owns just the links it
made (listed in `~/.agents/skills/.mise-skills.json`) and skips a name where a
real directory or a link of your own sits, so `mz apply` and `mise skills sync`
leave each other's entries alone.

## The llama-swap provider

`dot-pi/agent/extensions/llama-swap.ts` (Pi) and
`dot-config/opencode/plugins/llama-swap.ts` (OpenCode) both register llama-swap
as a provider (`llama-cpp`) and publish its whole catalog, so every model
llama-swap can start is selectable instead of only the loaded one. The endpoint
is machine-local and never named in this repo:

| where                                                     | what                                                                                 | tracked                            |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------- |
| `LLAMA_BASE_URL` (`conf.d/ai/mise.local.toml`)            | the normal source, exported by mise into interactive shells and shim-launched tools  | no — `*.local.toml` is git-ignored |
| `~/.pi/agent/models-store.json` / OpenCode plugin storage | what the agent persisted last time — carries the last reachable endpoint and catalog | no — agent state                   |
| `http://127.0.0.1:9931`                                   | the default when neither of the above exists                                         | —                                  |

OpenCode authenticates `opencode-go` through a command identity in
`dot-config/opencode/opencode.json` that calls `fnox` with the pinned global
config, matching Pi's `auth.json`, and restricts active providers via `policies`
to `opencode-go` and `llama-cpp`.

Pi sessions running on `llama-cpp` skip `pi-blackhole` entirely: its config
lists that provider in `skipForProviders`, so compaction stays with Pi's native
summarizer and no observational-memory workers run.

Resolution is `LLAMA_BASE_URL` → the persisted catalog → localhost. The middle
step exists because not every session has a shell behind it: the paseo, herdr,
and OpenCode background daemons may start without `LLAMA_BASE_URL` in their
environment. Before that fallback existed, such a session dialled
`127.0.0.1:9931`, where nothing listens, and died on the first request with:

```
Connection error.: connect ECONNREFUSED 127.0.0.1:9931
```

## New machine

A clone carries neither `mise.local.toml` nor `models-store.json`, so a fresh
machine has no endpoint until both exist. One pass, from a normal terminal:

```bash
# 1. the endpoint; machine-local, so it has to be recreated per host
mkdir -p ~/.config/mise/conf.d/ai
printf '[env]\nLLAMA_BASE_URL = "https://<llama-swap host>"\n' > ~/.config/mise/conf.d/ai/mise.local.toml

# 2. confirm mise exports it from any directory, not just this repo
mise env | grep LLAMA_BASE_URL

# 3. one Pi run (interactive or one-shot) with the llama-cpp provider, online
pi
```

Step 3 is the one that is easy to skip: `refreshModels` fetches `/v1/models`
through the env-derived URL and persists each model's `baseUrl` into
`models-store.json`. Until that has happened once, daemon-launched sessions —
the phone, anything started by paseo or herdr — still fall back to localhost.

If the host later moves, any mise-shell Pi run refreshes the persisted value
(the env wins); daemon sessions pick it up on their next start. A machine that
only ever runs daemon sessions will not, which is the case for a systemd
drop-in with `Environment="LLAMA_BASE_URL=…"` on the paseo and herdr-core
units — not used here, since the file plus one interactive run covers it.
