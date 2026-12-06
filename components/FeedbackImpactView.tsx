"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import MultiSelectCombobox from "@/components/MultiSelectCombobox";
import { MODULES } from "@/lib/modules";

type Dir = { hr_code: string; name: string | null; team: string | null };
type Raw = {
  attendee_id: string; hr_code: string; session_date: string; attendance: string; module: string;
  score_before: number | null; weeks_before: number; score_after: number | null; weeks_after: number;
  mistakes_before: number; matches_before: number; mistakes_after: number; matches_after: number;
};
type Row = {
  key: string; hr_code: string; name: string; team: string | null; session_date: string;
  scoreBefore: number | null; scoreAfter: number | null; weeksBefore: number; weeksAfter: number;
  mistBefore: number; matchBefore: number; mistAfter: number; matchAfter: number;
  scoreDelta: number | null; mpmBefore: number | null; mpmAfter: number | null; mpmDelta: number | null;
  verdict: "Improved" | "Worse" | "Same" | "No data";
};

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const f1 = (n: number | null, suffix = "") => (n == null ? "-" : `${n.toFixed(1)}${suffix}`);
const f2 = (n: number | null) => (n == null ? "-" : n.toFixed(2));

export default function FeedbackImpactView({ directory }: { directory: Dir[] }) {
  const supabase = createClient();
  const now = new Date();
  const [beforeWeeks, setBeforeWeeks] = useState(4);
  const [afterWeeks, setAfterWeeks] = useState(2);
  const [from, setFrom] = useState(`${now.getFullYear()}-01-01`);
  const [to, setTo] = useState(iso(now));
  const [module, setModule] = useState<string>("all");
  const [teams, setTeams] = useState<string[]>([]);
  const [collectors, setCollectors] = useState<string[]>([]);
  const [verdictFilter, setVerdictFilter] = useState<string>("");
  const [raw, setRaw] = useState<Raw[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<string>("session_date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const dir = useMemo(() => new Map(directory.map((d) => [d.hr_code, d])), [directory]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    (async () => {
      const out: Raw[] = [];
      for (let start = 0; start < 200000; start += 1000) {
        const { data, error } = await supabase
          .rpc("feedback_impact", {
            p_before_weeks: beforeWeeks,
            p_after_weeks: afterWeeks,
            p_from: from || null,
            p_to: to || null,
          })
          .range(start, start + 999);
        if (error) {
          if (alive) setError(error.message);
          break;
        }
        out.push(...((data ?? []) as Raw[]));
        if (!data || data.length < 1000) break;
      }
      if (alive) {
        setRaw(out);
        setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beforeWeeks, afterWeeks, from, to]);

  // One row per attended session; combine modules (or pick one).
  const rows: Row[] = useMemo(() => {
    const by = new Map<string, Raw[]>();
    for (const r of raw) {
      if (module !== "all" && r.module !== module) continue;
      by.set(r.attendee_id, [...(by.get(r.attendee_id) ?? []), r]);
    }
    const out: Row[] = [];
    for (const [key, list] of Array.from(by.entries())) {
      const r0 = list[0];
      const code = r0.hr_code.trim().toUpperCase();
      const d = dir.get(code);
      const sb = avg(list.map((x) => x.score_before).filter((x): x is number => x != null).map(Number));
      const sa = avg(list.map((x) => x.score_after).filter((x): x is number => x != null).map(Number));
      const mb = list.reduce((n, x) => n + Number(x.mistakes_before), 0);
      const ma = list.reduce((n, x) => n + Number(x.mistakes_after), 0);
      const xb = Math.max(0, ...list.map((x) => Number(x.matches_before)));
      const xa = Math.max(0, ...list.map((x) => Number(x.matches_after)));
      const mpmB = xb > 0 ? mb / xb : null;
      const mpmA = xa > 0 ? ma / xa : null;
      const sDelta = sb != null && sa != null ? sa - sb : null;
      const mDelta = mpmB != null && mpmA != null ? mpmA - mpmB : null;
      // Verdict: score first (if both sides exist), otherwise mistakes per match.
      let verdict: Row["verdict"] = "No data";
      if (sDelta != null) verdict = sDelta > 0.05 ? "Improved" : sDelta < -0.05 ? "Worse" : "Same";
      else if (mDelta != null) verdict = mDelta < -0.05 ? "Improved" : mDelta > 0.05 ? "Worse" : "Same";
      out.push({
        key, hr_code: r0.hr_code, name: d?.name ?? r0.hr_code, team: d?.team ?? null,
        session_date: r0.session_date,
        scoreBefore: sb, scoreAfter: sa,
        weeksBefore: Math.max(0, ...list.map((x) => x.weeks_before)),
        weeksAfter: Math.max(0, ...list.map((x) => x.weeks_after)),
        mistBefore: mb, matchBefore: xb, mistAfter: ma, matchAfter: xa,
        scoreDelta: sDelta, mpmBefore: mpmB, mpmAfter: mpmA, mpmDelta: mDelta, verdict,
      });
    }
    return out;
  }, [raw, module, dir]);

  const teamOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.team).filter(Boolean) as string[])).sort(),
    [rows]
  );
  const collectorOptions = useMemo(() => {
    const m = new Map<string, Row>();
    for (const r of rows) if (!m.has(r.hr_code)) m.set(r.hr_code, r);
    return Array.from(m.values())
      .filter((r) => teams.length === 0 || (r.team && teams.includes(r.team)))
      .sort((a, b) => a.hr_code.localeCompare(b.hr_code))
      .map((r) => ({ value: r.hr_code, label: `${r.hr_code} - ${r.name}${r.team ? ` - ${r.team}` : ""}` }));
  }, [rows, teams]);

  const visible = useMemo(() => {
    const v = rows.filter(
      (r) =>
        (teams.length === 0 || (r.team && teams.includes(r.team))) &&
        (collectors.length === 0 || collectors.includes(r.hr_code)) &&
        (!verdictFilter || r.verdict === verdictFilter)
    );
    const val = (r: Row): number | string => {
      switch (sortKey) {
        case "hr_code": return r.hr_code;
        case "name": return r.name;
        case "team": return r.team ?? "";
        case "scoreBefore": return r.scoreBefore ?? -1e9;
        case "scoreAfter": return r.scoreAfter ?? -1e9;
        case "scoreDelta": return r.scoreDelta ?? -1e9;
        case "mpmBefore": return r.mpmBefore ?? -1e9;
        case "mpmAfter": return r.mpmAfter ?? -1e9;
        case "mpmDelta": return r.mpmDelta ?? -1e9;
        case "verdict": return r.verdict;
        default: return r.session_date;
      }
    };
    return v.sort((a, b) => {
      const x = val(a), y = val(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return sortDir === "asc" ? c : -c;
    });
  }, [rows, teams, collectors, verdictFilter, sortKey, sortDir]);

  const summary = useMemo(() => {
    const withData = visible.filter((r) => r.verdict !== "No data");
    const improved = withData.filter((r) => r.verdict === "Improved").length;
    const worse = withData.filter((r) => r.verdict === "Worse").length;
    return {
      sessions: visible.length,
      withData: withData.length,
      improved,
      worse,
      improvedPct: withData.length ? Math.round((improved * 100) / withData.length) : 0,
      avgScoreDelta: avg(visible.map((r) => r.scoreDelta).filter((x): x is number => x != null)),
      avgMpmDelta: avg(visible.map((r) => r.mpmDelta).filter((x): x is number => x != null)),
    };
  }, [visible]);

  function toggleSort(k: string) {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir("desc"); }
  }
  const icon = (k: string) => (sortKey === k ? (sortDir === "asc" ? " ▲" : " ▼") : "");

  function exportCsv() {
    const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Session date", "HR Code", "Name", "Team", "Module",
      `Score before (${beforeWeeks}w)`, "Weeks with score before", `Score after (${afterWeeks}w)`, "Weeks with score after", "Score change",
      "Mistakes before", "Matches before", "Mistakes/match before",
      "Mistakes after", "Matches after", "Mistakes/match after", "Mistakes/match change", "Result"];
    const lines = [head.map(q).join(",")];
    for (const r of visible) {
      lines.push([r.session_date, r.hr_code, r.name, r.team, module === "all" ? "All modules" : module,
        f2(r.scoreBefore), r.weeksBefore, f2(r.scoreAfter), r.weeksAfter, f2(r.scoreDelta),
        r.mistBefore, r.matchBefore, f2(r.mpmBefore), r.mistAfter, r.matchAfter, f2(r.mpmAfter), f2(r.mpmDelta),
        r.verdict].map(q).join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `feedback-impact_${from}_to_${to}_${beforeWeeks}w-before_${afterWeeks}w-after.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const inputCls = "rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 bg-white dark:bg-slate-900 text-sm";
  const th = "cursor-pointer select-none font-medium text-slate-500 dark:text-slate-400 px-3 py-2.5 whitespace-nowrap";
  const deltaCls = (d: number | null, higherIsBetter: boolean) =>
    d == null || Math.abs(d) < 0.05 ? "text-slate-400" : (d > 0) === higherIsBetter ? "text-emerald-600" : "text-red-600";
  const verdictCls: Record<string, string> = {
    Improved: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
    Worse: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
    Same: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
    "No data": "bg-slate-50 text-slate-400 dark:bg-slate-800/50 dark:text-slate-500",
  };
  const sign = (n: number | null, fmt: (n: number | null) => string) => (n != null && n > 0 ? "+" : "") + fmt(n);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Feedback Impact</h1>
        <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
          For every attended feedback session: the collector&apos;s weekly quality score and mistakes per match in the
          weeks <b>before</b> the session vs the weeks <b>after</b> it. Score comes from Weekly Quality Score, mistakes
          from Module Data (Collectors Performance). The session&apos;s own week isn&apos;t counted for the score.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3 items-end">
        <div className="w-28">
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Weeks before</label>
          <input type="number" min={1} max={26} value={beforeWeeks}
            onChange={(e) => setBeforeWeeks(Math.min(26, Math.max(1, Number(e.target.value) || 1)))} className={`${inputCls} w-full`} />
        </div>
        <div className="w-28">
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Weeks after</label>
          <input type="number" min={1} max={26} value={afterWeeks}
            onChange={(e) => setAfterWeeks(Math.min(26, Math.max(1, Number(e.target.value) || 1)))} className={`${inputCls} w-full`} />
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Sessions from</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">to</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} />
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Module</label>
          <select value={module} onChange={(e) => setModule(e.target.value)} className={inputCls}>
            <option value="all">All modules (average)</option>
            {MODULES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
        <div className="w-44">
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Teams</label>
          <MultiSelectCombobox options={teamOptions.map((t) => ({ value: t, label: t }))} values={teams} onApply={setTeams} placeholder="All teams" />
        </div>
        <div className="w-64">
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Collectors</label>
          <MultiSelectCombobox options={collectorOptions} values={collectors} onApply={setCollectors} placeholder="All collectors" />
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Result</label>
          <select value={verdictFilter} onChange={(e) => setVerdictFilter(e.target.value)} className={inputCls}>
            <option value="">All</option>
            <option value="Improved">Improved</option>
            <option value="Worse">Worse</option>
            <option value="Same">Same</option>
            <option value="No data">No data</option>
          </select>
        </div>
        <button type="button" onClick={exportCsv} disabled={visible.length === 0}
          className="rounded-lg bg-emerald-600 text-white px-3 py-2 text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
          Export CSV
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: "Attended sessions", value: summary.sessions.toLocaleString(), cls: "" },
          { label: "With before & after data", value: summary.withData.toLocaleString(), cls: "" },
          { label: "Improved", value: `${summary.improved} (${summary.improvedPct}%)`, cls: "text-emerald-600" },
          { label: "Got worse", value: String(summary.worse), cls: summary.worse ? "text-red-600" : "" },
          { label: "Avg score change", value: sign(summary.avgScoreDelta, (n) => f2(n)), cls: deltaCls(summary.avgScoreDelta, true) },
          { label: "Avg mistakes/match change", value: sign(summary.avgMpmDelta, (n) => f2(n)), cls: deltaCls(summary.avgMpmDelta, false) },
        ].map((c) => (
          <div key={c.label} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3">
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{c.label}</p>
            <p className={`text-2xl font-bold mt-1 ${c.cls || "text-slate-800 dark:text-slate-100"}`}>{c.value}</p>
          </div>
        ))}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error.includes("feedback_impact") || error.includes("function")
            ? "The report function is missing - run sql/24_feedback_impact.sql in Supabase."
            : error}
        </p>
      )}
      {loading && <p className="text-sm text-slate-500">Calculating…</p>}

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className={`${th} text-left`} onClick={() => toggleSort("session_date")}>Session{icon("session_date")}</th>
              <th className={`${th} text-left`} onClick={() => toggleSort("hr_code")}>HR Code{icon("hr_code")}</th>
              <th className={`${th} text-left`} onClick={() => toggleSort("name")}>Name{icon("name")}</th>
              <th className={`${th} text-left`} onClick={() => toggleSort("team")}>Team{icon("team")}</th>
              <th className={`${th} text-right`} onClick={() => toggleSort("scoreBefore")}>Score before{icon("scoreBefore")}</th>
              <th className={`${th} text-right`} onClick={() => toggleSort("scoreAfter")}>Score after{icon("scoreAfter")}</th>
              <th className={`${th} text-right`} onClick={() => toggleSort("scoreDelta")}>Change{icon("scoreDelta")}</th>
              <th className={`${th} text-right`} onClick={() => toggleSort("mpmBefore")}>Mistakes/match before{icon("mpmBefore")}</th>
              <th className={`${th} text-right`} onClick={() => toggleSort("mpmAfter")}>Mistakes/match after{icon("mpmAfter")}</th>
              <th className={`${th} text-right`} onClick={() => toggleSort("mpmDelta")}>Change{icon("mpmDelta")}</th>
              <th className={`${th} text-left`} onClick={() => toggleSort("verdict")}>Result{icon("verdict")}</th>
            </tr>
          </thead>
          <tbody>
            {!loading && visible.length === 0 ? (
              <tr><td colSpan={11} className="px-4 py-6 text-center text-slate-400">No attended sessions in this range.</td></tr>
            ) : (
              visible.map((r) => (
                <tr key={r.key} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{r.session_date}</td>
                  <td className="px-3 py-2 font-medium whitespace-nowrap">{r.hr_code}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.name}</td>
                  <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.team ?? "-"}</td>
                  <td className="px-3 py-2 text-right tabular-nums" title={`${r.weeksBefore} week(s) with a score`}>
                    {f1(r.scoreBefore, "%")}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums" title={`${r.weeksAfter} week(s) with a score`}>
                    {f1(r.scoreAfter, "%")}
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums font-semibold ${deltaCls(r.scoreDelta, true)}`}>
                    {sign(r.scoreDelta, (n) => f1(n))}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums" title={`${r.mistBefore} mistakes in ${r.matchBefore} match(es)`}>
                    {f2(r.mpmBefore)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums" title={`${r.mistAfter} mistakes in ${r.matchAfter} match(es)`}>
                    {f2(r.mpmAfter)}
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums font-semibold ${deltaCls(r.mpmDelta, false)}`}>
                    {sign(r.mpmDelta, f2)}
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${verdictCls[r.verdict]}`}>{r.verdict}</span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-400">
        Hover a number to see how many weeks / matches it&apos;s based on. Result uses the score change when both sides have a
        score, otherwise the mistakes-per-match change.
      </p>
    </div>
  );
}
