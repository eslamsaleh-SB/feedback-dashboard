import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getEffective } from "@/lib/effective";
import FeedbackReservationForm from "@/components/FeedbackReservationForm";

export const dynamic = "force-dynamic";

export default async function FeedbackReservationPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const eff = await getEffective(supabase);
  const profile = eff?.profile ?? null;
  const role = (profile?.role ?? "Viewer") as "Admin" | "Reviewer" | "Viewer";
  if (role === "Viewer") redirect("/analytics");

  // Paged: PostgREST returns at most 1000 rows per request.
  const usersDirRaw: any[] = [];
  for (let start = 0; start < 100000; start += 1000) {
    const { data } = await supabase
      .from("users")
      .select("hr_code, first_name, last_name, squad")
      .not("hr_code", "is", null)
      .order("hr_code")
      .range(start, start + 999);
    usersDirRaw.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const opts = (usersDirRaw ?? []).map((u: any) => ({
    hr_code: u.hr_code as string,
    name: ([u.first_name, u.last_name].filter(Boolean).join(" ").trim() || null) as string | null,
    team: (u.squad ?? null) as string | null,
  }));

  return <FeedbackReservationForm collectors={opts} />;
}
