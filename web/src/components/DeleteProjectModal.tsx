import { useState, type FormEvent } from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";

interface DeleteProjectModalProps {
  projectName: string;
  decisionCount: number;
  summaryCount: number;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export function DeleteProjectModal({
  projectName,
  decisionCount,
  summaryCount,
  onClose,
  onConfirm,
}: DeleteProjectModalProps) {
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matches = confirmation.trim() === projectName;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!matches) return;
    setError(null);
    setDeleting(true);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
            <AlertTriangle className="h-4 w-4" />
            <h2 className="text-base font-semibold">Delete Project</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
            aria-label="Close delete dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4 text-sm">
          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <p className="leading-relaxed">
            This permanently removes <strong className="font-mono">{projectName}</strong> from
            Memoria&apos;s SQLite database, including{" "}
            <strong>{decisionCount} decision(s)</strong>,{" "}
            <strong>{summaryCount} module summary/summaries</strong>, and all revision history.
          </p>

          <div className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text-muted)]">
            Repository files on disk and external JSON exports will not be modified.
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Type <code className="font-mono font-semibold text-[var(--text)]">{projectName}</code>{" "}
              to confirm
            </label>
            <input
              autoFocus
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              placeholder={projectName}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-rose-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[var(--border)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-muted)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!matches || deleting}
              className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleting ? "Deleting…" : "Delete Project"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
