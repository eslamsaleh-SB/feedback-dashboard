import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { getEffective } from "@/lib/effective";
import { sendEmail } from "@/lib/email";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST { id } -> resend a failed email exactly as it was (same To, CC, subject, body).
export async function POST(req: NextRequest) {
  const supabase = createClient();
  const eff = await getEffective(supabase);
  if (!eff?.profile || eff.profile.role !== "Admin") {
    return NextResponse.json({ error: "Admins only" }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  const id = Number(body?.id);
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const { data: row, error } = await admin
    .from("email_log")
    .select("id, to_email, cc, subject, status, html, text, resent_at")
    .eq("id", id)
    .single();
  if (error || !row) return NextResponse.json({ error: error?.message ?? "Not found" }, { status: 404 });
  if (row.status !== "failed") return NextResponse.json({ error: "Only failed emails can be resent" }, { status: 400 });
  if (row.resent_at) return NextResponse.json({ error: "Already resent" }, { status: 400 });
  if (!row.to_email || !row.html) {
    return NextResponse.json({ error: "The email body wasn't saved (sent before Resend existed)" }, { status: 400 });
  }

  const ok = await sendEmail({
    to: row.to_email,
    subject: row.subject ?? "",
    html: row.html,
    text: row.text ?? undefined,
    cc: row.cc ? row.cc.split(",").map((s: string) => s.trim()).filter(Boolean) : [],
    autoCcTeamLeader: false, // same CC as the original
  });
  if (!ok) return NextResponse.json({ error: "Gmail rejected it again - try later" }, { status: 502 });

  const resent_at = new Date().toISOString();
  await admin.from("email_log").update({ resent_at }).eq("id", id);
  return NextResponse.json({ ok: true, resent_at });
}
