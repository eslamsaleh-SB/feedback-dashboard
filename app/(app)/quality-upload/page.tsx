"use client";

import { useMemo, useState } from "react";
import UploadDeleteWidget from "@/components/UploadDeleteWidget";
import UploadCoverage from "@/components/UploadCoverage";

type FileType = "module" | "freeze_frame";

function pad(n: number) {
  return String(n).padStart(2, "0");
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export default function QualityUploadPage() {
  const now = new Date();
  const [type, setType] = useState<FileType>("module");
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1); // 1-12
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [coverageKey, setCoverageKey] = useState(0);
  const [result, setResult] = useState<{
    ok?: boolean;
    upserted?: number;
    months?: string[];
    warningCount?: number;
    warnings?: string[];
    error?: string;
  } | null>(null);

  // Year list: this year + 4 previous, plus next year so admins can prep.
  const years = useMemo(() => {
    const y = now.getFullYear();
    const list: number[] = [];
    for (let i = y + 1; i >= y - 4; i--) list.push(i);
    return list;
  }, []);

  const monthValue = `${year}-${pad(month)}`;
  const monthLabel = `${MONTH_NAMES[month - 1]} ${year}`;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setResult(null);

    const fd = new FormData();
    fd.append("type", type);
    fd.append("month", monthValue);
    fd.append("file", file);

    const res = await fetch("/api/quality-upload", { method: "POST", body: fd });
    const data = await res.json();
    setResult(data);
    if (data.ok) setCoverageKey((k) => k + 1);
    setUploading(false);
    if (data.ok) setFile(null);
  }

  const inputCls =
    "w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 bg-white dark:bg-slate-900";

  return (
    <div className="space-y-6 max-w-xl">
      <div>
        <h1 className="text-2xl font-bold">Quality Score Upload</h1>
        <p className="text-slate-500 dark:text-slate-400 mt-1">
          Upload monthly quality score files (Module Score or Freeze Frame Score).
          Re-uploading the same month overwrites previous data.
          A Module or Freeze Frame file with a <b>Month</b> column can hold
          many months at once: each row goes to its own month in the selected Year.
        </p>
      </div>

      <UploadCoverage kind="monthly" refreshKey={coverageKey} />

      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-5"
      >
        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
            File type
          </label>
          <select
            value={type}
            onChange={(e) => setType(e.target.value as FileType)}
            className={inputCls}
          >
            <option value="module">Collector Module Score</option>
            <option value="freeze_frame">Freeze Frame Score</option>
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              Year
            </label>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className={inputCls}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              Month
            </label>
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className={inputCls}
            >
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">CSV file</label>
          <input
            type="file"
            accept=".csv,.tsv,.txt"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-900 file:text-white file:px-4 file:py-2 file:text-sm cursor-pointer"
          />
          {file && (
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">{file.name}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={!file || uploading}
          className="w-full rounded-lg bg-slate-900 text-white py-2 font-medium disabled:opacity-50"
        >
          {uploading ? "Uploading..." : `Upload (${year} / ${monthLabel} if no Month column)`}
        </button>

        {result && (
          <div
            className={`rounded-lg p-4 text-sm ${
              result.ok
                ? "bg-emerald-50 text-emerald-700"
                : "bg-red-50 text-red-700"
            }`}
          >
            {result.ok ? (
              <>
                <p className="font-semibold">
                  Uploaded {result.upserted?.toLocaleString()} rows for{" "}
                  {(result.months && result.months.length > 0 ? result.months : [monthValue])
                    .map((m) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`)
                    .join(", ")}
                  .
                </p>
                {!!result.warningCount && (
                  <p className="mt-1 text-xs text-amber-700">
                    {result.warningCount} row(s) skipped{result.warningCount > 10 ? " - first 10 below" : ""}:
                  </p>
                )}
                {result.warnings && result.warnings.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs text-amber-700">
                    {result.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <p>{result.error}</p>
            )}
          </div>
        )}
      </form>

      {/* v59: delete widget — Admin can wipe rows for a specific month.
          Two widgets so the admin can pick the right table. */}
      <UploadDeleteWidget target="quality_scores" title="Quality Score (module)" />
      <UploadDeleteWidget target="freeze_frame_scores" title="Freeze Frame Score" />
    </div>
  );
}
