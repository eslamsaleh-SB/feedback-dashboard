import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getEffective } from "@/lib/effective";
import UsersManager, { type UserRow } from "@/components/UsersManager";
import SquadSyncImport from "@/components/SquadSyncImport";

export const dynamic = "force-dynamic";

// v57: reads straight from `users` - the single source of truth. No more
// join against `profiles` (renamed away in v56, this page never got updated)
// or `collectors` (being phased out). That stale join is why every column
// on this page rendered blank.

export default async function UsersPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const eff = await getEffective(supabase);
  const profile = eff?.profile ?? null;
  if (profile?.role !== "Admin") redirect("/dashboard");

  // Paged: PostgREST returns at most 1000 rows per request.
  const users: any[] = [];
  for (let start = 0; start < 100000; start += 1000) {
    const { data } = await supabase
      .from("users")
      .select(
        "id, email, role, hr_code, legacy_id, first_name, last_name, mobile_number, squad, job_title, is_active"
      )
      .order("hr_code")
      .range(start, start + 999);
    users.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const teams = Array.from(
    new Set((users ?? []).map((u: any) => u.squad).filter(Boolean) as string[])
  ).sort();

  const rows: UserRow[] = (users ?? []).map((u: any) => ({
    id: u.id,
    email: u.email ?? null,
    role: u.role,
    hr_code: u.hr_code ?? null,
    legacy_id: u.legacy_id ?? null,
    first_name: u.first_name ?? null,
    last_name: u.last_name ?? null,
    mobile_number: u.mobile_number ?? null,
    squad: u.squad ?? null,
    job_title: u.job_title ?? null,
    is_active: !!u.is_active,
  }));

  return (
    <div className="space-y-6">
      <SquadSyncImport />
      <UsersManager rows={rows} teams={teams} currentUserId={user.id} />
    </div>
  );
}
