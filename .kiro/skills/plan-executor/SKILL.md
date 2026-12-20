---
name: plan-executor
description: Execute implementation plans from .kiro/plans/ files. Use when the user says "implement plan", "continue with plan", "execute task", or references a plan file. Runs a reviewer-agent loop after every task and enforces strict review-before-commit workflow where the user must approve every change before it gets committed.
---

## Overview

This skill defines the workflow for executing structured implementation plans. Plans live in `.kiro/plans/<name>.md` and contain numbered tasks with checkboxes, file lists, and acceptance criteria.

## Critical Rule: Never Commit Without Explicit Approval

The single most important rule: **NEVER commit changes without the user explicitly approving them.** The user signals approval by saying "continue", "commit", "looks good", "LGTM", or similar. Until then, all changes remain uncommitted.

Violations of this rule break the user's ability to review code in diff view.

## Main Session Workflow

The main session (you) orchestrates execution. You do NOT implement code directly.

### Per-task cycle

1. **Read the plan** — identify the next unchecked `[ ]` task
2. **Spawn a subagent** — pass the full task description to a `general-task-execution` subagent
3. **Wait for subagent completion** — subagent implements, runs checks, reports back
4. **Run the review loop** (see "Review Loop" below) — the `reviewer` agent reviews the uncommitted changes; findings are fixed by fix subagents and re-reviewed until the review is clean
5. **Present result to user** — briefly summarize what was done, list modified files, state the review outcome (iterations, findings fixed, anything left for the user)
6. **STOP and wait** — do NOT commit, do NOT proceed to next task
7. **On user approval** ("continue", "commit", "LGTM", etc.):
   - Confirm the last review in this cycle was clean (see "Completion gate"). If code changed after it, run the review loop again first
   - `git add <specific files>` (never `git add .`, never `review.md`)
   - `git commit -m "<short description>"`
   - Mark task as `[x]` in the plan file
   - Proceed to step 1 for next task
8. **On user feedback** (requests changes):
   - Spawn a fix subagent with the feedback
   - Run the review loop again on the new changes
   - Return to step 6

## Review Loop

Every task goes through the `reviewer` agent (`.kiro/agents/reviewer.json`) before it is shown to the user. The reviewer is read-only: it reads the plan task and the uncommitted diff, runs `bun run check`, `bun run type-check` and `bun test`, and writes `review.md` in the repository root. The main session never reviews code itself and never reads the full diff (keep the context small).

### Cycle

1. **Review.** Invoke the `reviewer` agent through `invoke_sub_agent`. The prompt names the plan file, the task id or title, and the iteration number. On later iterations also list the findings that were supposed to be fixed, so the reviewer verifies them.
2. **Read the verdict.** Read only the Verdict, Findings headings and the "Needs a decision" list of `review.md`.
3. **Clean?** The review is clean when there are no Blocking and no Should fix findings, both gates pass, and no "Needs a decision" item is open. Nice to have findings do not block; list them in the summary to the user. If clean, leave the loop.
4. **Fix.** Otherwise spawn one `general-task-execution` fix subagent. Give it the exact Blocking and Should fix findings (title, file, line, fix) and the plan's operational rules. It fixes only those findings, runs the check gates, does not commit, and reports per finding: fixed, or not fixed with the reason.
5. **Repeat** from step 1.

### Rules

- **One finding, one outcome.** Each Blocking and Should fix finding ends as fixed (the reviewer confirms it on the next pass) or as a decision for the user. The main session never closes a finding by itself and never edits `review.md` to make it pass.
- **Disagreement goes to the user.** If a fix subagent argues a finding is wrong, or a fix needs a choice the plan does not make (a public API change, a behaviour change, a deviation from a plan decision), stop the loop and ask the user with the finding, the options and a recommendation. Continue only with the answer.
- **Limit.** At most 3 review passes per task. If Blocking or Should fix findings remain after the third pass, stop, show the remaining findings and ask the user how to proceed. Do not loop forever.
- **No scope creep.** A fix subagent must not refactor beyond the finding. New findings that appear in a later pass are handled the same way; the reviewer must report them against the current diff only.
- **Review the final state.** Any change after the last review (user feedback, a manual edit, a fix) requires another pass before the task can be marked done.
- **`review.md` is a working file.** It is overwritten on every pass, never staged, never committed. Keep a short log in the summary to the user (pass number, finding counts, what changed); the plan file does not store review output.

### Completion gate

A task may be marked `[x]` only when all of these hold:

1. The user approved the change (the "continue" rule below).
2. The last review pass was clean (no Blocking, no Should fix, no open "Needs a decision"), or the user explicitly accepted the remaining findings in writing in this conversation.
3. The check gates passed in that last pass.
4. No file changed after that pass.

If the user says "continue" while findings are open, do not commit. Answer with the open findings and ask whether to fix them or to accept them explicitly.

### What "continue" means

The word "continue" (or equivalent approval) is the ONLY signal to commit and move forward. If the user says anything else — asks questions, reports bugs, gives feedback — that is NOT approval. Fix the issue first, then wait again.

## Subagent Rules

Subagents receive a task description and must:

- Implement the task completely (read files, write code, run checks)
- Run the **check gates** defined in the plan's Execution Instructions section after changes
- Leave changes **uncommitted** — never run `git commit`
- Report what was done and which files were modified
- If check gates fail on their own changes, fix them before reporting completion
- If check gates fail on pre-existing issues unrelated to the task, note them but do not fix

## Commit Conventions

- One commit per task (not per file)
- Stage specific files: `git add <file1> <file2> ...`
- Never `git add .` or `git add -A`
- Short descriptive commit message (lowercase, no period)
- Never bypass commit signing

## Plan File Format

Plans follow this structure:

```markdown
# Plan Title

## Status: Not Started | In Progress | Complete

## Problem Statement

...

## Architecture / Approach

...

## Execution Instructions

(project-specific instructions for subagents)

**Check gates** (run after every task):

1. `bun run check` (oxfmt + oxlint)
2. `bun run type-check` (tsc per workspace package)
3. `bun test` (tests across all packages)

(The exact commands vary per project — they MUST be specified here explicitly.
Subagents run these after completing each task. All must pass before reporting done.)

**Other operational notes:**
...

## Tasks

### Task 1: Description

- [ ] Sub-item 1
- [ ] Sub-item 2

**Files:** list of files to create/modify
**Acceptance criteria:** what must pass

### Task 2: ...
```

The **Check gates** section is required. Without it, subagents don't know what to run. Examples:

- `bun run check` (format check and lint)
- `bun run type-check` (tsc per workspace package)
- `bun test` (tests)

## Progress Tracking

- Mark completed tasks with `[x]` only AFTER committing, and only when the "Completion gate" of the Review Loop holds
- Update `## Status:` to `In Progress` on first task, `Complete` when all done
- Keep the plan file in sync with actual progress

## Escape Hatches

The strict one-task-at-a-time workflow has two explicit overrides:

### 1. "Commit all changes" / "commit everything"

When the user has made manual edits alongside agent work and wants everything committed together. The user may say "commit all changes", "commit everything", or "include my changes too".

**Behavior:**

- Run `git status` to see all modified/untracked files
- Present the full list to the user for confirmation
- On approval: stage all relevant files and commit with a descriptive message
- Do NOT silently include files the user didn't mention — always show what will be committed

### 2. "Complete all remaining tasks" / "finish the plan"

When the user wants all remaining tasks executed without pausing for review between each one. The user may say "complete all tasks", "finish the plan", "do all remaining", or "run through everything".

**Behavior:**

- Identify all remaining unchecked tasks
- Spawn subagents for tasks that can run in parallel (no dependencies between them)
- For tasks with dependencies, run them sequentially
- Run the Review Loop after each task (before the next dependent task starts), and once more on the combined diff at the end. Tasks running in parallel are reviewed after they all finish, since they share one working tree
- After ALL tasks complete and the final review is clean: report what was done, list all modified files
- Do NOT commit — wait for user review of the combined diff
- The user reviews once at the end and says "continue" to commit (may be one commit or one per task — ask if unclear)

**Key distinction:** This skips the per-task review pause but still requires final approval before any commit happens.

## Post-Implementation Cleanup

After all tasks in a plan are complete and committed, the main session must ask the user:

> "All tasks are done. Would you like me to run post-implementation cleanup? This will:
>
> 1. Scan for leftover `// todo:` comments introduced during this plan
> 2. Look for opportunities to simplify or refactor now that the full feature is in place"

Only run cleanup if the user agrees. If they do:

### Todo audit

Spawn a subagent to:

- Search all files modified during this plan for `// todo:` comments
- Categorize each as: **intentional** (documented future work in the plan's "Future Work" section) vs **accidental** (forgotten scaffolding, temporary workarounds)
- Report findings to user — do NOT auto-remove anything

### Simplification pass

Spawn a subagent to:

- Review all files created/modified during this plan
- Look for: duplicated code that can be extracted, overly complex logic that can be simplified now that the full picture is clear, unused imports, dead code paths
- Propose changes (not apply them) — present a summary of what could be improved

The user then decides which (if any) cleanups to apply. Same review-before-commit rules apply.

## Anti-Patterns (things you must NOT do)

1. **Committing immediately after subagent completes** — always wait for user
2. **Starting the next task before user approves current** — one task at a time (unless "complete all" escape hatch is active)
3. **Committing and moving to next task in one shot** — commit, THEN ask about next
4. **Doing implementation work in the main session** — delegate to subagents
5. **Reading large files or listing large directories in main session** — delegate to subagents
6. **Including unexpected files in a commit** — always show what will be staged, and never stage `review.md`
7. **Showing a task to the user before the review loop ran** — the user sees the result after the reviewer, not before
8. **Marking a task `[x]` with open Blocking or Should fix findings** — fix them, or get the user's explicit acceptance
9. **Fixing review findings in the main session, or editing `review.md`** — fix subagents fix, the reviewer judges
10. **Looping past 3 review passes** — escalate to the user instead
