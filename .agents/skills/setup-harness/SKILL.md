---
name: setup-harness
description: Installs the Yoyos agent harness on this machine for its owner - Orca, the command-line tools, the Todoist board, GitHub labels and secret, the dispatcher crontab, the CTO bot and its hourly review - checking each step before the next. Use when asked to install, set up, configure or repair the harness, the dispatcher, the CTO bot or its automation, or "make agents work on my Todoist tasks". Do not use to implement a task (implement-task) or to review a PR.
---

# Set up the harness

The harness is described in [harness/README.md](../../../harness/README.md); read it first. You are installing it for the **owner**, the person in this chat. You do the work; the owner only signs in, pastes their own tokens and clicks what only a person can click in Orca. Paths below are relative to the repository root.

## Rules

- **Ask once, up front**, in one message, and wait for the answers:
  1. The Todoist project the board lives in (default `Yoyos`; it is created if missing).
  2. The GitHub repository the agents push to (`owner/name`; default the `origin` of this clone). It must be one the owner can write to, normally their fork.
  3. The time zone and hours of the hourly review (default `America/Lima`, 9:00 to 22:00).
  4. The name of the CTO bot (default `CTO Yoyos`).
- **Confirm before** each change outside this clone: installing system packages, editing the crontab, creating GitHub labels or variables, creating Todoist sections. One line saying what will change is enough; a single "yes" may cover the whole list if the owner says so.
- **Never handle secrets.** Tokens and passwords are typed by the owner into the command that needs them (`gh auth login`, `td auth login`, `gh secret set`); never ask for them in chat, echo them or write them to files.
- **Check, then move on.** Every step ends with the check given; on failure, fix it or stop and say what is missing. Skip a step whose check already passes.
- At the end, report what was installed, what was skipped and what the owner still has to do, in a short list.

## Steps

### 1. Tools

| Tool | Check | Install |
| --- | --- | --- |
| git, jq, iconv | `command -v` | System package manager. |
| flock | `command -v flock` | Linux: `util-linux`. macOS: `brew install flock`. |
| Node.js 24 and pnpm | versions in [AGENTS.md](../../../AGENTS.md) | The version manager the owner uses (mise, fnm, nvm, volta); ask if none. |
| GitHub CLI | `gh auth status` shows the account with access to the repository | Package manager; then the owner runs `gh auth login`. |
| Todoist CLI | `td auth status` | `npm i -g @doist/todoist-cli`; then the owner runs `td auth login`. |
| Claude Code | already running you | — |

### 2. Orca

Orca is the desktop app that runs the agents, each in its own Git worktree: <https://github.com/stablyai/orca> (docs at <https://www.onorca.dev/docs>).

- Check: `orca status` reports `runtimeReachable: true`.
- If `orca` is missing, install the desktop app from the project's releases page for this OS (on Arch: `yay -S stably-orca-bin`), ask the owner to open it once, sign in to Claude Code inside it, and turn on its command-line tool if it offers to; then check again.
- Register this clone: `orca repo add --path "$(pwd)" --json`. Check: `orca repo show --repo "path:$(pwd)" --json` answers.

### 3. Todoist board

With `P` the project from the answers:

- `td project list --json` contains `P`; otherwise `td project create --name "P"`.
- Sections `Tomado por agente` and `Terminado`: `td section list "P" --json`; create the missing ones with `td section create --project "P" --name "<name>"`.
- Label `listo-agente`: `td label list --json`; otherwise `td label create --name listo-agente`.
- Note the id of `Terminado` for step 4.

### 4. GitHub

With `R` the repository from the answers:

- Labels: `gh label create final-pr -R R --description "Final PR of a task, ready for the CTO review"` and `gh label create cto-reviewed -R R --description "Reviewed by the CTO bot"` (an "already exists" error is a pass).
- Variable: `gh variable set TODOIST_DONE_SECTION_ID -R R --body <id of Terminado>`.
- Secret: ask the owner to create a token in Todoist (Settings → Integrations → Developer) and run `gh secret set TODOIST_API_TOKEN -R R` themselves, pasting it at the prompt. Check: `gh secret list -R R` shows it.
- Check that `.github/workflows/todoist-done.yml` is on the default branch of `R`.

### 5. Dispatcher

- Dry run first: `TODOIST_PROJECT="P" scripts/dispatch-agent-tasks.sh --dry-run`. It must end with a task list or `No tasks labelled listo-agente to dispatch.`
- Build the crontab line from what this machine has, so cron, which starts with an almost empty environment, finds every tool and the desktop session Orca runs in:

  ```cron
  # Dispatch <P> Todoist tasks labelled listo-agente to Orca every 10 minutes.
  */10 * * * * cd <clone> && TODOIST_PROJECT="<P>" PATH=<dir of orca>:<dir of td and node>:/usr/local/bin:/usr/bin:/bin XDG_RUNTIME_DIR=/run/user/<uid> DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/<uid>/bus flock -n /tmp/<repo>-dispatch-agent-tasks.lock scripts/dispatch-agent-tasks.sh >> <home>/.local/state/<repo>/dispatch-agent-tasks.log 2>&1
  ```

  Directories come from `dirname "$(command -v orca)"` and `dirname "$(command -v td)"`, `<uid>` from `id -u`; absolute paths only. On macOS leave out `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS`.
- `mkdir -p` the log folder, show the owner the line, and append it after confirmation: `(crontab -l 2>/dev/null; echo '<comment>'; echo '<line>') | crontab -`. Never replace other lines.
- Check: `crontab -l` shows it; after the next ten-minute mark the log has a new entry without errors. `Repo not registered in Orca or runtime unreachable` means Orca is closed.

### 6. CTO bot

Orca creates bots only from its own interface or from a bot's chat, never from this terminal.

- If `orca bot list --json` has no bot with the chosen name, ask the owner to create one in Orca: new bot, that name, agent Claude. Wait until `orca bot list --json` shows it.
- Find its folder: the `~/.orca/bots/*/bot.json` whose `id` matches. That folder is `BOT_HOME`.
- Copy in the harness files without touching `AGENTS.md`, `CLAUDE.md` or `bot.json`, which Orca owns:

  ```sh
  cp harness/cto/SOUL.md "$BOT_HOME/"
  cp -r harness/cto/skills "$BOT_HOME/"
  mkdir -p "$BOT_HOME/memory/reviews" "$BOT_HOME/memory/decisions"
  ```

  `harness/cto/MEMORY.md` holds the Yoyos founder's standing rules. Copy it only if `$BOT_HOME/MEMORY.md` is empty, and tell the owner to edit or delete the rules that are not theirs; never overwrite a memory the bot already has.
- If `R` is not `jorgeluis594/yoyos`, replace that repository URL in `$BOT_HOME/SOUL.md` with `R`'s.

### 7. Hourly review

Create it disabled, with the placeholders filled:

```sh
prompt="$(jq -r .prompt harness/cto/automations/revision-prs-pendientes.json | sed \
  -e "s#{{BOT_HOME}}#$BOT_HOME#g" -e "s#{{REPO_DIR}}#$(pwd)#g" \
  -e "s#{{GITHUB_REPO}}#R#g" -e "s#{{TODOIST_PROJECT}}#P#g")"
orca automations create --bot "<bot name>" --name "Revisión de PRs pendientes" \
  --trigger "0 <first>-<last> * * *" --timezone <zone> --prompt "$prompt" --disabled --json
```

- Check that no `{{` is left in the prompt before creating it.
- Run it once: `orca automations run <id>`. It must finish with `NO_REPLY` (no PR waiting) or a review line per PR; read it with `orca automations runs <id>`.
- Then ask the owner whether to enable it: `orca automations edit <id> --enabled`. If another reviewer already comments on these PRs, leave it disabled and say so.

### 8. Hand over

Tell the owner how to use it, in three lines: write a task in project `P` with its decisions and constraints, add `listo-agente`, and answer the coordinator's questions in Orca; the final PR gets the CTO's review within the hour, and merging moves the task to «Terminado». To pause everything: comment out the crontab line and disable the automation.
