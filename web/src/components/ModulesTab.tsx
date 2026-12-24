import { useState, type FormEvent } from "react";
import { Edit3, History, Plus, Save, X } from "lucide-react";
import { api, type ModuleSummaryRecord } from "../api";

interface ModulesTabProps {
  project: string;
  summaries: ModuleSummaryRecord[];
  readOnly: boolean;
  onUpdated: () => Promise<void>;
  onOpenHistory: (summary: ModuleSummaryRecord) => void;
  onNotify: (msg: string, tone?: "ok" | "error") => void;
}

export function ModulesTab({
  project,
  summaries,
  readOnly,
  onUpdated,
  onOpenHistory,
  onNotify,
}: ModulesTabProps) {
  const [editing, setEditing] = useState<null | {
    isNew: boolean;
    path: string;
    summary: string;
    keySymbolsText: string;
    changeSummary: string;
  }>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.path.trim() || !editing.summary.trim()) {
      onNotify("Path and summary are required.", "error");
      return;
    }
    setSaving(true);
    try {
      const keySymbols = editing.keySymbolsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = await api.saveSummary(project, {
        path: editing.path.trim(),
        summary: editing.summary.trim(),
        keySymbols,
        changeSummary: editing.changeSummary.trim() || undefined,
        recordedBy: "human-ui",
      });
      await onUpdated();
      setEditing(null);
      onNotify(`Saved module summary for ${saved.summary.path} (v${saved.summary.version}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          Module Summaries{" "}
          <span className="text-sm font-normal text-[var(--text-muted)]">({summaries.length})</span>
        </h2>
        {!readOnly && !editing && (
          <button
            onClick={() =>
              setEditing({
                isNew: true,
                path: "",
                summary: "",
                keySymbolsText: "",
                changeSummary: "",
              })
            }
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] dark:text-slate-950"
          >
            <Plus className="h-3.5 w-3.5" /> Add Module Summary
          </button>
        )}
      </div>

      {editing && (
        <form
          onSubmit={handleSave}
          className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 text-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">
              {editing.isNew ? "New Module Summary" : `Edit ${editing.path}`}
            </h3>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Relative Path *
              </label>
              <input
                value={editing.path}
                disabled={!editing.isNew}
                onChange={(e) => setEditing({ ...editing, path: e.target.value })}
                placeholder="src/auth or src/server.ts"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs disabled:opacity-60"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Key Symbols (comma-separated)
              </label>
              <input
                value={editing.keySymbolsText}
                onChange={(e) => setEditing({ ...editing, keySymbolsText: e.target.value })}
                placeholder="verifyToken, createSession"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Summary *
            </label>
            <textarea
              rows={4}
              value={editing.summary}
              onChange={(e) => setEditing({ ...editing, summary: e.target.value })}
              placeholder="Concise 2-6 sentence explanation of what this module owns and how it connects."
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Change Summary (optional)
            </label>
            <input
              value={editing.changeSummary}
              onChange={(e) => setEditing({ ...editing, changeSummary: e.target.value })}
              placeholder="Clarified token caching boundary"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-muted)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 dark:text-slate-950"
            >
              <Save className="h-3.5 w-3.5" /> {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      )}

      {summaries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-10 text-center text-sm text-[var(--text-muted)]">
          No module summaries yet. Save concise architectural notes per folder or file.
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {summaries.map((s) => (
            <div
              key={s.id}
              className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="truncate font-mono text-sm font-semibold text-[var(--accent)]">
                      {s.path}
                    </span>
                    <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                      v{s.version}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => onOpenHistory(s)}
                      className="rounded-md border border-[var(--border)] p-1.5 text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      title="View history"
                    >
                      <History className="h-3.5 w-3.5" />
                    </button>
                    {!readOnly && (
                      <button
                        onClick={() =>
                          setEditing({
                            isNew: false,
                            path: s.path,
                            summary: s.summary,
                            keySymbolsText: s.keySymbols.join(", "),
                            changeSummary: "",
                          })
                        }
                        className="rounded-md border border-[var(--border)] p-1.5 text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        title="Edit summary"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="whitespace-pre-wrap text-sm leading-relaxed">{s.summary}</p>
                {s.keySymbols.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {s.keySymbols.map((sym) => (
                      <span
                        key={sym}
                        className="rounded border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[11px]"
                      >
                        {sym}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                updated {new Date(s.updatedAt).toLocaleString()} · by{" "}
                <span className="font-mono">{s.recordedBy}</span>
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
