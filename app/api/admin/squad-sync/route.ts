import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { getEffective, isViewingAs } from "@/lib/effective";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type InRow = { hr_code: string; squad: string };
type UserLite = { id: string; hr_code: string; first_name: string | null; last_name: string | null; role: string; squad: string | null };

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

// POST { rows: [{hr_code, squad}], apply?: string[] (hr_codes to apply) }
//  - without `apply`: returns the preview (what would change)
//  - with `apply`:    updates only those hr_codes, returns how many changed
export async function POST(req: NextRequest) {
  if (isViewingAs()) {
    return NextResponse.json({ error: "Read-only: exit the 'View as' preview first." }, { status: 403 });
  }
  const supabase = createClient();
  const eff = await getEffective(supabase);
  if (!eff?.profile || eff.profile.role !== "Admin") {
    return NextResponse.json({ error: "Admins only" }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  const input: InRow[] = Array.isArray(body?.rows) ? body.rows : [];
  if (input.length === 0) return NextResponse.json({ error: "No rows" }, { status: 400 });

  const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });

  // All users (paged - PostgREST returns max 1000 rows per request).
  const users: UserLite[] = [];
  for (let start = 0; start < 100000; start += 1000) {
    const { data, error } = await admin
      .from("users")
      .select("id, hr_code, first_name, last_name, role, squad")
      .not("hr_code", "is", null)
      .range(start, start + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    users.push(...((data ?? []) as UserLite[]));
    if (!data || data.length < 1000) break;
  }
  const byCode = new Map(users.map((u) => [clean(u.hr_code).toUpperCase(), u]));

  // Last row wins if a code is repeated in the sheet.
  const wanted = new Map<string, string>();
  for (const r of input) {
    const code = clean(r.hr_code).toUpperCase();
    const squad = clean(r.squad);
    if (code && squad) wanted.set(code, squad);
  }

  const changes: {
    hr_code: string; name: string; role: string; from: string | null; to: string; id: string;
  }[] = [];
  const notFound: string[] = [];
  let unchanged = 0;
  for (const [code, squad] of Array.from(wanted.entries())) {
    const u = byCode.get(code);
    if (!u) { notFound.push(code); continue; }
    if (clean(u.squad) === squad) { unchanged++; continue; }
    changes.push({
      id: u.id,
      hr_code: u.hr_code,
      name: [u.first_name, u.last_name].filter(Boolean).join(" ").trim(),
      role: u.role,
      from: u.squad,
      to: squad,
    });
  }

  if (Array.isArray(body?.apply)) {
    const allow = new Set((body.apply as string[]).map((c) => clean(c).toUpperCase()));
    const todo = changes.filter((c) => allow.has(clean(c.hr_code).toUpperCase()));
    // One update per target squad.
    const bySquad = new Map<string, string[]>();
    for (const c of todo) bySquad.set(c.to, [...(bySquad.get(c.to) ?? []), c.id]);
    let updated = 0;
    for (const [squad, ids] of Array.from(bySquad.entries())) {
      for (let k = 0; k < ids.length; k += 200) {
        const { error, count } = await admin
          .from("users")
          .update({ squad }, { count: "exact" })
          .in("id", ids.slice(k, k + 200));
        if (error) {
          return NextResponse.json({ error: `${error.message} (updated ${updated} before the error)` }, { status: 500 });
        }
        updated += count ?? 0;
      }
    }
    return NextResponse.json({ ok: true, updated });
  }

  // Squads that will have no TeamLeader after the change -> their emails get no CC.
  const finalSquad = new Map(users.map((u) => [u.id, clean(u.squad)]));
  for (const c of changes) finalSquad.set(c.id, c.to);
  const withTL = new Set(
    users.filter((u) => u.role === "TeamLeader").map((u) => finalSquad.get(u.id)).filter(Boolean) as string[]
  );
  const targetSquads = Array.from(new Set(Array.from(wanted.values())));
  const squadsWithoutTL = targetSquads.filter((s) => !withTL.has(s)).sort();

  return NextResponse.json({
    changes: changes.map(({ id, ...rest }) => rest).sort((a, b) => a.to.localeCompare(b.to) || a.hr_code.localeCompare(b.hr_code)),
    notFound: notFound.sort(),
    unchanged,
    squadsWithoutTL,
  });
}
