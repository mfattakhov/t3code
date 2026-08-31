import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
  ThreadLinkedPullRequest,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { GitPullRequestIcon, Link2Icon } from "lucide-react";
import { useMemo, useState } from "react";

import { usePullRequestResolution } from "~/lib/sourceControlActions";
import { parsePullRequestReference } from "~/pullRequestReference";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { usePullRequestList } from "~/state/pullRequests";
import { useThreadPullRequestLinkActions } from "~/hooks/useThreadPullRequestLink";
import { CommandPaletteContent } from "../CommandPaletteContent";
import type { CommandPaletteActionItem } from "../CommandPalette.logic";
import { CommandPaletteResults } from "../CommandPaletteResults";
import { CommandDialog, CommandDialogPopup } from "../ui/command";
import { toastManager } from "../ui/toast";
import {
  filterLinkablePullRequests,
  pullRequestLinkRepository,
} from "./linkThreadPullRequest.logic";

/** Enough rows to browse, few enough that the list stays one glance rather than a page. */
const PICKER_ROW_LIMIT = 25;

function emptyMessage(input: {
  readonly query: string;
  readonly error: string | null;
  readonly isPending: boolean;
  readonly resolving: boolean;
}): string {
  if (input.resolving) return "Looking up that pull request…";
  if (input.error) return input.error;
  if (input.isPending) return "Reading open pull requests…";
  return input.query.trim()
    ? "No open pull request matches. Paste a URL or type #123 to link one directly."
    : "No open pull requests on this repository.";
}

/**
 * Pins the thread to a pull request it could not have guessed: pick one of the repository's open
 * ones, or name any of them by URL or number. The number path is resolved on the host first, so
 * what gets stored is the pull request that exists rather than a URL assembled from a guess.
 */
export function LinkThreadPullRequestDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly threadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectRepository: string | null;
  readonly cwd: string | null;
  /** Given the stored link, so the caller can open the pull request it just pinned. */
  readonly onLinked: (link: ThreadLinkedPullRequest) => void;
}) {
  const projectId = props.projectId;
  const [query, setQuery] = useState("");
  const [highlightedItemValue, setHighlightedItemValue] = useState<string | null>(null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { linkPullRequest } = useThreadPullRequestLinkActions();

  const listTargets = useMemo(
    () =>
      projectId === null
        ? []
        : [
            {
              environmentId: props.environmentId,
              input: { state: "open", involvement: "all", projectId, limit: 50 },
            } as const,
          ],
    [projectId, props.environmentId],
  );
  const list = usePullRequestList(listTargets);

  // A typed reference is asked of the host, but only once typing settles: each lookup is a `gh`
  // call on the server.
  const reference = parsePullRequestReference(query);
  const [debouncedReference] = useDebouncedValue(reference, { wait: 450 });
  const resolution = usePullRequestResolution({
    environmentId: props.environmentId,
    cwd: props.cwd,
    reference: debouncedReference,
  });

  const link = (linked: ThreadLinkedPullRequest) => {
    props.onOpenChange(false);
    void linkPullRequest(props.threadRef, linked).then((result) => {
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          toastManager.add({ type: "error", title: "Could not link the pull request" });
        }
        return;
      }
      toastManager.add({
        type: "success",
        title: `Linked #${linked.number}`,
        description: "It now drives this thread's badge and settle-on-merge.",
      });
      props.onLinked(linked);
    });
  };

  const rows = filterLinkablePullRequests(list.data?.entries ?? [], query, PICKER_ROW_LIMIT);
  const resolved = debouncedReference === reference ? resolution.data?.pullRequest : undefined;
  const resolvedRepository =
    resolved === undefined
      ? null
      : pullRequestLinkRepository({
          reference: query,
          projectRepository: props.projectRepository,
        });
  // Only where the listing does not already offer it: the same pull request twice would make the
  // picker look like two different answers.
  const resolvedIsListed =
    resolved !== undefined && rows.some((row) => row.number === resolved.number);

  const referenceItems: CommandPaletteActionItem[] =
    resolved === undefined || resolvedRepository === null || projectId === null || resolvedIsListed
      ? []
      : [
          {
            kind: "action",
            value: `link-pull-request:reference:${resolved.number}`,
            searchTerms: [],
            title: `#${resolved.number} ${resolved.title}`,
            description: `${resolvedRepository} · ${resolved.state}`,
            icon: <Link2Icon className="size-4" />,
            run: async () =>
              link({
                projectId,
                repository: resolvedRepository,
                number: resolved.number,
                url: resolved.url,
              }),
          },
        ];

  const rowItems: CommandPaletteActionItem[] = rows.map((row) => ({
    kind: "action",
    value: `link-pull-request:${row.repository}#${row.number}`,
    searchTerms: [String(row.number), row.title, row.headBranch, row.repository],
    title: `#${row.number} ${row.title}`,
    description: `${row.repository} · ${row.headBranch}`,
    icon: <GitPullRequestIcon className="size-4" />,
    run: async () =>
      link({
        projectId: row.projectId,
        repository: row.repository,
        number: row.number,
        url: row.url,
      }),
  }));

  const groups = [
    ...(referenceItems.length > 0
      ? [{ value: "link-pull-request-reference", label: "Pasted reference", items: referenceItems }]
      : []),
    ...(rowItems.length > 0
      ? [{ value: "link-pull-request-open", label: "Open pull requests", items: rowItems }]
      : []),
  ];

  return (
    <CommandDialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? (
        <CommandDialogPopup
          aria-label="Link a pull request to this thread"
          className="overflow-hidden p-0"
          onBackdropPointerDown={() => props.onOpenChange(false)}
        >
          <CommandPaletteContent
            aria-label="Link a pull request to this thread"
            autoHighlight="always"
            escapeLabel="Close"
            footerActionLabel="Link pull request"
            inputProps={{ placeholder: "Search open pull requests, or paste a URL or #123…" }}
            mode="none"
            onItemHighlighted={(value) => {
              setHighlightedItemValue(typeof value === "string" ? value : null);
            }}
            onValueChange={(value) => {
              setHighlightedItemValue(null);
              setQuery(value);
            }}
            panelClassName="max-h-[min(34rem,76vh)]"
            testId="link-thread-pull-request-picker"
            value={query}
          >
            <CommandPaletteResults
              groups={groups}
              highlightedItemValue={highlightedItemValue}
              isActionsOnly={false}
              keybindings={keybindings}
              onExecuteItem={(item) => {
                if (item.kind !== "action") return;
                void item.run();
              }}
              emptyStateMessage={emptyMessage({
                query,
                error: list.error,
                isPending: list.isPending,
                resolving:
                  reference !== null && (resolution.isPending || debouncedReference !== reference),
              })}
            />
          </CommandPaletteContent>
        </CommandDialogPopup>
      ) : null}
    </CommandDialog>
  );
}
