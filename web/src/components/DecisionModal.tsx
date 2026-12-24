import { useState, type FormEvent } from "react";
import { Plus, Trash2, X } from "lucide-react";
import type {
  AnchorType,
  CodeAnchorInput,
  DecisionRecord,
  DecisionStatus,
  DecisionStrength,
} from "../api";

interface DecisionModalProps {
  mode: "create" | "edit";
  initial?: DecisionRecord;
  supersedeCode?: string;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    decision: string;
    rationale: string;
    rejectedAlternatives: string[];
    constraints: string[];
    tags: string[];
    strength: DecisionStrength;
    status?: DecisionStatus;
    revisitWhen: string;
    anchors: CodeAnchorInput[];
    supersedes?: string;
    changeSummary?: string;
    recordedBy: string;
  }) => Promise<void>;
}

function splitLines(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitComma(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function DecisionModal({
  mode,
  initial,
  supersedeCode,
  onClose,
  onSubmit,
}: DecisionModalProps) {
  const [title, setTitle] = useState(
    mode === "edit" ? initial?.title ?? "" : supersedeCode ? `Supersede ${supersedeCode}: ` : ""
  );
  const [decision, setDecision] = useState(mode === "edit" ? initial?.decision ?? "" : "");
  const [rationale, setRationale] = useState(mode === "edit" ? initial?.rationale ?? "" : "");
  const [strength, setStrength] = useState<DecisionStrength>(initial?.strength ?? "preference");
  const [status, setStatus] = useState<DecisionStatus>(initial?.status ?? "active");
  const [revisitWhen, setRevisitWhen] = useState(initial?.revisitWhen ?? "");
  const [constraintsText, setConstraintsText] = useState(
    mode === "edit" ? (initial?.constraints ?? []).join("\n") : ""
  );
  const [rejectedText, setRejectedText] = useState(
    mode === "edit" ? (initial?.rejectedAlternatives ?? []).join("\n") : ""
  );
  const [tagsText, setTagsText] = useState((initial?.tags ?? []).join(", "));
  const [recordedBy, setRecordedBy] = useState("human-ui");
  const [changeSummary, setChangeSummary] = useState("");
  const [anchors, setAnchors] = useState<CodeAnchorInput[]>(
    initial?.anchors?.length
      ? initial.anchors.map((a) => ({
          type: a.type,
          path: a.path || undefined,
          symbol: a.symbol || undefined,
        }))
      : [{ type: "project" }]
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateAnchor = (index: number, patch: Partial<CodeAnchorInput>) => {
    setAnchors((prev) =>
      prev.map((a, i) => {
        if (i !== index) return a;
        const next = { ...a, ...patch };
        if (patch.type === "project") {
          return { type: "project" };
        }
        if (patch.type && patch.type !== "symbol") {
          delete next.symbol;
        }
        return next;
      })
    );
  };

  const addAnchor = () => {
    setAnchors((prev) => [...prev, { type: "file", path: "" }]);
  };

  const removeAnchor = (index: number) => {
    setAnchors((prev) => (prev.length === 1 ? [{ type: "project" }] : prev.filter((_, i) => i !== index)));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim() || !decision.trim() || !rationale.trim()) {
      setError("Title, decision, and rationale are required.");
      return;
    }
    const cleanAnchors: CodeAnchorInput[] = anchors.map((a) => {
      if (a.type === "project") return { type: "project" };
      if (a.type === "symbol") {
        return { type: "symbol", path: a.path?.trim() ?? "", symbol: a.symbol?.trim() ?? "" };
      }
      return { type: a.type, path: a.path?.trim() ?? "" };
    });

    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim(),
        decision: decision.trim(),
        rationale: rationale.trim(),
        rejectedAlternatives: splitLines(rejectedText),
        constraints: splitLines(constraintsText),
        tags: splitComma(tagsText),
        strength,
        ...(mode === "edit" ? { status, changeSummary: changeSummary.trim() || undefined } : {}),
        revisitWhen: revisitWhen.trim(),
        anchors: cleanAnchors,
        ...(supersedeCode ? { supersedes: supersedeCode } : {}),
        recordedBy: recordedBy.trim() || "human-ui",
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
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold">
              {mode === "edit"
                ? `Edit ${initial?.code}`
                : supersedeCode
                  ? `Supersede ${supersedeCode}`
                  : "Record Decision"}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              {mode === "edit"
                ? `Saves as v${(initial?.version ?? 1) + 1} while preserving full history.`
                : "Capture rationale and code anchors so future sessions have context."}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Title *</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Use HMAC-SHA256 for API tokens"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Strength</label>
              <select
                value={strength}
                onChange={(e) => setStrength(e.target.value as DecisionStrength)}
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="hard_constraint">hard_constraint</option>
                <option value="preference">preference</option>
                <option value="historical">historical</option>
              </select>
            </div>
            {mode === "edit" && (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as DecisionStatus)}
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="active">active</option>
                  <option value="drifted">drifted</option>
                  <option value="superseded">superseded</option>
                  <option value="deprecated">deprecated</option>
                </select>
              </div>
            )}
            <div className={mode === "edit" ? "" : "sm:col-span-2"}>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Recorded By
              </label>
              <input
                value={recordedBy}
                onChange={(e) => setRecordedBy(e.target.value)}
                placeholder="human-ui, claude, codex, local-model..."
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Decision *</label>
            <textarea
              rows={2}
              value={decision}
              onChange={(e) => setDecision(e.target.value)}
              placeholder="What was chosen?"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Rationale *</label>
            <textarea
              rows={3}
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="Why was this choice made?"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Constraints (one per line)
              </label>
              <textarea
                rows={3}
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
                placeholder="Never log raw secrets"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Rejected Alternatives (one per line)
              </label>
              <textarea
                rows={3}
                value={rejectedText}
                onChange={(e) => setRejectedText(e.target.value)}
                placeholder="Opaque DB sessions (extra hop per request)"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Revisit When
              </label>
              <input
                value={revisitWhen}
                onChange={(e) => setRevisitWhen(e.target.value)}
                placeholder="e.g. When traffic exceeds 1k RPS"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Tags (comma-separated)
              </label>
              <input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="auth, security, api"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-muted)]">Code Anchors</span>
              <button
                type="button"
                onClick={addAnchor}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Anchor
              </button>
            </div>
            {anchors.map((a, idx) => (
              <div key={idx} className="flex flex-wrap items-center gap-2">
                <select
                  value={a.type}
                  onChange={(e) => updateAnchor(idx, { type: e.target.value as AnchorType })}
                  className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
                >
                  <option value="project">project</option>
                  <option value="glob">glob</option>
                  <option value="file">file</option>
                  <option value="symbol">symbol</option>
                </select>
                {a.type !== "project" && (
                  <input
                    value={a.path ?? ""}
                    onChange={(e) => updateAnchor(idx, { path: e.target.value })}
                    placeholder={a.type === "glob" ? "src/auth/**" : "src/auth/verify.ts"}
                    className="min-w-[180px] flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs"
                  />
                )}
                {a.type === "symbol" && (
                  <input
                    value={a.symbol ?? ""}
                    onChange={(e) => updateAnchor(idx, { symbol: e.target.value })}
                    placeholder="verifyToken"
                    className="w-40 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs"
                  />
                )}
                <button
                  type="button"
                  onClick={() => removeAnchor(idx)}
                  className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-rose-500"
                  aria-label="Remove anchor"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          {mode === "edit" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Change Summary (optional)
              </label>
              <input
                value={changeSummary}
                onChange={(e) => setChangeSummary(e.target.value)}
                placeholder="Briefly describe what changed and why"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          )}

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
              {submitting ? "Saving…" : mode === "edit" ? "Save New Version" : "Record Decision"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
