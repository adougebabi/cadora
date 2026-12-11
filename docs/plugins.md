# Plugins

A plugin is an executable plus a `plugin.json`. It talks to Cadora with JSON-RPC 2.0 over stdin/stdout, each
message framed with a `Content-Length` header (the same framing as LSP). Any language works. Built-in engines
and plugin engines go through the same interface, so a plugin is not a second-class citizen.

Version 1 supports the **engine** slot (what runs an agent on a space). Other slots (verifier, channel,
notifier, provider, policy, template) are defined in the design and will open later; a manifest for an
unsupported slot is refused when it is installed rather than failing later.

## Manifest

```json
{
  "name": "engine-gemini",
  "version": "0.1.0",
  "slot": "engine",
  "side": "space",
  "protocol": 1,
  "command": ["./engine-gemini"],
  "engine": { "key": "gemini", "label": "Gemini" },
  "permissions": { "network": true, "secrets": ["GEMINI_API_KEY"] }
}
```

- `protocol` must match the host's version; a mismatch is refused at install and at the handshake.
- `engine.key` is what bots refer to. Built-in keys (`claude`, `codex`, `opencode`, `antigravity`, `script`) are reserved.
- **Secrets are enforced**: the plugin process only gets `PATH`, `HOME`, locale variables and the environment
  variables listed in `secrets`. `network` is declared for the person to see; it is not sandboxed.

## Messages

| Direction | Method | Params / result |
|---|---|---|
| host → plugin | `initialize` | `{protocol, config}` → `{protocol, name}` |
| host → plugin | `engine.detect` | `{}` → `{available, reason?}` |
| host → plugin | `engine.start` | `{dir, prompt, model, command, env, limits:{maxMinutes, maxTurns}}` → `{ok, summary, quotaHit, resetAt?, usage?:{inputTokens, outputTokens, costUSD, utilization}}` |
| plugin → host | `engine.event` (notification) | `{kind: "log" \| "activity" \| "usage" \| "quota", text?, usage?, resetAt?}` |
| host → plugin | `engine.cancel` (notification) | `{}` — stop soon; the host kills the process group if you do not |
| host → plugin | `shutdown` (notification) | `{}` |

Each run starts a fresh plugin process in its own process group, so a crash only fails that run.
`resetAt` is Unix milliseconds. Report `quotaHit: true` when the account is out of quota: the task is
suspended and resumes after `resetAt` (or after an hour when unknown).

## Install

```sh
cd examples/plugins/engine-shout && go build -o engine-shout .
cadora plugin add ./examples/plugins/engine-shout     # shows the permissions and asks
cadora plugin list
# restart `cadora space run`; the space now reports the engine, then on the control plane:
cadora bot add <project> --role dev --engine shout --name 示例插件
```

`examples/plugins/engine-shout` is a complete minimal engine plugin (under 100 lines of Go).
