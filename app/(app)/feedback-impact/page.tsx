import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getEffective } from "@/lib/effective";
import FeedbackImpactView from "@/components/FeedbackImpactView";

export const dynamic = "force-dynamic";

// Before vs after each attended feedback session: weekly score + mistakes.
export default async function FeedbackImpactPage() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const eff = await getEffective(supabase);
  const profile = eff?.profile ?? null;
  if (!profile || !["Admin", "Reviewer", "Supervisor"].includes(profile.role)) redirect("/dashboard");

  const users: any[] = [];
  for (let start = 0; start < 100000; start += 1000) {
    const { data } = await supabase
      .from("users")
      .select("hr_code, first_name, last_name, squad")
      .not("hr_code", "is", null)
      .range(start, start + 999);
    users.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const directory = users.map((u) => ({
    hr_code: String(u.hr_code).trim().toUpperCase(),
    name: [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || null,
    team: (u.squad ?? null) as string | null,
  }));

  return <FeedbackImpactView directory={directory} />;
}
