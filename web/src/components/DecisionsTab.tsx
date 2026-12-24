import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  GitBranch,
  History,
  Plus,
  Search,
} from "lucide-react";
import {
  api,
  type DecisionRecord,
  type DecisionStatus,
  type DecisionStrength,
} from "../api";
import { DecisionModal } from "./DecisionModal";

interface DecisionsTabProps {
  project: string;
  decisions: DecisionRecord[];
  readOnly: boolean;
  onUpdated: () => Promise<void>;
  onOpenHistory: (decision: DecisionRecord) => void;
  onNotify: (msg: string, tone?: "ok" | "error") => void;
}

const STATUS_PILLS: Array<DecisionStatus | "all"> = [
  "all",
  "active",
  "drifted",
  "superseded",
  "deprecated",
];

function strengthStyle(strength: DecisionStrength): string {
  switch (strength) {
    case "hard_constraint":
      return "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300";
    case "preference":
      return "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300";
    case "historical":
      return "border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-300";
  }
}

function statusStyle(status: DecisionStatus): string {
  switch (status) {
    case "active":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "drifted":
      return "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300";
    case "superseded":
      return "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300";
    case "deprecated":
      return "border-slate-500/30 bg-slate-500/10 text-slate-500 dark:text-slate-400";
  }
}

export function DecisionsTab({
  project,
  decisions,
  readOnly,
  onUpdated,
  onOpenHistory,
  onNotify,
}: DecisionsTabProps) {
  const [statusFilter, setStatusFilter] = useState<DecisionStatus | "all">("all");
  const [strengthFilter, setStrengthFilter] = useState<DecisionStrength | "all">("all");
  const [authorFilter, setAuthorFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<
    | null
    | { mode: "create" }
    | { mode: "edit"; decision: DecisionRecord }
    | { mode: "supersede"; code: string }
  >(null);
  const [reverifyingCode, setReverifyingCode] = useState<string | null>(null);

  const authors = useMemo(() => {
    const set = new Set<string>();
    for (const d of decisions) set.add(d.recordedBy);
    return Array.from(set).sort();
  }, [decisions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return decisions.filter((d) => {
      if (statusFilter !== "all" && d.status !== statusFilter) return false;
      if (strengthFilter !== "all" && d.strength !== strengthFilter) return false;
      if (authorFilter !== "all" && d.recordedBy !== authorFilter) return false;
      if (!q) return true;
      const hay = [
        d.code,
        d.title,
        d.decision,
        d.rationale,
        d.revisitWhen,
        d.recordedBy,
        ...d.tags,
        ...d.constraints,
        ...d.rejectedAlternatives,
        ...d.anchors.map((a) => `${a.path} ${a.symbol ?? ""}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [decisions, statusFilter, strengthFilter, authorFilter, query]);

  const handleReverify = async (d: DecisionRecord) => {
    setReverifyingCode(d.code);
    try {
      const res = await api.updateDecision(project, d.code, {
        reverifyAnchors: true,
        changeSummary: "Re-verified anchors via UI",
        recordedBy: "human-ui",
      });
      await onUpdated();
      if (res.warnings.length > 0) {
        onNotify(
          `Re-verified ${d.code} with warnings: ${res.warnings.map((w) => `${w.path} (${w.reason})`).join(", ")}`,
          "error"
        );
      } else {
        onNotify(`Re-verified ${d.code} (now ${res.decision.status}).`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setReverifyingCode(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          Decisions <span className="text-sm font-normal text-[var(--text-muted)]">({filtered.length})</span>
        </h2>
        {!readOnly && (
          <button
            onClick={() => setModal({ mode: "create" })}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] dark:text-slate-950"
          >
            <Plus className="h-3.5 w-3.5" /> New Decision
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
        <div className="flex flex-wrap gap-1">
          {STATUS_PILLS.map((pill) => (
            <button
              key={pill}
              onClick={() => setStatusFilter(pill)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                statusFilter === pill
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              }`}
            >
              {pill}
            </button>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select
            value={strengthFilter}
            onChange={(e) => setStrengthFilter(e.target.value as DecisionStrength | "all")}
            className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
          >
            <option value="all">All strengths</option>
            <option value="hard_constraint">hard_constraint</option>
            <option value="preference">preference</option>
            <option value="historical">historical</option>
          </select>

          <select
            value={authorFilter}
            onChange={(e) => setAuthorFilter(e.target.value)}
            className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
          >
            <option value="all">All authors / models</option>
            {authors.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter decisions…"
              className="w-44 rounded-md border border-[var(--border)] bg-[var(--bg)] py-1.5 pl-8 pr-2.5 text-xs focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-10 text-center text-sm text-[var(--text-muted)]">
          No matching decisions yet.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((d) => (
            <article
              key={d.id}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[var(--accent)]">{d.code}</span>
                    <h3 className="text-base font-semibold">{d.title}</h3>
                    <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                      v{d.version}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${strengthStyle(d.strength)}`}
                    >
                      {d.strength}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusStyle(d.status)}`}
                    >
                      {d.status === "drifted" && <AlertTriangle className="h-3 w-3" />}
                      {d.status}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">
                    recorded by <span className="font-mono text-[var(--text)]">{d.recordedBy}</span>
                    {d.commitSha && (
                      <>
                        {" · "}commit{" "}
                        <span className="font-mono text-[var(--text)]">{d.commitSha.slice(0, 8)}</span>
                      </>
                    )}
                    {" · "}updated {new Date(d.updatedAt).toLocaleString()}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => onOpenHistory(d)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <History className="h-3.5 w-3.5" /> History
                  </button>
                  {!readOnly && (
                    <>
                      {d.status === "drifted" && (
                        <button
                          onClick={() => handleReverify(d)}
                          disabled={reverifyingCode === d.code}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {reverifyingCode === d.code ? "Verifying…" : "Re-verify"}
                        </button>
                      )}
                      <button
                        onClick={() => setModal({ mode: "supersede", code: d.code })}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        <GitBranch className="h-3.5 w-3.5" /> Supersede
                      </button>
                      <button
                        onClick={() => setModal({ mode: "edit", decision: d })}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        <Edit3 className="h-3.5 w-3.5" /> Edit
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Decision
                  </p>
                  <p className="whitespace-pre-wrap leading-relaxed">{d.decision}</p>
                </div>
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Rationale
                  </p>
                  <p className="whitespace-pre-wrap leading-relaxed text-[var(--text)]/90">{d.rationale}</p>
                </div>
              </div>

              {(d.constraints.length > 0 || d.rejectedAlternatives.length > 0) && (
                <div className="grid gap-3 border-t border-[var(--border)] pt-3 text-xs sm:grid-cols-2">
                  {d.constraints.length > 0 && (
                    <div>
                      <p className="mb-1 font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Constraints
                      </p>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {d.constraints.map((c, idx) => (
                          <li key={idx}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {d.rejectedAlternatives.length > 0 && (
                    <div>
                      <p className="mb-1 font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Rejected Alternatives
                      </p>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {d.rejectedAlternatives.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {d.revisitWhen && (
                <p className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
                  <span className="font-semibold text-[var(--text-muted)]">Revisit when: </span>
                  {d.revisitWhen}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-2.5 text-[11px]">
                {d.anchors.map((a) => {
                  const lineLabel =
                    a.startLine && a.endLine ? `:L${a.startLine}-${a.endLine}` : "";
                  const label =
                    a.type === "project"
                      ? "project-wide"
                      : a.type === "symbol"
                        ? `${a.path}::${a.symbol}${lineLabel}`
                        : `${a.type}:${a.path}${lineLabel}`;
                  return (
                    <span
                      key={a.id}
                      className="rounded border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 font-mono"
                    >
                      {label}
                    </span>
                  );
                })}
                {d.supersededBy && (
                  <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-indigo-700 dark:text-indigo-300">
                    superseded by {d.supersededBy}
                  </span>
                )}
                {d.links.map((l, idx) => (
                  <span
                    key={idx}
                    className="rounded border border-[var(--border)] px-2 py-0.5 font-mono text-[var(--text-muted)]"
                  >
                    {l.direction === "outgoing"
                      ? `${l.relation} → ${l.toCode}`
                      : `${l.fromCode} → ${l.relation}`}
                  </span>
                ))}
                {d.tags.map((t) => (
                  <span key={t} className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--accent)]">
                    #{t}
                  </span>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}

      {modal && (
        <DecisionModal
          mode={modal.mode === "edit" ? "edit" : "create"}
          initial={modal.mode === "edit" ? modal.decision : undefined}
          supersedeCode={modal.mode === "supersede" ? modal.code : undefined}
          onClose={() => setModal(null)}
          onSubmit={async (payload) => {
            if (modal.mode === "edit") {
              const res = await api.updateDecision(project, modal.decision.code, payload);
              await onUpdated();
              onNotify(
                `Updated ${res.decision.code} to v${res.decision.version}` +
                  (res.warnings.length ? ` (${res.warnings.length} anchor warning(s))` : "")
              );
            } else {
              const res = await api.recordDecision(project, payload);
              await onUpdated();
              onNotify(
                `Recorded ${res.decision.code}` +
                  (res.warnings.length ? ` (${res.warnings.length} anchor warning(s))` : "")
              );
            }
          }}
        />
      )}
    </div>
  );
}
