import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "../NodeSqliteClient.ts";

// Each case needs its own database: they differ in the schema they start
// from, and `it.layer` would hand them all the same one.
const withDatabase = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  effect.pipe(Effect.provide(NodeSqliteClient.layerMemory()));

/**
 * A database as last week's fork left it: upstream's 041 and 042 recorded as
 * applied under the fork's own names, so neither of their columns exists, and
 * the thread link stored in the fork's `linked_pull_request` column.
 */
const seedForkShapedDatabase = Effect.fn("seedForkShapedDatabase")(function* (
  links: ReadonlyArray<{ readonly threadId: string; readonly link: string }>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* runMigrations({ toMigrationInclusive: 40 });
  yield* sql`ALTER TABLE projection_threads ADD COLUMN linked_pull_request TEXT`;
  yield* sql`
    INSERT INTO effect_sql_migrations (migration_id, created_at, name)
    VALUES (41, '2026-08-20 15:07:15', 'NotificationOutbox'),
           (42, '2026-08-20 15:07:15', 'ProjectionThreadsLinkedPullRequest')
  `;
  for (const { threadId, link } of links) {
    yield* sql`
      INSERT INTO projection_threads (
        thread_id, project_id, title, created_at, updated_at, linked_pull_request
      )
      VALUES (
        ${threadId}, 'project-1', 'Thread', '2026-08-20T00:00:00.000Z',
        '2026-08-20T00:00:00.000Z', ${link}
      )
    `;
  }
});

const forkLink = (number: number, url: string) =>
  JSON.stringify({
    provider: "github",
    number,
    url,
    title: "A pull request",
    headBranch: "feature",
    baseBranch: "master",
  });

/**
 * A database as the *following* week's fork left it: the realignment above had
 * already run, so 041 and 042 are real, but the fork then took 043 for its
 * notification outbox and 044 for the realignment itself. Upstream's 043
 * `ProjectionThreadsUnsettledAt` is therefore recorded as applied and its
 * column is missing.
 */
const seedForkShapedDatabaseAtFortyFour = Effect.fn("seedForkShapedDatabaseAtFortyFour")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 42 });
    yield* sql`
      INSERT INTO effect_sql_migrations (migration_id, created_at, name)
      VALUES (43, '2026-08-27 15:07:15', 'NotificationOutbox'),
             (44, '2026-08-27 15:07:15', 'ForkMigrationIdRealignment')
    `;
  },
);

describe("045_ForkMigrationIdRealignment", () => {
  it.effect("adds the columns the fork's numbering made the runner skip", () =>
    withDatabase(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        yield* seedForkShapedDatabase([]);
        yield* runMigrations();

        const threadColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(projection_threads)
      `;
        assert.ok(threadColumns.some((column) => column.name === "linked_pull_request_json"));
        const authSessionColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(auth_sessions)
      `;
        assert.ok(authSessionColumns.some((column) => column.name === "client_surface"));
        assert.ok(authSessionColumns.some((column) => column.name === "client_app_version"));
      }),
    ),
  );

  it.effect("carries a fork link over to upstream's shape", () =>
    withDatabase(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        yield* seedForkShapedDatabase([
          {
            threadId: "thread-github",
            link: forkLink(25245, "https://github.com/KosyanMedia/delta/pull/25245"),
          },
        ]);
        yield* runMigrations();

        const [row] = yield* sql<{ readonly linked_pull_request_json: string | null }>`
        SELECT linked_pull_request_json FROM projection_threads WHERE thread_id = 'thread-github'
      `;
        // @effect-diagnostics-next-line preferSchemaOverJson:off - asserts the raw stored column.
        assert.deepStrictEqual(JSON.parse(row?.linked_pull_request_json ?? "null"), {
          projectId: "project-1",
          repository: "kosyanmedia/delta",
          number: 25245,
          url: "https://github.com/KosyanMedia/delta/pull/25245",
        });
      }),
    ),
  );

  it.effect("leaves a link whose URL names no repository unlinked", () =>
    withDatabase(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        yield* seedForkShapedDatabase([
          {
            threadId: "thread-gitlab",
            link: forkLink(42, "https://gitlab.example.test/group/repo/-/merge_requests/42"),
          },
        ]);
        yield* runMigrations();

        const [row] = yield* sql<{ readonly linked_pull_request_json: string | null }>`
        SELECT linked_pull_request_json FROM projection_threads WHERE thread_id = 'thread-gitlab'
      `;
        assert.strictEqual(row?.linked_pull_request_json ?? null, null);
      }),
    ),
  );

  it.effect("is a no-op on a database that ran upstream's numbering", () =>
    withDatabase(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        yield* runMigrations();

        const threadColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(projection_threads)
      `;
        assert.strictEqual(
          threadColumns.filter((column) => column.name === "linked_pull_request_json").length,
          1,
        );
        assert.ok(!threadColumns.some((column) => column.name === "linked_pull_request"));
      }),
    ),
  );

  it.effect("adds unsettled_at when the fork's 043 shadowed upstream's", () =>
    withDatabase(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        yield* seedForkShapedDatabaseAtFortyFour();

        const before = yield* sql<{ readonly name: string }>`
          PRAGMA table_info(projection_threads)
        `;
        assert.ok(!before.some((column) => column.name === "unsettled_at"));

        yield* runMigrations();

        const after = yield* sql<{ readonly name: string }>`
          PRAGMA table_info(projection_threads)
        `;
        assert.strictEqual(after.filter((column) => column.name === "unsettled_at").length, 1);
      }),
    ),
  );
});
