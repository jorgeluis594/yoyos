---
name: implement-task
description: Takes a Yoyos task from request to a green pull request by chaining the product skill, the architecture skill and supervised Orca worker agents (an implementer per task, a reviewer for the sensitive ones, merged into one integration branch; or a single agent for contained work). Use when asked to implement a whole task or feature end to end, "implement-task", or to orchestrate its implementation with Orca. Do not use for a small fix one agent can do directly (use Implementation) or to only define product or architecture.
---

# Implement task

Paths are relative to this skill. The agent running this skill is the **coordinator**: it briefs workers, validates every output they produce before the flow continues, relays the founder's questions, merges and ships. It does not write the documents or edit application code itself; documents, code and every fix go to workers.

The coordinator does not need the details (exact copy, field names, code). It must understand how the affected part of the system works and what is going to change, and it validates each output at that level with [System-level validation](#system-level-validation).

This skill contains only the method. Feature state lives in the repository memory and in `docs/`; where each document goes is set by the [Documentation](../documentation/SKILL.md) skill.

## References

| File | What it contains | When to read it |
| --- | --- | --- |
| [worker-briefs.md](worker-briefs.md) | Spec templates for product and architecture writers, gate reviewers, implementer, reviewer, fix round, final verifier, documentation and CI fixer, with the fields each one takes | Before starting the first worker |
| [start-worker.mjs](start-worker.mjs) | Builds a spec from those templates and starts the worker with the model, worktree and test ports of its role | Every time a worker is started |
| Orca guides: `orca skills get orca-cli`, `orca skills get orchestration` and `orca skills get orchestration --reference references/coordinator-loop.md` | Version-matched CLI and supervised-loop rules | Before the first `orca` command |

## Coordinator economy

Every command the coordinator runs sends its whole conversation to the model again, so its cost is the number of commands times the size of what it has read. Feature runs take hundreds of commands; these rules keep both numbers low.

- **State file.** Keep `.implement-task/state.md` in the integration worktree (ignored by Git) and update it whenever something below changes, in the same command that causes the change when possible. It holds, in under 8,000 characters: the phases chosen and the one in progress; the change map; per gate, its rounds, verdicts and the consolidated answers; per task, its wave, state (implementing, in review round K, fixing, merged), dispatch ids, terminal handles, port slot and PR; decisions taken and questions answered; what is next. The conversation is compacted automatically and the file is given back to you afterwards: when you are not sure of something, read the file instead of rebuilding it from commands. It is given back automatically only when your session started in the integration worktree; otherwise read it yourself after a compaction. `.implement-task/workers.log` lists every worker started, written by the script.
- **Start workers with the script,** never by writing a spec yourself: `node .agents/skills/implement-task/start-worker.mjs <role> ...` from the integration worktree. You supply only what needs judgment (the fields of the brief). Use `worker-start` directly only for a worker no role covers.
- **Work from the `worker_done` message.** The briefs make it carry the verdict, the blockers and the answers. Open a report only for something the message lacks, and then only that part (`grep -n`, `sed -n '<from>,<to>p'`). Do not print whole drafts, reports or diffs: the gate reviewers read the drafts in full and the code reviewers read the diffs.
- **Keep outputs short.** Send the output of long commands (merges with checks, `gh pr checks`, `scripts/ci.sh`) to a file under `.implement-task/` and read its last lines. Join the commands of one decision in one call.
- **Do not do the workers' work.** No reading code to find a bug, no test runs beyond the check after a merge, no edits to application code; a failure goes to a worker with what failed.

## Steps

1. **Gather context and choose the phases.**
   - Use [Happy Memory Recall](../happy-memory-recall/SKILL.md) with the task as the goal. Read the Todoist task (`td`) and its siblings if there is one.
   - Look in `docs/drafts/` for `<topic>.md` (product) and `<topic>-technical.md` (architecture, with its implementation plan), and in `docs/` for the permanent doc of the concept. Decide per phase: an existing draft with status "definition ready to implement" or "design closed" is reused; a missing or open one is produced. A purely technical task (refactor, integration, infrastructure) skips product.
   - Choose the path. The [single-agent path](#single-agent-path) when the work stays in one area of the code (one feature folder or one screen flow), fits one session, and touches none of: money (prices, totals, payments, stock), concurrency (transactions, locks, idempotency, jobs), company isolation or permissions, a migration that changes or removes existing data, a contract between web and mobile, or an external integration. The full flow below for everything else, and whenever in doubt about those areas. Say in three lines which path and phases run and why.

2. **Prepare the integration branch.** All work for the task lives on one branch, `<topic>`, in its own Orca worktree of the same name. If the session is not in it, create it with `orca worktree create --name <topic> --no-parent --json`, which creates both, and run every later command from that path. Commit the documents there as they are closed, so child worktrees see them, and push the branch so task PRs can target it.

3. **Set up the run.**
   - `orca status --json`; kill any `orca orchestration check --wait` left from a previous session or `/clear`, since it steals deliveries.
   - `orca orchestration run-create --objective "Implement <topic> per docs/drafts/<topic>-technical.md" --json`.
   - Create `.implement-task/state.md` as described in [Coordinator economy](#coordinator-economy).
   - Workers are started with [start-worker.mjs](start-worker.mjs). It takes the topic from the branch, gives each task the test-port slot of its number (`--slot` for tasks above 9, the verifier and CI fixers), refuses a slot whose ports are in use, and saves each spec under `.implement-task/specs/`. Pass long fields as files: `--set change_map=@<file>`. `--dry-run` prints the spec without starting anything.

4. **Product** (when it runs). Start the product writer (`start-worker.mjs product-writer --set request=... --set known_context=...`) and validate its draft from its report. Rounds and the closing go to its terminal (`writer-round --round K --terminal <handle> --set observations=...`, `writer-close --doc product --terminal <handle> --set answers=...`). Then run the [review gate](#review-gates) with a UX/UI reviewer and a product reviewer. When both approve, send the consolidated answers to the same worker to close the document and commit it. The founder is not asked.

5. **Architecture** (when it runs). Same cycle with `architecture-writer` (and `writer-close --doc architecture`), taking the closed product document as input, and a review gate with one design reviewer, who also covers performance.

   Once both review gates approve, implementation proceeds without asking for confirmation.

6. **Run each wave.** For every ready task of the wave, at once:
   - Implementer in a new child worktree `<topic>-tN`:
     `node .agents/skills/implement-task/start-worker.mjs implementer --task N --set title="<title>" --set merged="<tasks and commits already in the base>" --set parallel="<sibling tasks and the files they own>"`
   - Wait with `orca orchestration check --wait --types "worker_done,escalation,question" --timeout-ms 580000 --json` (under the Bash 600 s limit), process every message, then `--ack <delivery_id>`. Answer questions with `orchestration reply`. A question about product behavior that the documents do not answer goes to a fresh product reviewer (product reviewer brief, with the question as its only item) and is written into "Questions decided by the review gate" of the product draft with its answer; everything else the coordinator answers and, if it changes the design, writes into the technical document.
   - A task marked `Review: final` in the plan has no reviewer: when its implementer reports done with its checks green, go to the merge below. A task marked `Review: own`, or with no mark, is reviewed as follows.
   - When its implementer reports done, start a reviewer in the same worktree (the script keeps it open for later rounds) and keep the implementer's terminal for fix rounds: `start-worker.mjs reviewer --task N --retain <implementer dispatch id> --set notes="<deviations the implementer declared>"`. The reviewer uses the [Review changes](../review-changes/SKILL.md) skill and, when it rejects, delivers an approach and plan for every blocker.
   - If the reviewer rejects, send a fix round to the same implementer terminal: `start-worker.mjs fix-round --task N --round K --terminal <handle>` (it applies every blocker of the previous report; `--set findings=...` to leave one out, `--base-moved` when the integration branch advanced). Then the same reviewer, on its terminal, with `start-worker.mjs reviewer --task N --round K --terminal <reviewer handle>`, which checks the previous blockers and reviews only what changed since the commit that report names. Repeat until approved. After three rejected rounds, or if a worker repeats the same attempt twice or stays blocked, ask it for its state, help it unblock; if still stuck, report to the founder.
   - On approval, or on done for a `Review: final` task: push `<topic>-tN` and open its PR against the integration branch (`gh pr create --base <topic> --head <topic>-tN`, without the `final-pr` label) with the task, the reviewer's verdict when it had one and the checks run. Conflicts go through a worker if they touch logic (a trivial one the coordinator may resolve). Merge it with `gh pr merge <n> --merge` (CI only runs on PRs to `main`, so the checks are the local ones), pull the integration branch and run `scripts/ci.sh --fast main > .implement-task/ci-tN.log 2>&1; tail -n 15 .implement-task/ci-tN.log` there. Then `worker-release` the implementer and its reviewer and remove the task's worktree with `orca worktree rm --worktree "id:<repoId>::<worktreePath>" --json`; if it has uncommitted or unpushed work, stop and report instead of using `--force`.
   - Start the next wave from the updated integration branch. A task in a later wave never starts before its dependencies are merged.

7. **Verify the whole branch through a worker.** Start a final verifier on the integration worktree (`start-worker.mjs verifier --slot N`, with `--ui` when the branch changes UI) that runs `scripts/ci.sh`, integration and E2E, and walks every product acceptance criterion (web and mobile) against the code. When the branch changes UI, it also captures screenshots of every new or changed screen and state with test data. Failures go to fix workers, then the verifier runs again. The coordinator never reports "not run" checks: it delegates them.

8. **Ship.** Start a documentation worker on the integration worktree (`start-worker.mjs documentation`): it promotes the drafts into the permanent doc of the concept and deletes them, following the [Documentation](../documentation/SKILL.md) skill, and commits. Validate its output like any other. Merge `origin/main` into the integration branch (conflicts through a worker), rerun the affected checks, push, open one PR to `main` following AGENTS.md with the label `final-pr` (`--label final-pr`; if the PR already exists or is reopened, `gh pr edit <n> --add-label final-pr`), ending its title with `[td:<task-id>]` when the task comes from Todoist (merging it moves the task to Terminado through `.github/workflows/todoist-done.yml`), with the validation evidence (checks run with results, the verifier's per-criterion evidence and device results) in its description. The description must also include:
   - **Design documents:** links to the product and technical drafts as GitHub permalinks to the last commit that still contains them (`https://github.com/jorgeluis594/yoyos/blob/<sha>/docs/drafts/<topic>.md`, same for `-technical.md`), since the documentation worker deletes them in this PR, plus the path of the permanent doc they were promoted into, and a line per review gate with its rounds and verdict.
   - **Decisions for the founder to confirm:** every question decided by a review gate (and every product question answered during implementation), one line each with the answer, who decided it and the reason, linking its section in the draft permalink. The founder's approval of the PR is the final approval of these decisions.
   - **Screenshots** when the branch touches UI (web or mobile): the verifier's images, embedded with a caption per screen and state. Commit them to the `pr-assets` branch (orphan, never merged; create it if missing) under `<topic>/` from a separate worktree, push it, and embed them as `https://raw.githubusercontent.com/jorgeluis594/yoyos/pr-assets/<topic>/<file>.png`. The repository is public: screenshots show only test data. A PR that touches UI is not opened without them.

   Then watch `gh pr checks <n> --watch`. A red CI goes to a CI-fixer worker in a new child worktree (`start-worker.mjs ci-fixer --round K --slot N --set pr=<n> --set run_id=<id>`), merged back like a task; push and watch again, repeating until every check is green. The flow is not done, and nothing is reported as finished, while the final PR's CI is red or pending. Set `orca worktree set --worktree active --pr <n> --workspace-status in-review --json`. Merging to `main` deploys to testing, so only the founder authorizes it: the coordinator leaves the PR green and merges only on the founder's explicit yes.

9. **Close.** Comment the PR link on the Todoist task (it moves to Terminado on merge, not before), record durable decisions with [Happy Memory Maintainer](../happy-memory-maintainer/SKILL.md), and confirm `worker-list --run <run_id> --terminal-state reclaimable --json` returns none. Report: PR link and CI state, the review gates' rounds and verdicts, per task its outcome, review rounds and commits, checks run with results, what was left out and why, the deferred risks the writers listed (the founder decides whether they become Todoist tasks), and the memory outcome.

## Single-agent path

One agent defines, implements and tests the work on the integration branch; there are no writers, review gates, task worktrees or code reviewers. A review per stage costs more than it catches on work without money, concurrency or isolation at stake, and one agent keeps the context that a team would relearn per task.

1. Steps 1 to 3 as above.
2. Start it: `node .agents/skills/implement-task/start-worker.mjs solo --slot 1 --set request="<task or Todoist id>" --set known_context="<three lines>"`. Wait and answer as in step 6. When it sends a product draft's change map and questions, answer them from the task, the memory and the current docs (a business rule none of them settles goes to the founder), and it implements.
3. If it reports that the work touches one of the areas that exclude this path, stop it and continue with the full flow from its commits.
4. On done, continue with steps 7 to 9: the final verifier is the one check of the finished work; the documentation worker runs only when a draft was written.

## System-level validation

Applied by the coordinator to every output: product draft, technical draft, implementer report, reviewer verdict, verifier report.

1. **Change map.** In ten lines or fewer: how the affected part of the system works today, what changes (screens and flows, use cases, data and migrations, contracts between web and mobile, events and jobs, permissions) and what stays the same. The writers deliver it in their report; for the other outputs, update it from the `worker_done` message. If a report does not let you hold the map, it is unclear: reject. Keep the map in the state file, update it with each validated output, pass it to the reviewers of each gate and include it in the final PR description.
2. **Consistency.** Nothing contradicts the repository memory or current documents, nothing already discarded is re-proposed, and what the task leaves out stays out, with the meeting point defined.
3. **Completeness.** Product: every actor, state and failure the task implies has its behavior. Architecture: every product behavior and acceptance criterion maps to a use case, a test title and a slice of the implementation plan. Implementation: the report matches the task's scope and the map, with checks run and their results; a change outside the map goes back to the worker, or into the technical document first if the design was wrong. Review: an approval with design findings or unchecked criteria is not an approval. Documentation: the permanent doc follows the Documentation skill and keeps every still-valid rule of the drafts, and the drafts are deleted.
4. **Verdict.** Approve, or send numbered observations to the same worker for another round. Each observation states what is missing or inconsistent, never how to word or code it. After three rounds without approval, report to the founder.

## Worker models

[start-worker.mjs](start-worker.mjs) starts every worker with `--agent claude` and the model of its role, from this table. A task is **simple** when the worker executes something already decided, without designing or judging: the spec, the technical document, a reviewer's observation or a failing check already says what must change or what must be run, and the worker only carries it out and reports. Simple tasks run on Sonnet; designing and judging run on Opus, except UX/UI validation.

| Role | Kind | Model |
| --- | --- | --- |
| Implementer (slice of the technical plan) | Simple | `claude-sonnet-5-5` |
| Fix round (reviewer's numbered observations) | Simple | `claude-sonnet-5-5` |
| CI fixer (red check on the final PR) | Simple | `claude-sonnet-5-5` |
| Conflict resolver (merge conflicts that touch logic) | Simple | `claude-sonnet-5-5` |
| Final verifier (run checks, walk criteria, capture screenshots) | Simple | `claude-sonnet-5-5` |
| Documentation worker (promote drafts, delete them) | Simple | `claude-sonnet-5-5` |
| UX/UI reviewer | UX/UI validation | `claude-sonnet-5-5` |
| Product writer, architecture writer | Design | `claude-opus-5-5` |
| Single agent (defines, implements and tests contained work by itself) | Design | `claude-opus-5-5` |
| Code reviewer, product reviewer (also for product questions during implementation), design reviewer (covers performance) | Review | `claude-opus-5-5` |
| `approach-planner` agent (started by the code reviewer inside its own session) | Design | `claude-opus-5-5`, set in `.claude/agents/approach-planner.md` |

Compaction windows come from `apps/core/scripts/worktree-claude-settings.json`, per model: 200k for Opus (coordinator and reviewers) and 400k for Sonnet (implementers and the other simple roles). The two writers are the exception: the script starts them in their own terminal with a 400k window, because a writer holds a whole draft; close that terminal with `orca terminal close --terminal <handle>` once the document is closed.

A fix round reuses the implementer's terminal, so it keeps its Sonnet model. A worker that is not in the table runs on Sonnet when its task is simple by the rule above, and on Opus when it must decide a design or approve someone else's work.

## Review gates

The product and technical drafts are approved by reviewer workers, not by the founder. A reviewer starts with no conversation history, so its first spec carries everything it needs; every later round goes to the same reviewer, which keeps what it read.

| Gate | Reviewers (briefs in [worker-briefs.md](worker-briefs.md)) |
| --- | --- |
| Product | UX/UI reviewer and product reviewer |
| Architecture | Design reviewer, who also covers performance and adds its implementation notes to the draft |

1. After the coordinator's own [validation](#system-level-validation) of the draft, start the reviewers of the gate at once on the integration worktree, each as a new worker: `start-worker.mjs gate-ux` and `gate-product`, or `gate-design` alone, with `--round K --set change_map=@<file> --set questions=@<file> --set decided=@<file>` (the writer's "Questions" and "Decided unless objected" blocks).
2. Each reviewer reports blockers, suggestions and an answer, with its reason, to each question. The coordinator consolidates: with one reviewer its answer stands; with two, questions where both agree take that answer and on disagreement it takes the answer consistent with the repository memory and current documents, or else the more conservative one, and records why.
3. If either reviewer has blockers, send them with the consolidated answers to the same writer as a new round, then send the new version to the same reviewers on their terminals (`start-worker.mjs gate-<role> --round K --terminal <handle> --set changes="<what the writer changed and the consolidated answers>"`). Repeat until every reviewer of the gate approves with no blockers. After three rounds without approval, or if a blocker needs a business decision no document or memory settles, report to the founder.
4. On approval, `worker-release` the gate's reviewers (the script keeps them open for later rounds) and send the answers and accepted suggestions to the writer to close the document. The design reviewer writes its performance notes into the plan tasks of the technical draft itself, so they need no round with the writer. The questions are not removed: the document keeps each one in "Questions decided by the review gate" with its answer, who decided it (which reviewer, or the coordinator on disagreement), the reason and the discarded alternatives, because the founder confirms them in the final PR. Keep each gate's rounds and verdicts for the final PR.

## Guardrails

- Workers do not merge, rebase, push, `git stash` or open PRs; they touch only their task's scope and never `AGENTS.md`, skills or unrelated files. The coordinator merges and ships.
- The coordinator loop does not end until the final PR to `main` has every CI check green. While a check is red or pending it keeps fixing through CI-fixer workers and watching; it never closes the turn, reports done or hands the red PR back to the founder. It stops early only when the same failure survives three fix rounds or the fix needs a founder decision, and then reports exactly that.
- The coordinator removes the Docker resources of worktrees that no longer exist without asking: `bash apps/core/scripts/teardown-worktree.sh <deleted-worktree-path>` for each one, then keeps launching. On "out of networks" or port clashes, clean those first. Never touch the resources of a live worktree or the main checkout's `yoyos` project, nor run `docker prune`.
- Do not commit generated test artifacts (`.impeccable/review/*.png`, `apps/core/newrelic_agent.log`, Playwright output).
- Heartbeats and keepalives are acked in bulk without a reply. Do not message a settled dispatch; start a new one on its terminal.
- With the host under heavy load (flaky timeouts), run fewer workers per wave and ask workers to use `--no-file-parallelism`.
- A message from the founder mid-run is applied to the remaining work and, if it is a durable rule, recorded in memory.
