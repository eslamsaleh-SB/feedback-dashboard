import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getEffective } from "@/lib/effective";
import ModuleUploadForm from "@/components/ModuleUploadForm";
import UploadDeleteWidget from "@/components/UploadDeleteWidget";
import { MODULES } from "@/lib/modules";

export const dynamic = "force-dynamic";

export default async function ModuleUploadPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const eff = await getEffective(supabase);
  const profile = eff?.profile ?? null;

  // v59: Module upload is Admin-only.
  if (!profile || profile.role !== "Admin") {
    redirect("/analytics");
  }

  // v59: `collectors` is stale/orphaned since v56. ModuleUploadForm only
  // uses hr_code + display name, so shape the users result to match.
  const { data: usersDirRaw } = await supabase
    .from("users")
    .select("hr_code, first_name, last_name")
    .not("hr_code", "is", null)
    .order("hr_code");
  const collectors = (usersDirRaw ?? []).map((u: any) => ({
    id: u.hr_code as string,
    name: [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || (u.hr_code as string),
  }));

  // Latest / earliest review date already uploaded per module (so you know
  // where the next upload should start). Two tiny ordered queries per module.
  const coverage = await Promise.all(
    MODULES.map(async (m) => {
      const [{ data: last }, { data: first }, { count }, { count: noDate }] = await Promise.all([
        supabase.from("module_totals").select("review_date").eq("module", m.value)
          .not("review_date", "is", null).order("review_date", { ascending: false }).limit(1),
        supabase.from("module_totals").select("review_date").eq("module", m.value)
          .not("review_date", "is", null).order("review_date", { ascending: true }).limit(1),
        supabase.from("module_totals").select("matchid", { count: "exact", head: true }).eq("module", m.value),
        supabase.from("module_totals").select("matchid", { count: "exact", head: true }).eq("module", m.value)
          .is("review_date", null),
      ]);
      return {
        label: m.label,
        first: (first?.[0]?.review_date as string | undefined) ?? null,
        last: (last?.[0]?.review_date as string | undefined) ?? null,
        parts: count ?? 0,
        noDate: noDate ?? 0,
      };
    })
  );
  const nextDay = (d: string) => {
    const t = new Date(d + "T00:00:00Z");
    t.setUTCDate(t.getUTCDate() + 1);
    return t.toISOString().slice(0, 10);
  };

  return (
    <>
      <div className="max-w-3xl mb-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5">
        <h2 className="font-semibold">Already uploaded</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-3">
          Review-date range in the database for each module. Start your next export from the day after
          &quot;Last date&quot;. Re-uploading dates already here is safe - totals are replaced, not doubled.
        </p>
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 dark:text-slate-400">
              <th className="py-1.5 pr-3 font-medium">Module</th>
              <th className="py-1.5 pr-3 font-medium">First date</th>
              <th className="py-1.5 pr-3 font-medium">Last date</th>
              <th className="py-1.5 pr-3 font-medium">Next upload from</th>
              <th className="py-1.5 font-medium text-right">Match parts</th>
            </tr>
          </thead>
          <tbody>
            {coverage.map((c) => (
              <tr key={c.label} className="border-t border-slate-100 dark:border-slate-800">
                <td className="py-1.5 pr-3 font-medium">{c.label}</td>
                <td className="py-1.5 pr-3 tabular-nums text-slate-500">{c.first ?? "-"}</td>
                <td className="py-1.5 pr-3 tabular-nums">{c.last ?? <span className="text-slate-400">nothing yet</span>}</td>
                <td className="py-1.5 pr-3 tabular-nums text-emerald-600">{c.last ? nextDay(c.last) : "-"}</td>
                <td className="py-1.5 tabular-nums text-right text-slate-500">
                  {c.parts.toLocaleString()}
                  {c.noDate > 0 && (
                    <span className="block text-xs text-amber-600" title="These parts have no review_date, so date filters (Collectors Performance, Feedback Impact) skip them">
                      {c.noDate.toLocaleString()} without a date
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ModuleUploadForm collectors={collectors} />
      <UploadDeleteWidget
        target="module_totals"
        title="Module Data"
        modules={MODULES.map((m) => ({ value: m.value, label: m.label }))}
      />
    </>
  );
}
