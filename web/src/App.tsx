import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  BookOpen,
  Boxes,
  Compass,
  Download,
  FolderGit2,
  KeyRound,
  Lock,
  Moon,
  Plus,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import {
  api,
  type DecisionRecord,
  type HealthInfo,
  type ModuleSummaryRecord,
  type ProjectBriefResult,
  type ProjectSummaryStats,
  type RevisionEntityType,
} from "./api";
import { BriefTab } from "./components/BriefTab";
import { DecisionsTab } from "./components/DecisionsTab";
import { DeleteProjectModal } from "./components/DeleteProjectModal";
import { HistoryDrawer } from "./components/HistoryDrawer";
import { InitProjectModal } from "./components/InitProjectModal";
import { ModulesTab } from "./components/ModulesTab";
import { PlaygroundTab } from "./components/PlaygroundTab";
import { SettingsModal } from "./components/SettingsModal";

type ActiveTab = "brief" | "decisions" | "modules" | "playground";

interface HistoryTarget {
  entityType: RevisionEntityType;
  entityRef?: string;
  entityLabel: string;
  currentVersion: number;
}

export function App() {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem("memoria_theme");
    if (saved) return saved === "dark";
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  });

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [projects, setProjects] = useState<ProjectSummaryStats[]>([]);
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [briefData, setBriefData] = useState<ProjectBriefResult | null>(null);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>("brief");
  const [loading, setLoading] = useState(true);
  const [checkingDrift, setCheckingDrift] = useState(false);

  const [showInitModal, setShowInitModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<HistoryTarget | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "error" } | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("memoria_theme", dark ? "dark" : "light");
  }, [dark]);

  const notify = useCallback((msg: string, tone: "ok" | "error" = "ok") => {
    setToast({ msg, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4500);
  }, []);

  const loadProjects = useCallback(
    async (preferProject?: string) => {
      try {
        const [healthRes, listRes] = await Promise.all([api.health(), api.listProjects()]);
        setHealth(healthRes);
        setProjects(listRes.projects);
        setSelectedProject((current) => {
          if (preferProject && listRes.projects.some((p) => p.name === preferProject)) {
            return preferProject;
          }
          if (current && listRes.projects.some((p) => p.name === current)) {
            return current;
          }
          return listRes.projects[0]?.name ?? null;
        });
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  const loadProjectData = useCallback(
    async (projectName: string) => {
      try {
        const [briefRes, decRes] = await Promise.all([
          api.getBrief(projectName),
          api.listDecisions(projectName),
        ]);
        setBriefData(briefRes);
        setDecisions(decRes.decisions);
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [notify]
  );

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    if (selectedProject) {
      loadProjectData(selectedProject);
    } else {
      setBriefData(null);
      setDecisions([]);
    }
  }, [selectedProject, loadProjectData]);

  const refreshAll = useCallback(async () => {
    await loadProjects(selectedProject ?? undefined);
    if (selectedProject) {
      await loadProjectData(selectedProject);
    }
  }, [loadProjects, loadProjectData, selectedProject]);

  const handleCheckDrift = async () => {
    if (!selectedProject) return;
    setCheckingDrift(true);
    try {
      const report = await api.checkDrift(selectedProject, !health?.readOnly);
      await refreshAll();
      if (report.drifted.length === 0) {
        notify(`Drift check clean (${report.checkedAnchors} anchor(s) verified).`);
      } else {
        notify(`${report.drifted.length} drifted anchor(s) detected across ${selectedProject}.`, "error");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCheckingDrift(false);
    }
  };

  const handleExport = async () => {
    if (!selectedProject) return;
    try {
      const res = await api.exportProject(selectedProject);
      notify(`Exported ${res.decisionCount} decision(s) to ${res.path}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleImport = async () => {
    if (!selectedProject) return;
    try {
      const res = await api.importProject(selectedProject);
      await refreshAll();
      notify(`Imported ${res.decisionCount} decision(s) from ${res.path}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const readOnly = Boolean(health?.readOnly);

  const openDecisionHistory = (d: DecisionRecord) => {
    setHistoryTarget({
      entityType: "decision",
      entityRef: d.code,
      entityLabel: `${d.code}: ${d.title}`,
      currentVersion: d.version,
    });
  };

  const openSummaryHistory = (s: ModuleSummaryRecord) => {
    setHistoryTarget({
      entityType: "summary",
      entityRef: s.path,
      entityLabel: s.path,
      currentVersion: s.version,
    });
  };

  const tabs: Array<{ id: ActiveTab; label: string; icon: typeof BookOpen }> = [
    { id: "brief", label: "Brief & Architecture", icon: BookOpen },
    { id: "decisions", label: "Decisions", icon: FolderGit2 },
    { id: "modules", label: "Modules", icon: Boxes },
    { id: "playground", label: "Context Playground", icon: Compass },
  ];

  return (
    <div className="flex h-full min-h-screen flex-col md:flex-row">
      {/* Sidebar */}
      <aside className="flex w-full flex-col border-b border-[var(--border)] bg-[var(--surface)] md:w-64 md:shrink-0 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3.5">
          <div>
            <h1 className="text-base font-bold tracking-tight">Memoria</h1>
            <p className="text-[11px] text-[var(--text-muted)]">Decision & Context Memory</p>
          </div>
          {readOnly && (
            <span
              className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300"
              title="MEMORIA_READ_ONLY=true"
            >
              <Lock className="h-3 w-3" /> RO
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <div className="mb-2 flex items-center justify-between px-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Projects
            </span>
            {!readOnly && (
              <button
                onClick={() => setShowInitModal(true)}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
              >
                <Plus className="h-3 w-3" /> Add
              </button>
            )}
          </div>

          {projects.length === 0 ? (
            <p className="px-2 py-4 text-xs text-[var(--text-muted)]">
              {loading ? "Loading…" : "No projects registered yet."}
            </p>
          ) : (
            projects.map((p) => {
              const active = p.name === selectedProject;
              return (
                <button
                  key={p.name}
                  onClick={() => setSelectedProject(p.name)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm transition ${
                    active
                      ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                      : "hover:bg-[var(--surface-muted)]"
                  }`}
                >
                  <span className="truncate">{p.name}</span>
                  <span className="ml-2 flex shrink-0 items-center gap-1 font-mono text-[10px]">
                    <span className="rounded bg-[var(--surface)] px-1.5 py-0.5 text-[var(--text-muted)]">
                      {p.activeDecisions}
                    </span>
                    {p.driftedDecisions > 0 && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
                        {p.driftedDecisions}!
                      </span>
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border)] px-3 py-2.5">
          <span className="truncate text-[11px] text-[var(--text-muted)]">
            {health ? (health.ollamaEnabled ? "FTS5 + Ollama" : "FTS5 search") : "Disconnected"}
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setShowSettingsModal(true)}
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
              title="API Key Settings"
            >
              <KeyRound className="h-4 w-4" />
            </button>
            <button
              onClick={() => setDark((d) => !d)}
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
              title="Toggle theme"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex min-w-0 flex-1 flex-col">
        {selectedProject && briefData ? (
          <>
            <header className="border-b border-[var(--border)] bg-[var(--surface)] px-6 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
                <div className="min-w-0">
                  <h2 className="truncate text-xl font-semibold">{briefData.project.name}</h2>
                  {briefData.project.rootPath && (
                    <p className="truncate font-mono text-xs text-[var(--text-muted)]">
                      {briefData.project.rootPath}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleCheckDrift}
                    disabled={checkingDrift}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    <Activity className="h-3.5 w-3.5" />
                    {checkingDrift ? "Checking…" : "Check Drift"}
                  </button>
                  <button
                    onClick={handleExport}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Download className="h-3.5 w-3.5" /> Export
                  </button>
                  {!readOnly && (
                    <button
                      onClick={handleImport}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <Upload className="h-3.5 w-3.5" /> Import
                    </button>
                  )}
                  {!readOnly && (
                    <button
                      onClick={() => setShowDeleteModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-[var(--bg)] px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                      title="Delete project from Memoria (UI only)"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  )}
                </div>
              </div>

              <nav className="-mb-px flex flex-wrap gap-1">
                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition ${
                        active
                          ? "border-[var(--accent)] text-[var(--accent)]"
                          : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </nav>
            </header>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              <div className="mx-auto max-w-5xl">
                {activeTab === "brief" && (
                  <BriefTab
                    data={briefData}
                    readOnly={readOnly}
                    onUpdated={refreshAll}
                    onOpenHistory={() =>
                      setHistoryTarget({
                        entityType: "project_brief",
                        entityLabel: briefData.project.name,
                        currentVersion: briefData.project.version,
                      })
                    }
                    onNotify={notify}
                  />
                )}
                {activeTab === "decisions" && (
                  <DecisionsTab
                    project={selectedProject}
                    decisions={decisions}
                    readOnly={readOnly}
                    onUpdated={refreshAll}
                    onOpenHistory={openDecisionHistory}
                    onNotify={notify}
                  />
                )}
                {activeTab === "modules" && (
                  <ModulesTab
                    project={selectedProject}
                    summaries={briefData.moduleSummaries}
                    readOnly={readOnly}
                    onUpdated={refreshAll}
                    onOpenHistory={openSummaryHistory}
                    onNotify={notify}
                  />
                )}
                {activeTab === "playground" && (
                  <PlaygroundTab project={selectedProject} onNotify={notify} />
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <div className="max-w-md space-y-2">
              <h2 className="text-xl font-semibold">Welcome to Memoria</h2>
              <p className="text-sm text-[var(--text-muted)]">
                Register a local project repository to inspect its architecture, record versioned
                decisions anchored to code symbols, and share identical context across AI models.
              </p>
            </div>
            {!readOnly && (
              <button
                onClick={() => setShowInitModal(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] dark:text-slate-950"
              >
                <Plus className="h-4 w-4" /> Register First Project
              </button>
            )}
          </div>
        )}
      </main>

      {showInitModal && (
        <InitProjectModal
          onClose={() => setShowInitModal(false)}
          onSubmit={async (body) => {
            await api.initProject(body);
            await loadProjects(body.name);
            setSelectedProject(body.name);
            notify(`Registered project "${body.name}".`);
          }}
        />
      )}

      {showDeleteModal && briefData && (
        <DeleteProjectModal
          projectName={briefData.project.name}
          decisionCount={briefData.stats.totalCount}
          summaryCount={briefData.stats.summaryCount}
          onClose={() => setShowDeleteModal(false)}
          onConfirm={async () => {
            const name = briefData.project.name;
            const res = await api.deleteProject(name);
            setSelectedProject(null);
            setBriefData(null);
            setDecisions([]);
            setHistoryTarget(null);
            await loadProjects();
            notify(
              `Deleted "${name}" (${res.deleted.deletedDecisions} decision(s), ${res.deleted.deletedSummaries} summary/summaries).`
            );
          }}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          onClose={() => setShowSettingsModal(false)}
          onSaved={() => {
            loadProjects(selectedProject ?? undefined);
            notify("Saved API key settings.");
          }}
        />
      )}

      {historyTarget && selectedProject && (
        <HistoryDrawer
          open
          project={selectedProject}
          entityType={historyTarget.entityType}
          entityRef={historyTarget.entityRef}
          entityLabel={historyTarget.entityLabel}
          currentVersion={historyTarget.currentVersion}
          readOnly={readOnly}
          onClose={() => setHistoryTarget(null)}
          onRestored={async (targetVer) => {
            await refreshAll();
            setHistoryTarget((prev) =>
              prev ? { ...prev, currentVersion: prev.currentVersion + 1 } : null
            );
            notify(`Restored ${historyTarget.entityLabel} from v${targetVer}.`);
          }}
          onError={(msg) => notify(msg, "error")}
        />
      )}

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border px-4 py-2.5 text-xs font-medium shadow-lg ${
            toast.tone === "error"
              ? "border-rose-500/30 bg-rose-950 text-rose-100"
              : "border-emerald-500/30 bg-slate-900 text-emerald-100"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
