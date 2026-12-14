# Worker briefs

Each spec is self-contained: the worker has no conversation history. The coordinator does not write specs by hand: [start-worker.mjs](start-worker.mjs) builds them from the blocks below and starts the worker. Each block is a fenced `text` block after a `<!-- brief: <name> -->` marker; `{{field}}` is filled by the script or by the coordinator with `--set field=<text>` or `--set field=@<file>`, and a line that starts with `{{?field}}` is kept only when that field is given.

Fields the script fills by itself: `topic`, `integration` (the integration branch), `task` (number), `round`, `prev_round`, `slot`, `state_dir`. The rest are listed per brief.

## Common block

Code workers (implementer, reviewer, verifier, CI fixer) get the four blocks. Document workers (writers, gate reviewers, documentation) get only context and the document constraints.

<!-- brief: common-context -->
```text
CONTEXT: Yoyos monorepo. Read AGENTS.md and follow it (happy-memory-recall before designing; happy-memory-maintainer before reporting when business rules or contracts change; database-migrations skill for schema changes; Implementation and Testing skills). Documents: docs/drafts/{{topic}}.md (product), docs/drafts/{{topic}}-technical.md (design and implementation plan, normative). Integration branch: {{integration}}.
```

<!-- brief: common-constraints -->
```text
CONSTRAINTS: Work only in your worktree and branch. Do only your task; sibling tasks run in parallel on other branches, so keep edits to shared files minimal and say which ones you touched. Do not merge, rebase, push, use git stash or open PRs. Do not edit AGENTS.md, skills or unrelated files. Do not commit generated artifacts (.impeccable/review/*.png, logs, Playwright output). Never delete Docker networks, volumes or containers; if Docker fails, report it with `ask`.
```

<!-- brief: common-constraints-documents -->
```text
CONSTRAINTS: Work only in your worktree and branch. Do only your task; sibling tasks run in parallel on other branches, so keep edits to shared files minimal and say which ones you touched.
```

<!-- brief: common-questions -->
```text
QUESTIONS: If the design is ambiguous or wrong, or you are blocked after two attempts, ask the coordinator with the `ask` command of your preamble instead of guessing.
```

<!-- brief: common-test-isolation -->
```text
TEST ISOLATION: Always export CORE_TEST_PORT=556{{slot}}0 MAILPIT_SMTP_PORT=116{{slot}}0 MAILPIT_UI_PORT=186{{slot}}0 CORE_E2E_PORT=46{{slot}}0 before tests. When finished run `docker compose -f compose.yaml --profile test down` from apps/core.
```

## Product writer

Fields: `request` (the task, or its Todoist task id), `known_context` (three-line summary of what the task asks, what exists and what is out of scope).

<!-- brief: product-writer -->
```text
TASK: define {{request}} at the product level following the Product skill (.agents/skills/product/SKILL.md), and write docs/drafts/{{topic}}.md. Do not implement.
KNOWN CONTEXT: {{known_context}}
REPORT (worker_done): document path, the "Questions" block and the "Decided unless objected" list exactly as the skill delivers them, and a change map in ten lines or fewer: how the affected part of the system works today, what changes (screens and flows, permissions, business rules) and what stays the same. Do not ask the founder anything yourself; the coordinator takes the questions to the review gate.
```

## Architecture writer

Same restrictions as the product writer. No fields.

<!-- brief: architecture-writer -->
```text
TASK: design docs/drafts/{{topic}}.md (closed product definition) following the Architecture skill (.agents/skills/architecture/SKILL.md), and write docs/drafts/{{topic}}-technical.md including its implementation plan. Do not write a tasks document. Do not implement, create migrations or code files.
The implementation plan must show the waves (which tasks run in parallel after which) and give each task scope, out of scope, acceptance criteria, test titles, dependencies, its files and its review mark (own or final), in as few tasks as Step 9 of the guide allows, saying how many and why not fewer.
REPORT (worker_done): the path, the "Questions" block and the "Decided unless objected" list, the implementation plan as one line per task (number, title, wave, dependencies, review mark), and a change map in ten lines or fewer: how the affected part of the system works today, what changes (use cases, data and migrations, contracts between web and mobile, events and jobs, permissions) and what stays the same. Do not ask the founder anything yourself.
```

## Writer rounds and closing

Sent to the writer's own terminal (`--terminal`), for either writer. `skill` is filled by the script (Product or Architecture). Fields: `observations` (numbered list) for a round; `answers` (answers and accepted suggestions) for the closing.

<!-- brief: writer-round -->
```text
ROUND {{round}}: address these observations from the coordinator: {{observations}}
Report as before.
```

<!-- brief: writer-close -->
```text
REVIEW ANSWERS (approved by the review gate, act on them as the founder's answers): {{answers}}
Close the document as in step 6 of the {{skill}} skill (skip Todoist; the coordinator updates it), keeping every question in "Questions decided by the review gate" with its answer, who decided it, the reason and the discarded alternatives, and commit it. Report the commit.
```

## Gate reviewers

All three use the same frame with their own focus; the design reviewer also covers performance and writes its performance notes into the draft itself. `role`, `draft`, `guide`, `builds_on`, `gate` and `focus` are filled by the script. Fields: `change_map`, `questions` (the writer's block), `decided` (the writer's list). A later round goes to the same reviewer's terminal (`--round K --terminal <handle>`) with the round block; field: `changes` (what the writer changed and the consolidated answers).

<!-- brief: gate-reviewer -->
```text
REVIEW-ONLY TASK: you are the {{role}} reviewer of {{draft}}. You replace the founder's approval, so review as the person accountable for the result. Do not edit or commit.
Read the draft in full, the guide of its skill ({{guide}}), the documents it builds on{{builds_on}} and the code it touches. Use happy-memory-recall for prior decisions.
CHANGE MAP: {{change_map}}
QUESTIONS FROM THE WRITER: {{questions}}
DECIDED UNLESS OBJECTED: {{decided}}
FOCUS: {{focus}}
REPORT: write gate-{{gate}}-{{role_slug}}-r{{round}}.md with (1) numbered findings: section, blocker or suggestion, what is wrong or missing and why it matters, never the rewording; (2) per question: your answer and reason; (3) objections to the decided list. worker_done --outcome succeeded with "APPROVED" when there are no blockers, otherwise --outcome failed with "REJECTED", and in the message the numbered blockers in one line each and your answer to each question; --report-path gate-{{gate}}-{{role_slug}}-r{{round}}.md.
```

<!-- brief: gate-round -->
```text
ROUND {{round}} of your review of {{draft}}, in this same session: you keep what you read. Still review-only, with the same exception your focus gave you, if any.
The writer changed the draft after round {{prev_round}}: {{changes}}
Read what changed (`git log -p` of the draft since your last read, then the sections it touches). Confirm each blocker of your previous report is resolved and review the changes with the same focus. A new finding on a part that did not change is a blocker only when it breaks the feature, loses data or crosses company isolation; otherwise it is a suggestion.
REPORT as before, in gate-{{gate}}-{{role_slug}}-r{{round}}.md, with the same worker_done rules and --report-path.
```

<!-- brief: focus-ux -->
```text
every flow is complete for web and mobile, with entry points, empty, loading, error and success states; the user always knows what happened and what to do next; copy is clear and consistent with existing screens; reuses existing components and patterns; accessibility (labels, contrast, touch targets); nothing asks for more steps or data than the goal needs.
```

<!-- brief: focus-product -->
```text
the definition solves the task's problem for the business selling through social media; every actor, permission, state and failure has its behavior; acceptance criteria are verifiable; scope is the smallest that delivers value, with what is left out and its meeting point; no contradiction with memory, current docs or business rules; edge cases with money, stock and company isolation.
```

<!-- brief: focus-design -->
```text
every product behavior and acceptance criterion maps to a use case, test title and plan task; layering per docs/architecture.md and docs/programming-style.md (pure domain, explicit dependencies, infrastructure adapters, Zod at JSON boundaries, Result); contracts between web and mobile in shared/; transactions and idempotency; company isolation and RLS; migrations safe per the database-migrations skill; observability; the plan's waves and dependencies let tasks run in parallel without touching the same files; the plan has no task that Step 9.2 or 9.3 of the guide would join to another (one use case without a migration or screen of its own, the same folders as a sibling, a blocker with a single dependent) and none above some 1,500 expected lines, and each task lists its files; every task that touches money (prices, totals, payments, stock), concurrency (transactions, locks, idempotency, jobs), company isolation or permissions (RLS, roles, sessions), a migration that changes or removes existing data, a contract between web and mobile, or an external integration is marked `Review: own`, and no task is marked own without one of those reasons. Performance: for every read and write path, the queries it issues: N+1 patterns (queries inside loops, per-row lookups, lazy relations in lists), missing or wrong indexes for each filter, join, sort and uniqueness rule, including company_id leading composite indexes; unbounded lists without pagination; over-fetching; work inside transactions that holds locks; locking migrations on large tables; mobile payload size and request count per screen. A performance point that leaves the design as it is (an index to add, a query to batch, a list to paginate, a lock to shorten) is not a blocker and does not go back to the writer: write it yourself in the draft, as an "Implementation notes" line under the plan task it belongs to, so its implementer applies it. This is the one exception to review-only: touch nothing else in the draft, commit only that file, and list the notes you added in the report. It is a blocker only when fixing it changes the data model, a contract or the split into tasks.
```

## Implementer

Fields: `title`, `merged` (tasks and commits already in the base; default "nothing"), `parallel` (sibling tasks and the files they own; default "none").

<!-- brief: implementer -->
```text
TASK: T{{task}} "{{title}}" of the implementation plan in docs/drafts/{{topic}}-technical.md. Read its Scope, Out of scope, Acceptance criteria, Files, Tests and the design sections it references, and implement exactly that. Start from the files it lists and the pattern it names; explore further only for what they do not answer.
ALREADY MERGED IN YOUR BASE: {{merged}}
RUNNING IN PARALLEL: {{parallel}}
METHOD: write the listed tests first, then the code. Commit per logical unit (Implementation skill).
ACCEPTANCE: lint, typecheck and unit tests of every app you touched pass; integration tests pass when persistence or contracts changed; E2E when the task lists it, plus the existing E2E and integration files of every screen and endpoint you changed, updated when your change makes them fail.
RULES: user-facing texts go through i18n. Controls come from the design system (web apps/core/app/components/ui/, mobile apps/mobile/src/components/ui/): the ui Combobox for a search with results, the ui Select, the ui Button.
REPORT (worker_done): branch, commits, each check command with its result, deviations from the design with the reason, known debt. Use --files-modified.
```

## Single agent

For the [single-agent path](SKILL.md#single-agent-path). `--slot N` gives its test ports. Fields: `request` (the task, or its Todoist task id), `known_context` (three lines: what the task asks, what exists, what is out of scope).

<!-- brief: solo -->
```text
TASK: deliver {{request}} on this branch ({{integration}}) by yourself, from definition to committed code. No other worker implements or reviews it, so the result is yours.
KNOWN CONTEXT: {{known_context}}
GOAL: the behavior works end to end for the business selling through social media, with tests that would fail without it, and the checks green.
DEFINITION FIRST: when the request leaves open what an actor sees or what a rule does, write docs/drafts/{{topic}}.md with the Product skill, commit it, and send the coordinator its change map and questions with `ask`; implement once it answers. When the request already says it, skip the draft. Write no technical draft: decide the design as you implement, following docs/architecture.md and docs/programming-style.md.
STOP AND ASK the coordinator if the work turns out to touch money (prices, totals, payments, stock), concurrency (transactions, locks, idempotency, jobs), company isolation or permissions (RLS, roles, sessions), a migration that changes or removes existing data, a contract between web and mobile, or an external integration: that work goes through the full flow.
RULES: user-facing texts go through i18n. Controls come from the design system (web apps/core/app/components/ui/, mobile apps/mobile/src/components/ui/): the ui Combobox for a search with results, the ui Select, the ui Button.
DONE WHEN: `scripts/ci.sh --fast main` passes, and so do the integration and E2E files of the screens and endpoints you changed. Commit per logical unit.
REPORT (worker_done): commits, each check command with its result, what you decided and why in five lines or fewer, known debt. Use --files-modified.
```

## Reviewer

Round 1 uses the first block and starts a new reviewer; later rounds go to that reviewer's terminal (`--round K --terminal <handle>`) with the re-review block. Fields: `notes` (deviations the implementer declared; default "none declared") for round 1; `sha` (the commit the previous report reviewed) for later rounds, which the script reads from the previous report when it is not given.

<!-- brief: reviewer -->
```text
REVIEW-ONLY TASK for T{{task}} in this worktree (branch {{topic}}-t{{task}}). Validate, do not edit or commit.
Review `git diff {{integration}}...HEAD` with the review-changes skill against T{{task}} in the implementation plan of docs/drafts/{{topic}}-technical.md and the design. Run the checks with your ports. A control built by hand where the design system has one (inline result lists instead of the ui Combobox, native `<select>` instead of the ui Select, ad-hoc buttons) is a blocker.
COORDINATOR NOTES — deviations declared by the implementer: {{notes}}
REPORT: write review-t{{task}}-r{{round}}.md in the skill's report format (verdict, numbered findings, approach and plan when rejected, checks run, commit reviewed). worker_done --outcome succeeded with "APPROVED" when there are no blockers, otherwise --outcome failed with "REJECTED" and the numbered blockers in one line each; --report-path review-t{{task}}-r{{round}}.md.
```

<!-- brief: re-reviewer -->
```text
RE-REVIEW of T{{task}} after fix round {{round}}, in this same session: you keep what you read. Still review-only: do not edit or commit. Follow "Re-review after a fix round" of the review-changes skill: your previous report review-t{{task}}-r{{prev_round}}.md, commit it reviewed {{sha}}. Confirm each of its blockers is fixed and review only `git diff {{sha}}..HEAD` against T{{task}} in the implementation plan of docs/drafts/{{topic}}-technical.md and the design. Run the checks with your ports.
REPORT: write review-t{{task}}-r{{round}}.md in the skill's report format (verdict, numbered findings, approach and plan when rejected, checks run, commit reviewed). worker_done --outcome succeeded with "APPROVED" when there are no blockers, otherwise --outcome failed with "REJECTED" and the numbered blockers in one line each; --report-path review-t{{task}}-r{{round}}.md.
```

## Fix round

Sent to the implementer's terminal (`--terminal`). `round` is the round of the fix (2 after the first rejection). Fields: `findings` (default: every blocker of the previous report), `rerun` (exact commands; default: the checks the report lists as red plus the tests that cover what the fix touches); `--base-moved` adds the merge line.

<!-- brief: fix-round -->
```text
ROUND {{round}} for T{{task}}. Apply only these findings from review-t{{task}}-r{{prev_round}}.md, verifying each against the current code first and following the reviewer's approach and plan in that file: {{findings}}
Do exactly this and nothing more; if the approach does not hold against the code, say why and what you did instead.
{{?base_moved}}First run `git merge {{integration}}`.
Then rerun: {{rerun}}
REPORT as in the implementer task, per finding: fixed or why not.
```

## Final verifier

`--ui` adds the screenshots line.

<!-- brief: verifier -->
```text
VERIFY the integration branch {{integration}} in this worktree. Do not edit application code.
Run `scripts/ci.sh --fast main` (lint, typecheck, deps:check, knip, unit and mobile tests), `sh scripts/run-tests.sh integration` and `sh scripts/run-tests.sh e2e` in apps/core. Then walk every acceptance criterion of docs/drafts/{{topic}}.md (web and mobile) and say for each where it is satisfied or that it is missing.
{{?ui}}SCREENSHOTS: capture every new or changed screen and state (empty, error and success included) with the tools of the repository, not with scripts of your own, named <platform>-<screen>-<state>, and look at each image before reporting. Web: write apps/core/tests/capture/{{topic}}.capture.ts after the model example.capture.ts, with the helpers of tests/capture/capture.ts; it prepares its test data like an E2E spec, so reuse tests/e2e/fixtures.ts and the helpers of the specs that already reach those screens; run it from apps/core with `CAPTURE_DIR={{state_dir}}/screenshots sh scripts/run-tests.sh capture tests/capture/{{topic}}.capture.ts`. Mobile: on the Android emulator, never Expo web. `apps/mobile/scripts/emulator.sh start` opens this worktree's app against this worktree's core (seed account demo@yoyos.local / demo-password-123; create the data the screens need through the app or the core API); move with `emulator.sh screen`, `emulator.sh tap "<text>"` and `orca emulator` (type, gesture, button), save with `CAPTURE_DIR={{state_dir}}/screenshots apps/mobile/scripts/emulator.sh shot <name>`, and finish with `emulator.sh stop`. There is one emulator: if `start` says another checkout holds it, ask the coordinator. The capture file and the images are ignored by Git; do not commit them. Never show real customer data.
REPORT: write {{state_dir}}/verify-r{{round}}.md with each command and its result, each criterion with its evidence, the screenshot files with a one-line caption each, and the failures with file:line, written so the coordinator can paste it into the PR description. worker_done with the failures in one line each, or "ALL GREEN"; --outcome failed if anything fails or is missing; --report-path {{state_dir}}/verify-r{{round}}.md.
```

## Documentation

No fields.

<!-- brief: documentation -->
```text
TASK: promote docs/drafts/{{topic}}.md and docs/drafts/{{topic}}-technical.md following the Documentation skill (.agents/skills/documentation/SKILL.md): rewrite their still-valid rules and decisions, as implemented on this branch, into the permanent doc of the concept in docs/ (update the existing one without losing detail), then delete both drafts. Commit. Do not edit application code.
REPORT (worker_done): permanent doc path, what was rewritten and what was left out and why, the commit.
```

## CI fixer

Fields: `pr`, `run_id`.

<!-- brief: ci-fixer -->
```text
CI FAILED on PR #{{pr}} (branch {{integration}}). Read `gh run view {{run_id}} --log-failed`, reproduce locally with your ports, fix the cause (not the test, unless the test is wrong, which you must justify), and commit. Do not push.
REPORT: cause, fix, commits and the commands that now pass.
```
