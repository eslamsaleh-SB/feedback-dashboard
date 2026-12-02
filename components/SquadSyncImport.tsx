"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";

type Change = { hr_code: string; name: string; role: string; from: string | null; to: string };
type Preview = { changes: Change[]; notFound: string[]; unchanged: number; squadsWithoutTL: string[] };

const norm = (h: string) => h.trim().toLowerCase().replace(/[\s_]+/g, " ");

// Admin: upload a manpower sheet (HR Code + Team) -> preview squad changes ->
// apply the ticked ones. Keeps users.squad (used for TeamLeader CC) in sync.
export default function SquadSyncImport() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<{ hr_code: string; squad: string }[]>([]);
  const [blank, setBlank] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [open, setOpen] = useState(false);

  async function loadPreview(r: { hr_code: string; squad: string }[]) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/squad-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: r }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Preview failed");
      setPreview(j);
      setSelected(new Set(j.changes.map((c: Change) => c.hr_code)));
    } catch (e: any) {
      setMsg({ type: "err", text: e.message });
    } finally {
      setBusy(false);
    }
  }

  function parse(file: File) {
    setPreview(null);
    setMsg(null);
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: norm,
      complete: (res) => {
        const headers = res.meta.fields ?? [];
        const codeKey = headers.find((h) => ["hr code", "hrcode", "code", "collector code"].includes(h));
        const teamKey = headers.find((h) => ["team", "squad", "squad name"].includes(h));
        if (!codeKey || !teamKey) {
          setMsg({ type: "err", text: 'The sheet needs an "HR Code" column and a "Team" (or "Squad") column.' });
          return;
        }
        let empty = 0;
        const out: { hr_code: string; squad: string }[] = [];
        for (const r of res.data) {
          const code = String(r[codeKey] ?? "").trim();
          const team = String(r[teamKey] ?? "").replace(/\s+/g, " ").trim();
          if (!code) continue;
          if (!team) { empty++; continue; }
          out.push({ hr_code: code, squad: team });
        }
        setBlank(empty);
        setRows(out);
        if (out.length === 0) setMsg({ type: "err", text: "No rows with both an HR Code and a Team." });
        else loadPreview(out);
      },
      error: (e) => setMsg({ type: "err", text: `Could not read the file: ${e.message}` }),
    });
  }

  async function apply() {
    if (!preview || selected.size === 0) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/squad-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, apply: Array.from(selected) }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Update failed");
      setMsg({ type: "ok", text: `Updated the squad of ${j.updated} user(s).` });
      setPreview(null);
      router.refresh();
    } catch (e: any) {
      setMsg({ type: "err", text: e.message });
    } finally {
      setBusy(false);
    }
  }

  const toggle = (code: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(code) ? n.delete(code) : n.add(code);
      return n;
    });

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Update squads from a sheet</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Upload a CSV with <span className="font-mono">HR Code</span> and <span className="font-mono">Team</span> columns.
            You&apos;ll see every squad change first, and only the ticked ones are saved. The squad decides which
            TeamLeader gets CC&apos;d on emails.
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setOpen(true); fileRef.current?.click(); }}
          disabled={busy}
          className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
        >
          {busy && !preview ? "Reading…" : "Choose sheet (CSV)"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt,text/csv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) parse(f);
            e.target.value = "";
          }}
        />
      </div>

      {open && preview && (
        <div className="space-y-3">
          <p className="text-sm">
            <b>{preview.changes.length}</b> change(s) · {preview.unchanged} already correct
            {preview.notFound.length > 0 && <> · <span className="text-amber-600">{preview.notFound.length} code(s) not in Users</span></>}
            {blank > 0 && <> · {blank} row(s) with an empty Team ignored</>}
          </p>

          {preview.squadsWithoutTL.length > 0 && (
            <p className="rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              No TeamLeader in: <b>{preview.squadsWithoutTL.join(", ")}</b>. Emails to collectors in these squads
              won&apos;t CC anyone. Check the spelling (e.g. &quot;OC A&quot; vs &quot;OC A`&quot;) or set a TeamLeader there.
            </p>
          )}

          {preview.changes.length > 0 && (
            <div className="max-h-[420px] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                  <tr className="text-left text-slate-500 dark:text-slate-400">
                    <th className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={selected.size === preview.changes.length}
                        onChange={(e) =>
                          setSelected(e.target.checked ? new Set(preview.changes.map((c) => c.hr_code)) : new Set())
                        }
                      />
                    </th>
                    <th className="px-3 py-2 font-medium">HR Code</th>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Role</th>
                    <th className="px-3 py-2 font-medium">Current squad</th>
                    <th className="px-3 py-2 font-medium">New squad</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.changes.map((c) => (
                    <tr key={c.hr_code} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="px-3 py-1.5">
                        <input type="checkbox" checked={selected.has(c.hr_code)} onChange={() => toggle(c.hr_code)} />
                      </td>
                      <td className="px-3 py-1.5 font-medium">{c.hr_code}</td>
                      <td className="px-3 py-1.5">{c.name}</td>
                      <td className="px-3 py-1.5 text-slate-500">{c.role}</td>
                      <td className="px-3 py-1.5 text-slate-500">{c.from || "-"}</td>
                      <td className={`px-3 py-1.5 font-medium ${preview.squadsWithoutTL.includes(c.to) ? "text-amber-600" : "text-emerald-600"}`}>
                        {c.to}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {preview.notFound.length > 0 && (
            <details className="text-xs text-slate-500">
              <summary className="cursor-pointer">Codes not in Users ({preview.notFound.length})</summary>
              <p className="mt-1 font-mono break-words">{preview.notFound.join(", ")}</p>
            </details>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={apply}
              disabled={busy || selected.size === 0}
              className="rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2 text-sm font-medium disabled:opacity-50"
            >
              {busy ? "Saving…" : `Update ${selected.size} squad(s)`}
            </button>
            <button
              type="button"
              onClick={() => { setPreview(null); setOpen(false); }}
              disabled={busy}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {msg && <p className={`text-sm ${msg.type === "ok" ? "text-emerald-600" : "text-red-600"}`}>{msg.text}</p>}
    </div>
  );
}
