"use client";

import { useEffect, useState } from "react";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const nextMonth = (ym: string) => {
  let [y, m] = ym.split("-").map(Number);
  m++;
  if (m > 12) { m = 1; y++; }
  return `${y}-${String(m).padStart(2, "0")}`;
};
const weekEnd = (d: string) => {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + 6);
  return t.toISOString().slice(5, 10);
};

// "Already uploaded" box for the Quality Score (monthly) and Weekly upload pages.
// Pass a new `refreshKey` after an upload to reload it.
export default function UploadCoverage({ kind, refreshKey = 0 }: { kind: "monthly" | "weekly"; refreshKey?: number }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/admin/upload-coverage?kind=${kind}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => alive && (j.error ? setError(j.error) : setData(j)))
      .catch(() => alive && setError("Could not load"));
    return () => { alive = false; };
  }, [kind, refreshKey]);

  const box = "bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5";

  return (
    <div className={box}>
      <h2 className="font-semibold">Already uploaded</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-3">
        {kind === "monthly"
          ? "Months already in the database and how many rows each has. Re-uploading a month replaces it (no duplicates)."
          : "Weeks already in the database. Re-uploading a week replaces it (no duplicates)."}
      </p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {!data && !error && <p className="text-xs text-slate-400">Loading…</p>}

      {data && kind === "monthly" && (
        <div className="space-y-4">
          {data.tables.map((t: any) => {
            const last = t.months.filter((m: any) => m.rows > 0).slice(-1)[0]?.month as string | undefined;
            return (
              <div key={t.key}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium">{t.label}</p>
                  <p className="text-xs">
                    {last ? (
                      <>Last: <b>{monthLabel(last)}</b> · Next: <span className="text-emerald-600 font-medium">{monthLabel(nextMonth(last))}</span></>
                    ) : (
                      <span className="text-slate-400">nothing uploaded yet</span>
                    )}
                  </p>
                </div>
                {t.months.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {t.months.map((m: any) => (
                      <span key={m.month}
                        title={m.rows ? `${m.rows} rows` : "Missing - nothing uploaded for this month"}
                        className={`rounded-full px-2 py-0.5 text-xs ${
                          m.rows
                            ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300"
                            : "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300"
                        }`}>
                        {monthLabel(m.month)} · {m.rows ? m.rows.toLocaleString() : "missing"}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {data && kind === "weekly" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-xs text-slate-500">Collector Module Score</p>
              {data.lastModule ? (
                <p className="mt-1">Last week: <b>{data.lastModule}</b> · Next: <span className="text-emerald-600 font-medium">{data.nextModule}</span></p>
              ) : <p className="mt-1 text-slate-400">nothing uploaded yet</p>}
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-xs text-slate-500">Freeze Frame Score</p>
              {data.lastFF ? (
                <p className="mt-1">Last week: <b>{data.lastFF}</b> · Next: <span className="text-emerald-600 font-medium">{data.nextFF}</span></p>
              ) : <p className="mt-1 text-slate-400">nothing uploaded yet</p>}
            </div>
          </div>
          {data.recent.length > 0 && (
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-1.5 pr-3 font-medium">Week (Sun - Sat)</th>
                  <th className="py-1.5 pr-3 font-medium text-right">Module rows</th>
                  <th className="py-1.5 font-medium text-right">Freeze Frame rows</th>
                </tr>
              </thead>
              <tbody>
                {data.recent.map((w: any) => (
                  <tr key={w.week} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1.5 pr-3 tabular-nums">{w.week} → {weekEnd(w.week)}</td>
                    <td className={`py-1.5 pr-3 tabular-nums text-right ${w.module ? "" : "text-red-600"}`}>{w.module ? w.module.toLocaleString() : "missing"}</td>
                    <td className={`py-1.5 tabular-nums text-right ${w.ff ? "" : "text-red-600"}`}>{w.ff ? w.ff.toLocaleString() : "missing"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {data.first && <p className="text-xs text-slate-400">First week in the database: {data.first}</p>}
        </div>
      )}
    </div>
  );
}
