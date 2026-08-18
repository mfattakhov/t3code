# Notifications v1 — server-detected edges, web toasts, desktop native toasts

Status: ready-for-agent
Short: Notifications v1

This spec is synthesized from a working reference implementation in `~/gits/dice` (commits `9be20a2bb` and `0143c5d90`, ADR `docs/adr/0001-server-side-notification-reactor.md`, design spec `.scratch/d-v1/assets/notifications-v1-spec.md`). It is re-applied to a fresh t3code nightly each week: prefer rebasing/porting the previous week's commit; rebuild from this spec only when conflicts are structural. All `d`/`dice` naming from the reference becomes `t3`.

## Problem Statement

As a user I drive several agents at once and switch away from T3 Code while they work. Today nothing tells me when a turn finishes, fails, or when an agent is blocked waiting for my approval or input — I have to keep polling the app, and a blocked agent can sit idle for an hour before I notice. When notification-like features have been attempted before in t3code, they were built as client-side detectors diffing lossy snapshots, which produced duplicate and phantom notifications.

## Solution

The server detects notification-worthy transitions exactly once, at the source of truth: a single **NotificationReactor** on the post-commit domain event stream classifies four kinds of edges and records every decision durably in a **notification outbox** projection. Clients are dumb transports: they subscribe to a stream of already-decided edges and render them — an in-app toast on web, a native OS notification from the Electron main process on desktop — then report the delivery outcome back to the outbox row. Clicking a desktop notification focuses the app and navigates to the right thread in the right environment. One setting turns the whole thing off.

## User Stories

1. As a user, I want an OS-native desktop notification when an agent finishes a turn I started, so that I can switch away from T3 Code and still know the moment my work is ready.
2. As a user, I want a notification when a turn fails, so that a dead agent doesn't silently waste an hour of wall-clock time.
3. As a user, I want a notification when an agent requests approval, so that a blocked agent gets unblocked in seconds instead of whenever I next check the app.
4. As a user, I want a notification when an agent asks me a question (user input required), so that interactive flows don't stall unnoticed.
5. As a user, I want no notification for the thread I am currently looking at, so that the app doesn't nag me about things happening on my screen.
6. As a user, I want notifications for a background thread even while the app is focused on a different thread, so that parallel work surfaces without me cycling through threads.
7. As a user, I do not want notifications for turns an agent spawned internally (subagent/background turns), so that one prompt doesn't produce a storm of completions — but I still want failures and approval/input requests from those turns, because they need me regardless of who started them.
8. As a desktop user, I want native notifications to keep arriving while the window is closed or minimized, so that the desktop app behaves like a real background app.
9. As a desktop user, I want clicking a notification to focus the window and open the exact thread in the exact environment it came from, so that one click puts me where the action is.
10. As a web user (local `npx t3` or remote app.t3.codes), I want in-app toasts for events in other threads, so that the same awareness works when I'm not on desktop.
11. As a desktop user, I do not want to see both a native notification and a web toast for the same edge, so that nothing double-fires.
12. As a user, I want a snoozed thread that raises its hand (any of the four kinds) to both wake in the sidebar and notify, so that the OS surface and the inbox never disagree.
13. As a user, I want exactly one notification per real-world edge — across server restarts, event replays, checkpoint reverts, and coalesced event bursts — so that I can trust the channel enough to leave it on.
14. As a user, I want a re-raised approval (resolved, then requested again) to notify again, so that a second blocking moment isn't swallowed by dedup.
15. As a user, I want a single global on/off switch for notifications in Settings → General, defaulting to on, so that opting out is one click and opting in requires nothing.
16. As a maintainer, I want every candidate edge — fired or suppressed — recorded as a queryable row with its verdict and per-transport outcome, so that "why did (or didn't) this notification fire" is answerable from runtime artifacts without a debugger.
17. As a user, I want events that happen while no client is connected to be recorded but not replayed as a notification blast on next launch, so that opening the app after a weekend doesn't fire twenty stale toasts (the sidebar inbox is the while-you-were-away surface).
18. As a fork maintainer, I want the detection logic in exactly one place on the server, so that new clients and transports never re-implement (and re-diverge) the classification rules.

## Implementation Decisions

All decisions below were settled in the reference implementation; snippets are lifted from it where they encode a decision more precisely than prose.

**Architecture — one server-side detector.** A single `NotificationReactor` in the server, built as a `DrainableWorker` (same pattern as `CheckpointReactor` and `ProjectionPipeline`), subscribed to the post-commit domain event stream. It is the only transition detector; transports never see levels, only decided edges. No client-side detector ships, not even temporarily. The reactor persists a durable cursor (`projection_state` precedent); restart resumes from the cursor with no startup re-publish and no freshness-window band-aids. Detection is provider-agnostic — it reads orchestration domain events, so every provider adapter is covered with zero per-provider work.

**Phase derivation.** Reuse the shared `agentAwareness` module's priority-ordered awareness-phase resolution verbatim; read attention edges from the raw booleans, never from the derived phase (priority ordering swallows one of two simultaneous attentions). Keep the settling-turn preservation and "observed running before completion" guards as belt-and-braces even where the event substrate makes them mostly redundant. Turn-settlement predicates that both server and clients need (including classifying handoff-seeded turns as user-initiated) live in the shared package so the two sides can never disagree.

**Persistence — outbox projection, not domain events.** Detected edges are rows in a notification outbox table written by the reactor (new numbered migration). They are deliberately not domain events (`thread.notification-raised` was rejected): a notification is a view over the domain, not a fact about it. The table is rebuildable by re-running the reactor from sequence 0; a `UNIQUE` index on the identity key makes replay idempotent (insert-or-ignore), which is also what makes checkpoint reverts unable to double-notify.

**Identity keys** (from the reference; the `t3:` prefix replaces `d:`):

```
turn-completed        t3:notif:<threadId>:turn-completed:<turnId>
turn-failed           t3:notif:<threadId>:turn-failed:<turnId>
approval-required     t3:notif:<threadId>:approval-required:<approvalRequestId>
user-input-required   t3:notif:<threadId>:user-input-required:<requestId>
```

Terminal kinds are mutually exclusive per turn (unique index over thread+turn for terminal rows; `failed` wins over `completed` at detection time). Attention identity is the pending request's stable id; the fallback for input requests without one is the triggering event id. `updatedAt` is banned as an identity input (two edges can share a value; a flapping request mints fresh ones) — keep the ban as a code comment.

**Kinds and triggers.** Exactly four kinds: `turn-completed | turn-failed | approval-required | user-input-required`. "Snoozed thread raised its hand" is not a kind — it is snooze policy letting one of the four edges through; the sidebar raise-hand predicate and notification detection are the same fact. `turn-completed` fires only for user-initiated turns (latest user message at-or-after the turn's request time, read from the prior observation; unknown initiator ⇒ notify, per the documented fail-safe). The other three kinds fire regardless of initiator. Fail-safe directions: unknown baseline ⇒ silence; unknown turn initiator ⇒ notify. Both are deliberate.

**Detection vs policy split.** The reactor detects and records every candidate edge unconditionally. Detection-time verdicts — decidable from domain facts — are recorded server-side and never pushed: `baseline`, `not-user-initiated`, `already-notified`, `duplicate-identity`. Transport policy — decidable only from client facts — is applied by each transport, which reports its outcome back over an RPC to complete the outbox row: `shown`, or suppressed with reason `focused` | `disabled`; the first outcome wins. Rows never claimed by any transport remain `no-transport-connected`. Suppression is never a dedup mechanism: a suppressed edge is logged as suppressed, not recorded as delivered.

**Transport stream.** The server exposes a cursor-resumable `notifications.subscribe` WS stream of decided edges, with presentation strings included — transports never re-derive copy. No catch-up on launch: transports present only edges detected while connected. (A bounded catch-up drain is a possible later addition the outbox already supports; it must arrive as a named setting, never a side effect.) All contract shapes — the notification edge, the subscribe request, the outcome report — live in the contracts package.

**Desktop transport (primary).** The Electron **main process** subscribes (a watcher that outlives the window) and shows native notifications; close-able handles, prune-with-close, `handled` recorded before show, signal-then-pull click routing. Click focuses the app and navigates to the thread via the existing thread-route-target resolver — never hand-rolled pathname parsing. **Environment identity is load-bearing:** the click target and the focus rule must use the environment id from the backend's own published descriptor (the UUID the server persists), never the primary-local-environment sentinel constant, which names the desktop backend instance rather than the environment threads are routed by. The watcher reads the descriptor before subscribing so no edge can be clicked without it; a click that somehow lands earlier reveals the window instead of parking a target that opens nothing. (This was the bug fixed by the second reference commit.) Dev builds need bundle-id patching in the launcher or dev notifications mis-attribute to the packaged app.

**Web transport.** In-app toasts only in v1, from the same stream, for other-thread events, rendered via the existing toast component. The toast bootstrap is gated off when running inside Electron to avoid double-fire with native notifications. The browser Notification API is an explicit future transport — the per-transport policy split makes it purely additive; nothing in v1 may preclude it. Client-side subscribe/outcome logic lives in the shared client-runtime package so a future mobile transport reuses it.

**Focus rule (hard-coded).** Suppress only when that specific thread in that specific environment is currently focused. App focused on another thread still notifies.

**Settings.** One knob: global on/off, `notificationsEnabled`, default ON, surfaced in Settings → General. Deliberately not settings in v1: per-kind toggles, focus rule, per-project mute, quiet hours (OS Do Not Disturb owns that), sounds (OS default only, no bundled audio).

**Debuggability.** The outbox row is the audit record: identity key, kind, thread id, turn/request id, triggering event id and sequence, previous → next phase, detection verdict plus the guard that decided it, and per-transport outcome. Every reactor decision also emits a `notifications.decide.edge` trace span with enum-constrained candidate/verdict, free-text reason, and the correlation id annotated. The query surface is SQL over the outbox table plus the trace stream — no dedicated explain RPC, no new CLI.

## Testing Decisions

- Tests assert external behavior — outbox rows produced, stream items delivered, outcomes recorded — never reactor internals. The reference ported a ~30-case client-reducer test suite as the reactor's behavioral spec; treat that catalogue (in the reference commit's reactor test file) as the required case list.
- Server: reactor tests via the existing orchestration engine harness (drive domain events in, assert outbox rows and stream edges out; wait on receipts and worker drains, never sleeps). Required cases beyond the ported catalogue: restart mid-turn does not re-notify (durable cursor); replay from sequence 0 produces identical outbox rows; a coalesced burst produces exactly one terminal row; approval resolved-then-re-requested produces two rows with distinct request ids; a suppression reason is recorded for every non-delivery; transport outcome report-back completes the row; a snoozed thread's approval notifies (shared predicate); a background turn completion records `not-user-initiated` and does not push; checkpoint revert cannot resurrect an old turn id.
- Transport policy logic (focus rule, Electron gating, outcome reporting) is extracted into pure `.logic.ts` modules tested without a DOM, following the existing web/desktop logic-test pattern.
- Desktop: watcher and notification-policy unit tests (descriptor-before-subscribe, click routing by environment id, prune-with-close), following the existing desktop service test style.
- Migration test updates follow the existing per-migration test pattern.

## Out of Scope

- Mobile (React Native) transport and any push-notification infrastructure. The server-side stream and outbox are the seam a future mobile transport plugs into.
- Browser Notification API on web (future transport; must not be precluded).
- Catch-up/backfill presentation of edges recorded while disconnected.
- Per-kind, per-project, per-provider, or scheduled (quiet-hours) notification settings; custom sounds.
- Any client-side transition detection.
- Notification history UI; the sidebar inbox remains the while-you-were-away surface.

## Further Notes

- Reference implementation: `~/gits/dice` commits `9be20a2bb` (feature) and `0143c5d90` (environment-id click routing fix — fold it in from the start, don't reintroduce the bug). Weekly application: rebase/port those commits onto the fresh nightly; if the port conflicts structurally, rebuild from this spec and use the reference for naming, test cases, and edge-case behavior.
- The reference repo is a single-environment carve of t3code. In t3code proper, the reactor/outbox/stream are per-environment (each running server owns its own); the desktop watcher decision above (descriptor-derived environment id) is what makes multi-environment routing correct. Web clients connected to multiple environments subscribe per connection.
- A design-decisions record in the shipped commit is required (ADR-style: why server-side reactor, why outbox-not-domain-events, considered options). In t3code's docs layout, user-visible behavior (the four kinds, the focus rule, the setting) belongs in `docs/user/`, the architecture record in `docs/internals/`.
- Handoff v1 (sibling spec) depends on one classification detail here: handoff-seeded turns count as user-initiated for `turn-completed`.
