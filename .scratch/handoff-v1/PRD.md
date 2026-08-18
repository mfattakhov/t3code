# Handoff v1 — agent-driven thread handoff (`t3:handoff` skill, `t3 handoff` CLI, `POST /handoff`)

Status: ready-for-agent
Short: Handoff v1

This spec is synthesized from a working reference implementation in `~/gits/dice` (commit `1d76f6294`, ADR `docs/adr/0002-agent-driven-handoff.md`, design record `.scratch/d-v1/issues/17-claude-handoff-build.md`). It is re-applied to a fresh t3code nightly each week: prefer rebasing/porting the previous week's commit; rebuild from this spec only when conflicts are structural. All `d`/`dice` naming from the reference becomes `t3` — the skill is invoked as `t3:handoff`, the CLI verb is `t3 handoff`, and the injected env vars are `T3_`-prefixed.

## Problem Statement

As a user, my agent sessions fill their context window before the work is done. Today "continue this in a fresh thread" is manual: I re-explain the goal, dig up file paths and decisions, and paste them into a new thread — losing detail every time, at exactly the moment the old session knows the work best and I want to be hands-off.

## Solution

The user (or the agent itself, when it notices context pressure) triggers a **handoff**: the live agent — which already holds the full working context natively — composes a name and a first-message-quality summary for a successor thread and calls one CLI command. The server creates a new thread in the same project, seeds it with the summary as its first user message, starts it immediately in the background, and records lineage on both threads. The user gets a confirmation with a link to the child in the parent's transcript; the child shows up in the sidebar like any thread they started themselves.

## User Stories

1. As a user, I want to tell my agent "hand this off to a fresh thread", so that work continues past context exhaustion without me writing the recap.
2. As a user, I want to give an optional focus ("hand off just the remaining test failures"), so that the successor is scoped to what's next, not a rehash of everything.
3. As a user, I want the live agent to write the summary itself, so that the recap is grounded in the session's actual native context rather than a lossy reconstruction.
4. As a user, I want the summary to reference files, commits, and docs by path or hash instead of inlining them, so that the child's context window starts lean.
5. As a user, I want the summary to state what was tried and ruled out, the current state, and concrete next steps, so that the successor doesn't repeat dead ends.
6. As a user, I want a "suggested skills/tools" section drawn from what actually helped in the session, so that the successor starts with the right instruments.
7. As a user, I want secrets, tokens, and credentials kept out of the summary by instruction, so that a handoff doesn't leak into a persisted message and a new prompt.
8. As a user, I want the child thread started immediately in the background without a review step, so that handoff is one ask and zero babysitting.
9. As a user, I want the child's title to be the name the agent chose (naming the destination, not "continuation of…"), and I want auto-titling to never overwrite it, so that the sidebar stays legible.
10. As a user, I want the child to inherit the parent's model, permission mode, and interaction mode, so that "continue this work, fresh" preserves how I was working.
11. As a user, I want the child to be a first-class thread — sidebar, inbox status, notifications identical to a thread I typed myself, including a turn-completed notification when its seed turn finishes — so that background handoffs don't fall into a second-class limbo.
12. As a user, I want the parent thread left completely untouched (no auto-settle, no auto-snooze, no injected meta-turn), so that handoff never surprises me with inbox state changes or wasted context.
13. As a user, I want a confirmation message in the parent with the child's title, id, and URL, so that I have a receipt and a one-click jump.
14. As a user, I want lineage recorded on both threads (created-from / handed-off-to, with cross-thread links in the work log), so that I can trace where work came from and went.
15. As a user, I want the handoff to fail loudly in the parent transcript if the server rejects it, so that a failed handoff never masquerades as a successful one.
16. As a maintainer, I want the server to derive the parent thread's identity from the caller's credential rather than trusting anything the agent claims, so that lineage cannot be spoofed and no new auth surface is invented.
17. As a maintainer, I want handoff to work identically whether the server is reached locally, over the tailnet, or through a tunnel, so that remote-first setups aren't second-class.

## Implementation Decisions

All decisions below were settled in the reference implementation (the design act deliberately overturned an earlier server-side-summarizer recommendation).

**Agent-driven, not server-summarized.** There is no server-side summarizer, no text-generation op, no transcript replay. The server ships a `handoff` skill inside a T3-owned local SDK plugin injected into every Claude session (SDK `plugins` option), invoked plugin-qualified as `t3:handoff`. The live agent composes `{name, summary}` itself and runs the CLI. This deletes the four hard risks of the summarizer shape in one move: the summarization timeout on long sessions, the config-dir/instance-resolution trap, untracked token spend, and the lossy projection fallback. Skill prompt rules carry the quality bar: name the destination; goal first, then context; reference-don't-duplicate; tried-and-ruled-out, current state, next steps; suggested skills/tools; best-effort redaction.

**Invocation contract.** The skill runs `"${T3_CLI:-t3}" handoff --name "<name>"` with the summary on stdin via heredoc. `T3_CLI` must be a single executable path — the plugin ships a `bin` shim that locates the server entrypoint relative to itself — never a "runtime + script" pair, because zsh does not word-split unquoted parameters (a real exit-127 bug in the reference). The skill keeps the quotes exactly. On success the CLI prints the child's title, id, and URL for the agent to relay; on failure the agent reports the error output and must not retry with made-up credentials or fabricate a confirmation.

**Transport and auth.** The CLI calls `POST /handoff` on the running server — a plain HTTP route (one `fetch`), not a WS RPC; the WS handshake machinery would be pure overhead for a single request. It finds and authenticates to the server via env injected at session spawn by the provider adapter: `T3_SERVER_ORIGIN`, `T3_THREAD_ID`, `T3_SERVER_TOKEN`, `T3_CLI`. The token is the session's existing MCP bearer credential from the session registry — already per-thread, already expiring, already revoked when the session stops. The server resolves the token back to the parent thread, so **lineage identity comes from the credential**, not from anything the agent claims (`T3_THREAD_ID` is informational). Rejected alternative: the CLI self-issuing tokens from the shared state directory (a second process writing the live auth DB, and no credential-derived parent identity).

**Child birth.** A handoff service on the server validates the parent (an archived/deleted parent is rejected), then uses the existing bootstrap turn-start path: create the thread in the parent's project, seed it with the summary as its first user message, start it immediately. Carry rule matches the new-thread flow: model selection, permission/runtime mode, and interaction mode carry from the parent; branch, worktree, and environment mode never carry implicitly. Pass the agent-chosen name as the thread `title` and **omit `titleSeed`**, so the auto-titler's replace guard leaves the name alone. If seeding the first turn fails, the created thread is compensated away (delete) so no husk is left behind — the reference's compensation test caught a real eager-dispatch bug; keep that test. Session forking/resume is explicitly not used for the child: a fresh context window is the point; the seed is just a first user message.

**Lineage.** Recorded as thread activities — `handoff.created` on the parent, `handoff.received` on the child, each payload carrying the other thread's id. Zero migration (activity kind is an open string with an unknown payload), bidirectional, and renders in the existing work-log/activity feed with cross-thread links. Deliberately not a shell-level parent-thread-id field: lineage is a detail-view fact in v1; promote it to the shell only if the sidebar must ever show chains.

**Parent state.** Untouched. No auto-settle, no auto-snooze, no injected turn, no domain events on the parent beyond the lineage activity. This makes handoff ordering-safe by construction and dissolves the whole "what state should the old thread land in" question.

**Interaction with Notifications v1.** The child is first-class: its seed turn counts as **user-initiated** for the `turn-completed` notification kind. The shared turn-settlement predicates must classify handoff-seeded turns (server-originated seed messages) as user-initiated so server and clients agree.

**Providers.** v1 is Claude-only, delivered through the Claude adapter's plugin/env wiring; skill discovery becomes plugin-aware so `t3:handoff` appears in the skill picker. Per-adapter decision for the rest: Codex, Cursor, Grok, and OpenCode are explicitly not supported in v1 (no plugin/skill-injection equivalent is wired); the HTTP route and handoff service are provider-neutral, so adding an adapter later is env-injection plus a skill-delivery mechanism, not a redesign.

## Testing Decisions

- Tests assert external behavior at the handoff-service and HTTP seams: request in, thread + seeded turn + lineage activities out. No tests against CLI internals beyond argument/stdin handling.
- Handoff service tests (the reference's catalogue): carry rule (model/permission/interaction carried; branch/worktree/env not), title passed with `titleSeed` omitted, lineage payloads on both threads, archived-parent rejection, and compensation delete when the seed turn fails to dispatch.
- Callback-environment tests: the env block the adapter injects (origin, thread id, token, CLI path) is complete and correctly shaped.
- Token resolution: `POST /handoff` with a valid session token resolves the parent and succeeds; an expired/revoked/absent token is rejected.
- Plugin skill discovery tests: the plugin-qualified skill is discovered and listed alongside user/project skills.
- Follow the existing patterns: orchestration engine harness for service-level tests, receipts and worker drains rather than sleeps.
- One end-to-end verification against a live dev server with a real Claude session (agent loads `t3:handoff`, composes, runs the CLI; child appears with carried modes, intact title, lineage both ways, and completes the handed-off work) — performed by the primary agent, not automated in CI.

## Out of Scope

- In-app entry points: no composer command, thread-menu item, or keyboard shortcut in v1 — the skill is the entry point.
- Handoff from a dead or idle-without-agent thread (accepted: with no live agent, nothing knows the work well enough to summarize it cheaply).
- Review-before-launch UI for the summary; redaction stays a best-effort skill instruction.
- Cross-project handoff (`--project`); the child always lands in the parent's project.
- Chain UI (sidebar grouping, "session 3 of 4"); lineage stays in the detail view.
- Non-Claude providers (see Implementation Decisions → Providers).
- Enforced/programmatic redaction of the summary.

## Further Notes

- Reference implementation: `~/gits/dice` commit `1d76f6294`. Weekly application: rebase/port onto the fresh nightly; if the port conflicts structurally, rebuild from this spec and mine the reference for the skill wording, protocol shapes, and test cases. Rename everything `d`/`dice` → `t3` (skill qualifier, CLI verb, env var prefix, shim name).
- Known loose ends in the reference, still open: the packaging step doesn't copy the plugin directory into the distributed build (dev layout works; packaged/npm layout needs it); the plugin `bin` shim assumes `node` on PATH (fine for dev/npm, a question for desktop-packaged servers); web lineage-row rendering was typechecked and unit-covered but not browser-verified.
- The design-decisions record shipped with the reference (agent-driven vs server summarizer, credential-derived lineage, plain HTTP vs WS, considered options) should ship here too — architecture record in `docs/internals/`, user-visible behavior (what handoff does, how to ask for it) in `docs/user/`.
- Depends on Notifications v1 only for the "seed turn is user-initiated" classification; handoff itself works without notifications installed.
