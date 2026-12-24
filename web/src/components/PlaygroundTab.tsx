import { useState, type FormEvent } from "react";
import { AlertTriangle, FileCode2, Search } from "lucide-react";
import { api, type CodeContextResult, type SearchResult } from "../api";

interface PlaygroundTabProps {
  project: string;
  onNotify: (msg: string, tone?: "ok" | "error") => void;
}

export function PlaygroundTab({ project, onNotify }: PlaygroundTabProps) {
  const [mode, setMode] = useState<"context" | "search">("context");

  // Context lookup state
  const [pathsText, setPathsText] = useState("");
  const [symbol, setSymbol] = useState("");
  const [includeProjectWide, setIncludeProjectWide] = useState(true);
  const [contextResult, setContextResult] = useState<CodeContextResult | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);

  // Search state
  const [query, setQuery] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
  const [loadingSearch, setLoadingSearch] = useState(false);

  const runContext = async (e: FormEvent) => {
    e.preventDefault();
    const paths = pathsText
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (paths.length === 0) {
      onNotify("Enter at least one project-relative file path.", "error");
      return;
    }
    setLoadingContext(true);
    try {
      const res = await api.getCodeContext(project, {
        paths,
        symbol: symbol.trim() || undefined,
        includeProjectWide,
      });
      setContextResult(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setLoadingContext(false);
    }
  };

  const runSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setLoadingSearch(true);
    try {
      const res = await api.searchMemory(project, {
        query: query.trim(),
        includeInactive,
        limit: 15,
      });
      setSearchResults(res.results);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setLoadingSearch(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Context Playground</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Preview the exact context AI models receive when querying Memoria.
          </p>
        </div>
        <div className="flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1 text-xs">
          <button
            onClick={() => setMode("context")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
              mode === "context" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--text-muted)]"
            }`}
          >
            <FileCode2 className="h-3.5 w-3.5" /> Code Context
          </button>
          <button
            onClick={() => setMode("search")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
              mode === "search" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--text-muted)]"
            }`}
          >
            <Search className="h-3.5 w-3.5" /> Memory Search
          </button>
        </div>
      </div>

      {mode === "context" ? (
        <div className="space-y-4">
          <form
            onSubmit={runContext}
            className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm"
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                  Relative Path(s) (comma-separated)
                </label>
                <input
                  value={pathsText}
                  onChange={(e) => setPathsText(e.target.value)}
                  placeholder="src/auth/verify.ts, src/server.ts"
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                  Symbol (optional)
                </label>
                <input
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                  placeholder="verifyToken"
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={includeProjectWide}
                  onChange={(e) => setIncludeProjectWide(e.target.checked)}
                />
                Include project-wide decisions
              </label>
              <button
                type="submit"
                disabled={loadingContext}
                className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 dark:text-slate-950"
              >
                {loadingContext ? "Loading…" : "Run get_code_context"}
              </button>
            </div>
          </form>

          {contextResult && (
            <div className="space-y-4">
              <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
                <h3 className="text-sm font-semibold">
                  Governing Decisions ({contextResult.decisions.length})
                </h3>
                {contextResult.decisions.length === 0 ? (
                  <p className="text-xs italic text-[var(--text-muted)]">
                    No decisions matched those paths.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {contextResult.decisions.map(({ decision: d, matchReasons, liveDrift }) => (
                      <div
                        key={d.id}
                        className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-1.5 text-sm"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[var(--accent)]">
                            {d.code}
                          </span>
                          <span className="font-semibold">{d.title}</span>
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            v{d.version} · {d.strength}
                          </span>
                          {liveDrift.length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              drift: {liveDrift.map((x) => x.reason).join(", ")}
                            </span>
                          )}
                        </div>
                        <p className="text-xs">{d.decision}</p>
                        <p className="text-xs text-[var(--text-muted)]">{d.rationale}</p>
                        <p className="font-mono text-[11px] text-[var(--text-muted)]">
                          matched via: {matchReasons.join(", ")}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {contextResult.moduleSummaries.length > 0 && (
                <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2">
                  <h3 className="text-sm font-semibold">Module Summaries</h3>
                  {contextResult.moduleSummaries.map((s) => (
                    <div key={s.id} className="text-xs">
                      <span className="font-mono font-semibold text-[var(--accent)]">{s.path}</span>{" "}
                      (v{s.version}): {s.summary}
                    </div>
                  ))}
                </section>
              )}

              {contextResult.architectureExcerpt && (
                <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2">
                  <h3 className="text-sm font-semibold">Architecture Excerpt</h3>
                  <pre className="whitespace-pre-wrap break-words rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-xs">
                    {contextResult.architectureExcerpt}
                  </pre>
                </section>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <form
            onSubmit={runSearch}
            className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm"
          >
            <div className="flex flex-wrap gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search decisions, rationale, rejected ideas, paths…"
                className="min-w-[220px] flex-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={loadingSearch}
                className="rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 dark:text-slate-950"
              >
                {loadingSearch ? "Searching…" : "Search"}
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
              />
              Include superseded / deprecated decisions
            </label>
          </form>

          {searchResults && (
            <div className="space-y-2.5">
              {searchResults.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--text-muted)]">
                  No matches found.
                </div>
              ) : (
                searchResults.map((r, idx) => (
                  <div
                    key={r.entityId}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-[var(--text-muted)]">#{idx + 1}</span>
                        <span className="text-sm font-semibold">{r.title}</span>
                        {r.decision && (
                          <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[10px]">
                            v{r.decision.version} · {r.decision.status}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        score {r.score.toFixed(4)}
                        {r.ftsRank !== null ? ` · fts#${r.ftsRank}` : ""}
                        {r.vectorRank !== null ? ` · vec#${r.vectorRank}` : ""}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">{r.snippet}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
