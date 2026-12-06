import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getEffective } from "@/lib/effective";

export const dynamic = "force-dynamic";

const ym = (d: string) => d.slice(0, 7);
function monthsBetween(a: string, b: string): string[] {
  const out: string[] = [];
  let [y, m] = a.split("-").map(Number);
  const [y2, m2] = b.split("-").map(Number);
  while (y < y2 || (y === y2 && m <= m2)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) { m = 1; y++; }
    if (out.length > 60) break;
  }
  return out;
}
const addDays = (d: string, n: number) => {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

// GET ?kind=monthly|weekly -> which months / weeks are already uploaded.
export async function GET(req: NextRequest) {
  const supabase = createClient();
  const eff = await getEffective(supabase);
  if (!eff?.profile || !["Admin", "QualityLeader"].includes(eff.profile.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const kind = req.nextUrl.searchParams.get("kind");

  if (kind === "monthly") {
    const tables = [
      { key: "module", label: "Collector Module Score", table: "quality_scores" },
      { key: "freeze_frame", label: "Freeze Frame Score", table: "freeze_frame_scores" },
    ];
    const result = await Promise.all(
      tables.map(async (t) => {
        const [{ data: f }, { data: l }] = await Promise.all([
          supabase.from(t.table).select("upload_month").order("upload_month", { ascending: true }).limit(1),
          supabase.from(t.table).select("upload_month").order("upload_month", { ascending: false }).limit(1),
        ]);
        const first = f?.[0]?.upload_month as string | undefined;
        const last = l?.[0]?.upload_month as string | undefined;
        if (!first || !last) return { ...t, months: [] as { month: string; rows: number }[] };
        const months = await Promise.all(
          monthsBetween(ym(first), ym(last)).map(async (mo) => {
            const { count } = await supabase
              .from(t.table)
              .select("hr_code", { count: "exact", head: true })
              .eq("upload_month", `${mo}-01`);
            return { month: mo, rows: count ?? 0 };
          })
        );
        return { key: t.key, label: t.label, table: t.table, months };
      })
    );
    return NextResponse.json({ kind, tables: result });
  }

  if (kind === "weekly") {
    const T = "weekly_quality_scores";
    const lastWith = async (col: string | null) => {
      let q = supabase.from(T).select("week_start_date").order("week_start_date", { ascending: false }).limit(1);
      if (col) q = q.not(col, "is", null);
      const { data } = await q;
      return (data?.[0]?.week_start_date as string | undefined) ?? null;
    };
    const { data: f } = await supabase.from(T).select("week_start_date").order("week_start_date", { ascending: true }).limit(1);
    const first = (f?.[0]?.week_start_date as string | undefined) ?? null;
    const [last, lastModule, lastFF] = await Promise.all([lastWith(null), lastWith("players"), lastWith("freeze_frame_score")]);
    // Row counts for the latest 8 weeks.
    const recent: { week: string; module: number; ff: number }[] = [];
    if (last) {
      const weeks = Array.from({ length: 8 }, (_, i) => addDays(last, -7 * i)).filter((w) => !first || w >= first);
      const counts = await Promise.all(
        weeks.map(async (w) => {
          const [{ count: m }, { count: ff }] = await Promise.all([
            supabase.from(T).select("hr_code", { count: "exact", head: true }).eq("week_start_date", w).not("players", "is", null),
            supabase.from(T).select("hr_code", { count: "exact", head: true }).eq("week_start_date", w).not("freeze_frame_score", "is", null),
          ]);
          return { week: w, module: m ?? 0, ff: ff ?? 0 };
        })
      );
      recent.push(...counts);
    }
    return NextResponse.json({
      kind,
      first,
      last,
      lastModule,
      lastFF,
      nextModule: lastModule ? addDays(lastModule, 7) : null,
      nextFF: lastFF ? addDays(lastFF, 7) : null,
      recent,
    });
  }

  return NextResponse.json({ error: "kind must be monthly or weekly" }, { status: 400 });
}
