# Harness

The harness is the set of agents, scheduled jobs and rules that turn a Todoist task into a reviewed pull request without the founder writing code. It runs on one always-on machine with [Orca](https://github.com/stablyai/orca), a desktop app that runs coding agents side by side in their own Git worktrees, and Claude Code.

```
Todoist task  ──label listo-agente──▶  dispatcher (cron, every 10 min)
                                          │ one Orca worktree + coordinator agent per task
                                          ▼
                              implement-task skill: product → architecture → implementation → review
                                          │ final PR to main, label final-pr, title ends with [td:<id>]
                                          ▼
                              CTO bot (hourly): reviews the PR, comments, labels cto-reviewed
                                          │ founder merges
                                          ▼
                              GitHub Action: moves the Todoist task to «Terminado»
```

## Components

| Piece | Where | What it does |
| --- | --- | --- |
| Board | Todoist project `Yoyos` | The founder or the CTO bot writes tasks; the label `listo-agente` marks one ready for agents. |
| Dispatcher | [`scripts/dispatch-agent-tasks.sh`](../scripts/dispatch-agent-tasks.sh), run by `crontab` | Picks every top-level task labelled `listo-agente`, creates an Orca worktree named after it, launches a Claude coordinator with the [implement-task](../.agents/skills/implement-task/SKILL.md) skill, moves the task to «Tomado por agente» and removes the label. A task already tagged on a worktree is never launched twice. |
| Coordinator and workers | [`.agents/skills/`](../.agents/skills/) | Coordinator, writers, implementers and reviewers, as described in the root [README](../README.md#how-yoyos-is-built-with-agents). |
| CTO bot | [`cto/`](cto/) | An Orca bot: its soul, standing rules, PR review skill and its hourly automation. |
| Task closing | [`.github/workflows/todoist-done.yml`](../.github/workflows/todoist-done.yml) | When a PR whose title has `[td:<id>]` is merged into `main`, moves that task to «Terminado» and links the PR. |

`cto/` holds:

- `SOUL.md`: who the CTO is, what it owns (the technical board, PR reviews, architecture decisions with the founder) and what it never does (merge, commit, publish without being asked, add `listo-agente` on its own).
- `MEMORY.md`: the Yoyos founder's standing rules, one dated line each, as a starting point; edit them to yours. The bot keeps adding to it.
- `skills/yoyos-cto-pr-review/`: review format, gates, worked examples and `scripts/check-rls-coverage.py`.
- `automations/revision-prs-pendientes.json`: the hourly review prompt, with placeholders the setup fills.

The bot's working history (`memory/` with reviews, decisions, specs and notes) lives only in its Orca folder and is not versioned.

## Install

Claude Code installs it. Clone your fork, open Claude Code in it and ask:

> Install the harness.

Claude follows the [setup-harness](../.agents/skills/setup-harness/SKILL.md) skill. It asks four things first (Todoist project, GitHub repository, review hours, bot name), then installs Orca and the command-line tools that are missing, prepares the Todoist board, the GitHub labels and variable, the dispatcher crontab, the CTO bot and its hourly review, and checks each piece before the next. It asks before every change outside the clone.

You only do what needs a person:

- Sign in when asked: `gh auth login`, `td auth login`, and Claude Code inside Orca.
- Paste your Todoist token into `gh secret set TODOIST_API_TOKEN` yourself; Claude never sees it.
- Create the bot in Orca (new bot, the name you chose, agent Claude) when Claude says so: Orca does not let a terminal create bots.

You need a Linux or macOS machine that stays on, since the dispatcher and the review run on it, and a GitHub repository you can push to.

## Daily use

1. Write the task in Todoist (or ask the CTO bot to). It holds the decisions and constraints, not an implementation plan.
2. Add `listo-agente`. Within ten minutes a worktree and its coordinator appear in Orca and the task moves to «Tomado por agente».
3. The coordinator asks questions only it cannot settle; answer them in its Orca chat.
4. The final PR arrives with `final-pr`; within the hour the CTO bot comments with its verdict and adds `cto-reviewed`.
5. Merge. The task moves to «Terminado».

To pause everything, comment out the crontab line and disable the automation; nothing else runs on its own.
