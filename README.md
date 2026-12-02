<p align="center">
  <img src=".github/logo.svg" width="72" alt="Oblyx">
</p>

<h1 align="center">Oblyx CLI</h1>

<p align="center">
  Private AI from your terminal. Every model on one balance, at the provider's own price, with no prompt logs.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@oblyx-app/cli"><img src="https://img.shields.io/npm/v/@oblyx-app/cli?color=f0b04b&label=npm" alt="npm"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A518-8f7cf0" alt="Node 18+">
  <img src="https://img.shields.io/badge/dependencies-0-28dcbe" alt="No dependencies">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-lightgrey" alt="MIT"></a>
</p>

---

```sh
npm install -g @oblyx-app/cli
oblyx login                 # paste a key from https://oblyx.app/console#/keys
oblyx "explain a context window in plain words"
```

## Why

- **One key, every model.** GPT, Claude, Gemini, Grok, DeepSeek, Qwen, Kimi and more, all billed to the same Oblyx balance.
- **Your identity stays out.** Requests reach the provider on a pooled key. Your wallet, IP and device are not passed on, and Oblyx keeps no copy of your prompts.
- **Clean output.** The answer goes to stdout, the cost line goes to stderr, so piping just works.
- **Zero dependencies.** A single file you can read in a few minutes: [`bin/oblyx.js`](bin/oblyx.js).

## Commands

| Command | What it does |
| --- | --- |
| `oblyx "question"` | Ask once; the answer streams back |
| `cat file \| oblyx "summarize"` | Pipe text in as context |
| `oblyx chat` | Interactive chat (`/model <id>`, `/clear`, `/exit`) |
| `oblyx image "prompt" -o out.png` | Generate an image and save it |
| `oblyx models [--kind text\|image\|video\|music]` | List models with prices |
| `oblyx use <model>` | Set the default chat or image model |
| `oblyx balance` | Show your balance |
| `oblyx login [key]` / `oblyx logout` | Save or remove your API key |

Options: `-m/--model`, `-s/--system`, `--max-tokens`, `--no-stream`, `-q/--quiet`, `--json`.

## Examples

```sh
# Pick a model for one call
oblyx -m anthropic/claude-sonnet-5.5 "review this function" < src/app.js

# Commit message from your staged diff
git diff --staged | oblyx -q "write a one-line commit message"

# Images
oblyx image "a pixel-art fox under a full moon" -o fox.png

# Machine-readable output
oblyx models --kind image --json | jq '.[].id'
```

Every reply ends with a cost line on stderr:

```
▪ anthropic/claude-haiku-5.5 · 128 in / 284 out · $0.00155 · balance $4.21
```

## Configuration

The key is saved to `~/.config/oblyx/config.json` with permissions `600`. You can also set:

| Variable | Use |
| --- | --- |
| `OBLYX_API_KEY` | Use this key instead of the saved one |
| `OBLYX_BASE_URL` | Server address (default `https://oblyx.app`) |

Get a key in [Console → Keys](https://oblyx.app/console#/keys). Give keys you use in scripts a spend cap there.

## Sealed models

Sealed models run inside attested hardware enclaves and are encrypted end to end, so not even the host can read the prompt. That encryption has to happen on your side, so Sealed models are not available through the CLI. Use them in [Oblyx Chat](https://oblyx.app/chat) or from code with the Tinfoil SDK; see [oblyx-examples](https://github.com/oblyx-ai/oblyx-examples).

## Related

- [oblyx-examples](https://github.com/oblyx-ai/oblyx-examples): the API from Python and JavaScript
- [oblyx-mcp](https://github.com/oblyx-ai/oblyx-mcp): Oblyx inside Claude, Cursor and other MCP apps
- [oblyx-chrome](https://github.com/oblyx-ai/oblyx-chrome): Oblyx on any web page
- [Docs](https://oblyx.app/docs.html) · [oblyx.app](https://oblyx.app) · [@oblyxapp](https://x.com/oblyxapp)

## License

[MIT](LICENSE)
