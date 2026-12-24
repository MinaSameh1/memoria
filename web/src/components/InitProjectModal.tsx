import { useState, type FormEvent } from "react";
import { X } from "lucide-react";

interface InitProjectModalProps {
  onClose: () => void;
  onSubmit: (body: {
    name: string;
    rootPath: string;
    brief?: string;
    conventions?: string[];
  }) => Promise<void>;
}

export function InitProjectModal({ onClose, onSubmit }: InitProjectModalProps) {
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("");
  const [brief, setBrief] = useState("");
  const [conventionsText, setConventionsText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !rootPath.trim()) {
      setError("Project name and local repository path are required.");
      return;
    }
    setSubmitting(true);
    try {
      const conventions = conventionsText
        .split("\n")
        .map((c) => c.trim())
        .filter(Boolean);
      await onSubmit({
        name: name.trim(),
        rootPath: rootPath.trim(),
        brief: brief.trim() || undefined,
        conventions: conventions.length > 0 ? conventions : undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-lg rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold">Register Project</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Reads README, ARCHITECTURE.md, and manifests. Never modifies the repository.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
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
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Project Name *
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="my-service"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Local Repository Path *
            </label>
            <input
              value={rootPath}
              onChange={(e) => setRootPath(e.target.value)}
              placeholder="/home/you/projects/my-service"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Overview Override (optional)
            </label>
            <textarea
              rows={3}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="Leave blank to draft from README.md and top-level layout"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Conventions (optional, one per line)
            </label>
            <textarea
              rows={2}
              value={conventionsText}
              onChange={(e) => setConventionsText(e.target.value)}
              placeholder="Keep route handlers thin"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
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
              disabled={submitting}
              className="rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 dark:text-slate-950"
            >
              {submitting ? "Registering…" : "Register Project"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
