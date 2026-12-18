# Jiandu

A Windows desktop cockpit for Claude Code. Jiandu wraps the real `claude` CLI in a terminal
(Electron + xterm.js + node-pty) and adds panels around it: agents, git, files, resources, quota and more.

The package and its command are still named `claude-custom`.

## Why

Jiandu does not reimplement Claude Code. It runs the real `claude` process in a pty and replaces only the
display surface around it. Everything that is a property of the `claude` process keeps working untouched:
Remote Control, MCP servers, hooks, `--resume`, skills, plugins and background tasks. When a feature needs
something the CLI already does, Jiandu drives the CLI's own mechanism instead of editing its state.

Its hooks, its mod (`mods/claude-custom`) and the MCP server of Claude's panel reach each session as
command-line flags (`--settings`, `--plugin-dir`, `--mcp-config`), so your Claude Code settings files are not
edited for them.

## Features

The side rail holds dockable panels in three groups. Each one can be moved, docked or hidden.

**Work**

- **Agents**: who is working, and on what. A card per running subagent, with its live state and the model it used.
- **Git**: every branch the project has grown, as a dial of branches (Rings) or as lanes of commits (Graph).
- **Files**: browse the worktree and read its files; the files Claude read or edited are marked.
- **Resources**: CPU and memory per session, per project and in total.
- **Map**: the project's sessions and agents as a live graph.
- **Schedules**: what will run, when, and from which session: wakeups, loops and cron jobs. Read-only.

**Repo**

- **Ask**: ask where something is in the repo, or have selected code explained. A local model answers
  (Ollama), or Haiku / Sonnet through your own `claude` login. Every place in an answer is a link.
- **Changes**: the worktree's changed files, side by side with what they were. A comment on a line goes
  into your prompt.
- **Preview**: the page of a dev server running in the worktree. Only localhost opens there.

**Me**

- **Style**: how the harness looks.
- **Vault**: local encrypted secrets.
- **Wand**: favourite skills as buttons. One click types the command.
- **Games**: three small games for while Claude works. They stop when Claude needs you.
- **Models**: browse every model OpenRouter offers, and seat the council.
- **Projects**: switch to another project, each in its own window.
- **Bug vault**: recurring defect classes, grouped by category and by how they were found.
- **Claude's panel**: a sandboxed page the running Claude builds for the session when you ask it to.

**Around the terminal**

- **A tab per worktree.** A project in the worktree layout (see below) opens one window with a tab per git worktree.
- **Jiandu Home**: the list of your projects, opened with `claude-custom --home`.
- **Tray icon**: one icon for every window. A click goes to the tab that has waited longest for you.
- **Quota and usage**: the plan's 5-hour and weekly windows, read from your Claude account with Claude Code's own
  login, and the tokens spent, counted from the session transcripts on disk. A figure that could not be read
  shows as unknown, never as zero.

### Optional extras

These need something more. Without them, the rest of the app works.

- **Ollama** (on `127.0.0.1:11434`): the local model for Ask and for the "where are we" session summary.
- **An OpenRouter key and the author's council-mcp server** (not public): the council in the Models panel.
  Browsing the model catalogue needs no key.
- **`forge/`** (Python 3.12 + CUDA): generates the agent portraits. See [`forge/README.md`](forge/README.md).
  Without portraits, the agent cards use placeholders.

## Requirements

- Windows 10 or 11 (x64)
- Node.js 22 or later
- Git
- [Claude Code](https://code.claude.com/docs) installed and logged in (`claude` on PATH). Jiandu's mod
  (`mods/claude-custom`) loads only from Claude Code 2.1.290; with an older CLI the session runs without it.
- Optional: the .NET 10 SDK and the Visual Studio C++ build tools, for the fast hook helper

## Quick start

```powershell
git clone https://github.com/ricardopujol/jiandu.git
cd jiandu
npm ci
npm run build:helper
node bin/claude-custom.js C:\path\to\your\project
```

- `npm ci` also checks that Electron's binary is really on disk, and unpacks it if Electron's own install
  left it out (this happens on Node 26).
- `npm run build:helper` is optional but recommended. It builds `.harness\hook-helper.exe`, which feeds hook
  events to the app. It uses Native AOT when the .NET 10 SDK is installed, and otherwise falls back to the
  .NET Framework compiler that ships with Windows (slower per hook, but it works). Without the helper, the app
  runs without hooks: the agents panel (its cards come from hook events), the hook-driven status and Claude's
  panel stay off.
- `node bin/claude-custom.js` with no folder opens the folder you are standing in. `--home` opens Jiandu Home,
  and `--help` lists the rest. Run `npm link` once to get a `claude-custom` command.
- `npm start` opens the folder named by `CLAUDE_CUSTOM_CWD`; without it, the clone itself (npm runs scripts
  from the package root). See Configuration.

Jiandu keeps its runtime state in `.harness\` inside the clone (gitignored) and Electron's data in
`%APPDATA%\claude-custom`.

## Configuration

Jiandu reads a few environment variables. Which ones reach it depends on how you start it:

- **The launcher** (`node bin/claude-custom.js`) passes your environment on, except that it drops every
  `CLAUDE_CUSTOM_*` variable but `CLAUDE_CUSTOM_SHELL`, and drops `ELECTRON_RUN_AS_NODE`.
- **`npm start`** (from the clone) passes the whole environment. It opens the folder named by
  `CLAUDE_CUSTOM_CWD`; without it, the clone itself:

  ```powershell
  $env:CLAUDE_CUSTOM_CWD = 'C:\path\to\your\project'
  $env:CLAUDE_CUSTOM_CONPTY = 'builtin'
  npm start
  ```

  Run it from a plain PowerShell window. A terminal inside Claude Code sets `ELECTRON_RUN_AS_NODE`, which
  makes Electron start as plain Node; there, clear it first with `Remove-Item Env:ELECTRON_RUN_AS_NODE`.

The variables apply to the Jiandu process they start and to every session it opens. A launch handed to a
Jiandu that is already running uses that Jiandu's environment, not the launch's. A session still running from
an earlier launch keeps its old environment, because Jiandu attaches to it again instead of starting a new
one: close its window and stop it first with `node bin/claude-custom.js C:\path\to\your\project --stop`.

| Variable | Reaches Jiandu through | Effect |
|---|---|---|
| `CLAUDE_CUSTOM_SHELL` | the launcher and `npm start` | The program a shell tab runs (for example `pwsh -NoLogo`). By default PowerShell 7, else Windows PowerShell. |
| `CLAUDE_CUSTOM_CWD` | `npm start` | The folder to open. |
| `CLAUDE_CUSTOM_BIN` | `npm start` | The `claude` binary to run. By default Jiandu looks for the npm install, then `~\.local\bin`, then PATH. With it set, the mod and Claude's panel are off unless `CLAUDE_CUSTOM_MOD` / `CLAUDE_CUSTOM_CANVAS_MCP` say `1` (and the Style panel has not turned them off). |
| `CLAUDE_CUSTOM_PORT` | `npm start` | A fixed port (the window is then single-tab). By default the port is derived from the worktree's path. |
| `CLAUDE_CUSTOM_CONPTY` | `npm start` | `builtin` runs the pty on the OS's ConPTY instead of node-pty's bundled one. The bundled one is what lets the CLI's status protocol work. |
| `CLAUDE_CUSTOM_HELPER` | `npm start` | The path of the hook helper, instead of `.harness\hook-helper.exe`. |
| `CLAUDE_CUSTOM_MOD`, `CLAUDE_CUSTOM_CANVAS_MCP` | `npm start` | `0` / `off` turns off the mod or Claude's panel, whatever the Style panel says. `1` / `on` only lifts the off that `CLAUDE_CUSTOM_BIN` brings; it does not override the Style panel. Each is on only when none of the three (this variable, `CLAUDE_CUSTOM_BIN`, the Style panel checkbox) turns it off. |
| `CLAUDE_CUSTOM_REGISTRY` | `npm start` | Another theme registry folder (see Themes). |

**Themes.** `registry/projects.json` maps a project path to a theme in `registry/themes/`; `"*"` is the
fallback for unlisted projects. A missing or broken registry falls back to the built-in default.

## What leaves your machine

The `claude` process that Jiandu runs talks to Anthropic as it always does. Jiandu itself makes these calls:

- **Plan quota**: Jiandu reads the OAuth access token that Claude Code keeps in `~\.claude\.credentials.json`
  (or under `CLAUDE_CONFIG_DIR`) and sends it to `https://api.anthropic.com/api/oauth/usage`, which reports the
  5-hour and weekly windows. That endpoint has no public documentation and can change.
- **Ask with Haiku or Sonnet**: Jiandu runs your own `claude` CLI with the question and the repo excerpts it
  answers from (or the code you selected). It goes to Anthropic on your plan, with no tools, settings or MCP
  servers loaded.
- **Models panel**: Jiandu fetches OpenRouter's public model catalogue (`https://openrouter.ai/api/v1/models`)
  with no key, and caches it on disk.
- **Git panel and issues**: Jiandu runs your own `gh` CLI, if it is installed, to read the repo's pull requests
  and issues on GitHub.
- **Claude's panel**: the page Claude builds has no network of its own. A request from it goes out only to a
  host you approved for that panel.

Everything else stays on `127.0.0.1`: Ollama (`127.0.0.1:11434`, for Ask and the session summary), the Preview
panel (local dev servers only), the host's WebSocket and the mod's feed. The app's Chromium resolves no host
name but loopback, and links you click open in your default browser.

## The worktree layout

Jiandu understands two layouts:

- **Container**: `<project>\dev\` is the main checkout and every other git worktree is a sibling folder,
  `<project>\<branch-name>\`. Opening any of those folders opens one window with a tab per worktree, with that
  folder's tab selected.
- **Flat**: any other folder, a plain git repo included, opens as a single-tab window.

Some parts are built around the author's own workflow and read files from that setup: the agent portraits
(`~\VibeCode\agent-creator`), the council's seats (`~\VibeCode\council-mcp`), review reports
(`~\.claude\reviews`) and the worktree scripts behind the new-tab button (`~\.claude\skills\worktree`). Where
those are absent, those parts have nothing to show.

## Development

```powershell
npm test                # the full suite (node --test)
npm run test:changed    # only the tests for what changed since develop (another base after --)
npm run test:file -- test/some.test.js
node host/smoke-test.js # boots the real claude in a pty and checks a client receives its output (no Electron;
                        # needs a logged-in claude)
npm run mutate          # mutation testing with Stryker
```

- `npm test` runs under a machine-wide heavy-work lock (`scripts/with-heavy-lock.js`). If the lock script is
  not on the machine, it warns once and runs anyway.
- `verify/` holds re-runnable probes that measure the assumptions the design rests on against a real
  `claude` process. See [`verify/README.md`](verify/README.md).
- Bundles for the reader and the Markdown view are built with `npm run build:reader` and
  `npm run build:markdown`; a test fails when a committed bundle is stale.
- [`CLAUDE.md`](CLAUDE.md) lists the traps this codebase has already paid for.

## Project status

A personal tool, built with Claude Code and under active development. Windows only. Issues are welcome.
