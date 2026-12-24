import { useState, type FormEvent } from "react";
import { KeyRound, X } from "lucide-react";
import { getApiKey, setApiKey } from "../api";

interface SettingsModalProps {
  onClose: () => void;
  onSaved: () => void;
}

export function SettingsModal({ onClose, onSaved }: SettingsModalProps) {
  const [key, setKey] = useState(getApiKey());

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setApiKey(key);
    onSaved();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-base font-semibold">API Connection</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4 text-sm">
          <p className="text-xs text-[var(--text-muted)]">
            Only required if the Memoria server was started with{" "}
            <code className="rounded bg-[var(--surface-muted)] px-1 py-0.5 font-mono">
              MEMORIA_API_KEY
            </code>
            . Stored locally in your browser.
          </p>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Bearer Token
            </label>
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="Leave empty for unauthenticated localhost"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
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
              className="rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] dark:text-slate-950"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
