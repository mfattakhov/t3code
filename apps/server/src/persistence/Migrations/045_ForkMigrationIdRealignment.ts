/**
 * 045_ForkMigrationIdRealignment — repairs a database that ran this fork's
 * older migration numbering.
 *
 * Last week's fork claimed ids 41 (`NotificationOutbox`) and 42
 * (`ProjectionThreadsLinkedPullRequest`) before upstream shipped its own 041
 * (`AuthSessionClientConnection`) and 042 (`ProjectionThreadLinkedPullRequest`)
 * under the same numbers. The runner tracks applied migrations by id, so on a
 * fork-built install those two upstream migrations are recorded as done and
 * never run: the server then queries `linked_pull_request_json` against a table
 * that has no such column and every thread read fails.
 *
 * The week after, the fork's `NotificationOutbox` sat at 043 (and this
 * realignment at 044) when upstream shipped 043 `ProjectionThreadsUnsettledAt`,
 * so `unsettled_at` is re-applied here for the same reason.
 *
 * Re-applying the column adds here is safe on both shapes — upstream's bodies
 * are themselves guarded by a `table_info` check, so a fresh database that ran
 * 041 and 042 for real makes this a no-op.
 *
 * The fork's own `linked_pull_request` column stays behind, unread: dropping it
 * would rewrite the table for nothing. Its contents are carried over where the
 * repository is recoverable from the URL, so a pinned thread survives the
 * upgrade instead of silently losing its pull request.
 */

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const authSessionColumns = yield* sql<{ readonly name: string }>`
    PRAGMA table_info(auth_sessions)
  `;

  if (!authSessionColumns.some((column) => column.name === "client_surface")) {
    yield* sql`
      ALTER TABLE auth_sessions
      ADD COLUMN client_surface TEXT
    `;
  }

  if (!authSessionColumns.some((column) => column.name === "client_app_version")) {
    yield* sql`
      ALTER TABLE auth_sessions
      ADD COLUMN client_app_version TEXT
    `;
  }

  const threadColumns = yield* sql<{ readonly name: string }>`
    PRAGMA table_info(projection_threads)
  `;

  if (!threadColumns.some((column) => column.name === "unsettled_at")) {
    yield* sql`
      ALTER TABLE projection_threads
      ADD COLUMN unsettled_at TEXT
    `;
  }

  if (!threadColumns.some((column) => column.name === "linked_pull_request_json")) {
    yield* sql`
      ALTER TABLE projection_threads
      ADD COLUMN linked_pull_request_json TEXT
    `;
  }

  // Only the fork's shape is converted, and only a URL whose path names its
  // repository (`.../{owner}/{repo}/pull/{n}`, GitHub and its Enterprise
  // installs) carries one this can recover. A link on any other host keeps its
  // old row and reads as unlinked, which is the honest outcome: inventing a
  // repository would point the detail query at something that does not exist.
  if (!threadColumns.some((column) => column.name === "linked_pull_request")) return;

  const forkLinks = yield* sql<{
    readonly thread_id: string;
    readonly project_id: string;
    readonly linked_pull_request: string;
  }>`
    SELECT thread_id, project_id, linked_pull_request
    FROM projection_threads
    WHERE linked_pull_request IS NOT NULL
      AND linked_pull_request_json IS NULL
  `;

  for (const row of forkLinks) {
    const carried = carryForkPullRequestLink(row.project_id, row.linked_pull_request);
    if (carried === null) continue;
    yield* sql`
      UPDATE projection_threads
      SET linked_pull_request_json = ${carried}
      WHERE thread_id = ${row.thread_id}
    `;
  }
});

/**
 * The fork stored `{ provider, number, url, title, headBranch, baseBranch }`;
 * upstream stores `{ projectId, repository, number, url }` and resolves the
 * rest from the provider. Returns null when the stored value is unreadable or
 * its URL does not name a repository — the caller leaves the thread unlinked.
 */
function carryForkPullRequestLink(projectId: string, stored: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { number, url } = parsed as { readonly number?: unknown; readonly url?: unknown };
  if (typeof number !== "number" || !Number.isSafeInteger(number) || typeof url !== "string") {
    return null;
  }
  // Same shape and same lower-casing the clients apply when they parse a pull
  // request URL, so a carried link matches a freshly pasted one.
  const match = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+(?:\/|$)/u.exec(url);
  if (match?.[1] === undefined) return null;
  return JSON.stringify({
    projectId,
    repository: match[1].toLowerCase(),
    number,
    url,
  });
}
