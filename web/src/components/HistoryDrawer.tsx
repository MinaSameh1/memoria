import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, History, RotateCcw, X } from "lucide-react";
import { api, type RevisionEntityType, type RevisionRecord } from "../api";

interface HistoryDrawerProps {
  open: boolean;
  project: string;
  entityType: RevisionEntityType;
  entityRef?: string;
  entityLabel: string;
  currentVersion: number;
  readOnly: boolean;
  onClose: () => void;
  onRestored: (targetVersion: number) => void;
  onError: (msg: string) => void;
}

function formatDiffValue(val: unknown): string {
  if (val === null || val === undefined || val === "") return "(empty)";
  if (typeof val === "string") return val;
  return JSON.stringify(val, null, 2);
}

export function HistoryDrawer({
  open,
  project,
  entityType,
  entityRef,
  entityLabel,
  currentVersion,
  readOnly,
  onClose,
  onRestored,
  onError,
}: HistoryDrawerProps) {
  const [revisions, setRevisions] = useState<RevisionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);
  const [expandedSnapshots, setExpandedSnapshots] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setExpandedSnapshots(new Set());
    api
      .getHistory(project, entityType, entityRef)
      .then((res) => {
        if (active) setRevisions(res.revisions);
      })
      .catch((err) => {
        if (active) onError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, project, entityType, entityRef, currentVersion, onError]);

  if (!open) return null;

  const toggleSnapshot = (version: number) => {
    setExpandedSnapshots((prev) => {
      const next = new Set(prev);
      if (next.has(version)) next.delete(version);
      else next.add(version);
      return next;
    });
  };

  const handleRestore = async (targetVersion: number) => {
    setRestoringVersion(targetVersion);
    try {
      await api.restoreVersion(project, {
        entityType,
        entityRef,
        targetVersion,
        recordedBy: "human-ui",
      });
      onRestored(targetVersion);
      const res = await api.getHistory(project, entityType, entityRef);
      setRevisions(res.revisions);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setRestoringVersion(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <History className="h-5 w-5 shrink-0 text-[var(--accent)]" />
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold">History: {entityLabel}</h2>
              <p className="text-xs text-[var(--text-muted)]">
                {entityType.replace("_", " ")} · current v{currentVersion} · append-only revisions
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
            aria-label="Close history"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {loading ? (
            <p className="text-sm text-[var(--text-muted)]">Loading revision history…</p>
          ) : revisions.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No revisions recorded yet.</p>
          ) : (
            revisions.map((rev) => {
              const isCurrent = rev.version === currentVersion;
              const isExpanded = expandedSnapshots.has(rev.version);
              return (
                <div
                  key={rev.id}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--accent)]">
                          v{rev.version}
                        </span>
                        {isCurrent && (
                          <span className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                            current
                          </span>
                        )}
                        <span className="text-sm font-medium">{rev.changeSummary || "Updated"}</span>
                      </div>
                      <p className="text-xs text-[var(--text-muted)]">
                        {new Date(rev.createdAt).toLocaleString()} · by{" "}
                        <span className="font-mono text-[var(--text)]">{rev.recordedBy}</span>
                      </p>
                    </div>
                    {!isCurrent && (
                      <button
                        disabled={readOnly || restoringVersion !== null}
                        onClick={() => handleRestore(rev.version)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
                        title={
                          readOnly
                            ? "Disabled in read-only mode"
                            : `Restore v${rev.version} as a new version`
                        }
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {restoringVersion === rev.version ? "Restoring…" : `Restore v${rev.version}`}
                      </button>
                    )}
                  </div>

                  {rev.diffs.length > 0 ? (
                    <div className="space-y-2 border-t border-[var(--border)] pt-2.5">
                      {rev.diffs.map((diff) => (
                        <div key={diff.field} className="space-y-1">
                          <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            {diff.field}
                          </div>
                          <div className="grid gap-1.5 sm:grid-cols-2">
                            <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5 font-mono text-[11px] text-rose-700 dark:text-rose-300">
                              {formatDiffValue(diff.before)}
                            </pre>
                            <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-1.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                              {formatDiffValue(diff.after)}
                            </pre>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="border-t border-[var(--border)] pt-2 text-xs text-[var(--text-muted)]">
                      Initial snapshot.
                    </p>
                  )}

                  <div>
                    <button
                      onClick={() => toggleSnapshot(rev.version)}
                      className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      {isExpanded ? "Hide snapshot JSON" : "View full snapshot JSON"}
                    </button>
                    {isExpanded && (
                      <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-[11px]">
                        {JSON.stringify(rev.snapshot, null, 2)}
                      </pre>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
