import { useEffect, useState, type FormEvent } from "react";
import { Edit3, History, RefreshCw, Save } from "lucide-react";
import { api, type ProjectBriefResult } from "../api";

interface BriefTabProps {
  data: ProjectBriefResult;
  readOnly: boolean;
  onUpdated: () => Promise<void>;
  onOpenHistory: () => void;
  onNotify: (msg: string, tone?: "ok" | "error") => void;
}

export function BriefTab({ data, readOnly, onUpdated, onOpenHistory, onNotify }: BriefTabProps) {
  const { project } = data;
  const [editing, setEditing] = useState(false);
  const [brief, setBrief] = useState(project.brief);
  const [architecture, setArchitecture] = useState(project.architecture);
  const [stackText, setStackText] = useState(project.stack.join(", "));
  const [conventionsText, setConventionsText] = useState(project.conventions.join("\n"));
  const [changeSummary, setChangeSummary] = useState("");
  const [saving, setSaving] = useState(false);
  const [rescanning, setRescanning] = useState(false);

  useEffect(() => {
    setBrief(project.brief);
    setArchitecture(project.architecture);
    setStackText(project.stack.join(", "));
    setConventionsText(project.conventions.join("\n"));
    setChangeSummary("");
    setEditing(false);
  }, [project.name, project.version]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const stack = stackText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const conventions = conventionsText
        .split("\n")
        .map((c) => c.trim())
        .filter(Boolean);
      await api.updateBrief(project.name, {
        brief,
        architecture,
        stack,
        conventions,
        changeSummary: changeSummary.trim() || undefined,
        recordedBy: "human-ui",
      });
      await onUpdated();
      setEditing(false);
      onNotify(`Saved brief v${project.version + 1}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await api.updateBrief(project.name, {
        rescanArchitecture: true,
        changeSummary: "Rescanned architecture from repository",
        recordedBy: "human-ui",
      });
      await onUpdated();
      onNotify("Architecture rescanned from repository.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRescanning(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-lg font-semibold">Brief & Architecture</h2>
          <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--accent)]">
            v{project.version}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onOpenHistory}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <History className="h-3.5 w-3.5" /> History
          </button>
          {project.rootPath && !readOnly && (
            <button
              onClick={handleRescan}
              disabled={rescanning}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${rescanning ? "animate-spin" : ""}`} />
              Rescan Architecture
            </button>
          )}
          {!readOnly && !editing && (
            <button
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] dark:text-slate-950"
            >
              <Edit3 className="h-3.5 w-3.5" /> Edit
            </button>
          )}
        </div>
      </div>

      {editing ? (
        <form
          onSubmit={handleSave}
          className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 text-sm"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Overview</label>
            <textarea
              rows={5}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Architecture
            </label>
            <textarea
              rows={10}
              value={architecture}
              onChange={(e) => setArchitecture(e.target.value)}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Stack (comma-separated)
              </label>
              <input
                value={stackText}
                onChange={(e) => setStackText(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Change Summary (optional)
              </label>
              <input
                value={changeSummary}
                onChange={(e) => setChangeSummary(e.target.value)}
                placeholder="Documented new service layer"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Conventions (one per line)
            </label>
            <textarea
              rows={4}
              value={conventionsText}
              onChange={(e) => setConventionsText(e.target.value)}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
            <button
              type="button"
              onClick={() => {
                setBrief(project.brief);
                setArchitecture(project.architecture);
                setStackText(project.stack.join(", "));
                setConventionsText(project.conventions.join("\n"));
                setEditing(false);
              }}
              className="rounded-md border border-[var(--border)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-muted)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 dark:text-slate-950"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Saving…" : `Save as v${project.version + 1}`}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[var(--text-muted)]">Active Decisions</p>
              <p className="mt-1 text-2xl font-semibold">{data.stats.activeCount}</p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[var(--text-muted)]">Drifted</p>
              <p
                className={`mt-1 text-2xl font-semibold ${
                  data.stats.driftedCount > 0 ? "text-amber-600 dark:text-amber-400" : ""
                }`}
              >
                {data.stats.driftedCount}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[var(--text-muted)]">Total Decisions</p>
              <p className="mt-1 text-2xl font-semibold">{data.stats.totalCount}</p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[var(--text-muted)]">Module Summaries</p>
              <p className="mt-1 text-2xl font-semibold">{data.stats.summaryCount}</p>
            </div>
          </div>

          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2.5">
            <h3 className="text-sm font-semibold">Overview</h3>
            {project.brief ? (
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">
                {project.brief}
              </pre>
            ) : (
              <p className="text-sm italic text-[var(--text-muted)]">No overview written yet.</p>
            )}
            {project.stack.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-2">
                {project.stack.map((tech) => (
                  <span
                    key={tech}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-0.5 font-mono text-xs"
                  >
                    {tech}
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Architecture</h3>
              {project.architectureSource && (
                <span className="rounded border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                  source: {project.architectureSource}
                </span>
              )}
            </div>
            {project.architecture ? (
              <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 font-mono text-xs leading-relaxed">
                {project.architecture}
              </pre>
            ) : (
              <p className="text-sm italic text-[var(--text-muted)]">
                No architecture doc detected. Add one in Edit or place{" "}
                <code className="font-mono">ARCHITECTURE.md</code> in the repository and rescan.
              </p>
            )}
          </section>

          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2.5">
            <h3 className="text-sm font-semibold">Conventions</h3>
            {project.conventions.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {project.conventions.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm italic text-[var(--text-muted)]">No conventions recorded yet.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
