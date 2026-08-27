# Port specs

These are the features re-applied onto a fresh t3code nightly each week. Read `weekly-port/PRD.md` first. Then implement the feature specs in order.

| Order | Spec | Status |
| --- | --- | --- |
| 0 | [weekly-port](weekly-port/PRD.md) | process — how to apply the rest |
| 1 | [notifications-v1](notifications-v1/PRD.md) | ready-for-agent |
| 2 | [handoff-v1](handoff-v1/PRD.md) | ready-for-agent — after notifications (seed-turn classification) |
| 3 | [nested-projects](nested-projects/PRD.md) | ready-for-agent |
| 4 | [manual-pr-link](manual-pr-link/PRD.md) | landed upstream (#8160) — skip the fork commit, keep only the PR-menu entry point |
| 5 | [claude-project-skills](claude-project-skills/PRD.md) | ready-for-agent |
| 6 | [github-stacked-prs](github-stacked-prs/PRD.md) | ready-for-agent — after manual-pr-link (linkedPullRequest, link actions) |
| 7 | [worktree-branch-prefix](worktree-branch-prefix/PRD.md) | ready-for-agent — one constant, independent of the rest |

Notifications and handoff have a working reference in `~/gits/dice`. Nested-projects and manual-pr-link do not — previous week's t3code commit is the only example, if one exists.
