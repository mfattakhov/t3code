import { parseChangeRequestUrl } from "~/lib/openPullRequestLink";

/** The fields a row needs to be offered as a link target and matched against what was typed. */
export interface LinkablePullRequest {
  readonly repository: string;
  readonly number: number;
  readonly title: string;
  readonly headBranch: string;
}

/**
 * The repository a typed reference names: the one written in a pasted URL, or the project's own
 * for a bare number. Null when neither says — the link stores a repository, so a number with no
 * repository behind it cannot become one.
 *
 * A URL naming the project's repository keeps the project's spelling. The provider is asked for
 * that string, while a URL is only ever matched in lower case.
 */
export function pullRequestLinkRepository(input: {
  readonly reference: string;
  readonly projectRepository: string | null;
}): string | null {
  const fromUrl = parseChangeRequestUrl(input.reference.trim());
  if (fromUrl === null) return input.projectRepository;
  return input.projectRepository !== null &&
    input.projectRepository.toLowerCase() === fromUrl.repository
    ? input.projectRepository
    : fromUrl.repository;
}

/**
 * Open change requests worth showing for what was typed. Matching is on the number, the title,
 * the head branch and the repository, so both "the one about tabs" and "#8160" find their row.
 * An empty query lists the newest rows the host handed over, which is the picker's resting state.
 */
export function filterLinkablePullRequests<Row extends LinkablePullRequest>(
  rows: ReadonlyArray<Row>,
  query: string,
  limit: number,
): ReadonlyArray<Row> {
  const needle = query.trim().toLowerCase().replace(/^#/u, "");
  if (needle.length === 0) return rows.slice(0, limit);
  const matches = rows.filter(
    (row) =>
      String(row.number).startsWith(needle) ||
      row.title.toLowerCase().includes(needle) ||
      row.headBranch.toLowerCase().includes(needle) ||
      row.repository.toLowerCase().includes(needle),
  );
  return matches.slice(0, limit);
}
