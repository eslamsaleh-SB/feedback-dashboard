import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { getEffective } from "@/lib/effective";
import { sendEmail, renderEmail } from "@/lib/email";

const DASHBOARD_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://feedback-dashboard-7i8h.vercel.app";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Old failed booking emails have no saved body: rebuild it from the session.
async function rebuildBooking(admin: any, toEmail: string, subject: string) {
  const m = subject.match(/^Feedback session scheduled - (\d{4}-\d{2}-\d{2})$/);
  if (!m) return null;
  const date = m[1];
  const { data: u } = await admin.from("users").select("hr_code").ilike("email", toEmail.trim()).limit(1);
  const code = u?.[0]?.hr_code as string | undefined;
  if (!code) return null;
  const { data: att } = await admin
    .from("feedback_attendees")
    .select("hr_code, feedback_reservations!inner(session_date, session_time, shift, mode, location, meet_link, topic, comment)")
    .eq("hr_code", code)
    .eq("feedback_reservations.session_date", date)
    .limit(1);
  const r = (att?.[0] as any)?.feedback_reservations;
  if (!r) return null;
  const timeStr = r.session_time ? ` at ${r.session_time}` : "";
  const shiftStr = r.shift ? ` (${r.shift} shift)` : "";
  const bodyHtml = `
      <ul style="margin:0 0 12px 18px;padding:0;color:#374151;">
        <li><strong>Date:</strong> ${esc(r.session_date)}${timeStr}${shiftStr}</li>
        <li><strong>Mode:</strong> ${esc(r.mode)}</li>
        ${r.mode === "Offline" && r.location ? `<li><strong>Location:</strong> ${esc(r.location)}</li>` : ""}
        ${r.topic ? `<li><strong>Topic:</strong> ${esc(r.topic)}</li>` : ""}
        ${r.comment ? `<li><strong>Comment:</strong> ${esc(r.comment)}</li>` : ""}
      </ul>`;
  const bodyText =
    `Date: ${r.session_date}${timeStr}${shiftStr}\nMode: ${r.mode}` +
    (r.mode === "Offline" && r.location ? `\nLocation: ${r.location}` : "") +
    (r.topic ? `\nTopic: ${r.topic}` : "") +
    (r.comment ? `\nComment: ${r.comment}` : "");
  const cta =
    r.mode === "Online" && r.meet_link
      ? { label: "Join the meeting", url: r.meet_link }
      : { label: "Open My Sessions", url: `${DASHBOARD_URL}/my-sessions` };
  return renderEmail({
    heading: "Feedback session scheduled",
    intro: "A feedback session has been scheduled for you.",
    bodyHtml,
    bodyText,
    cta,
    closing: "Please log in to the dashboard for full details.",
  });
}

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
  if (!row.to_email) return NextResponse.json({ error: "No recipient" }, { status: 400 });
  let html: string | null = row.html;
  let text: string | null = row.text;
  if (!html) {
    const rebuilt = await rebuildBooking(admin, row.to_email, row.subject ?? "");
    if (!rebuilt) {
      return NextResponse.json(
        { error: "The email body wasn't saved and the session couldn't be found to rebuild it" },
        { status: 400 }
      );
    }
    html = rebuilt.html;
    text = rebuilt.text;
  }

  const ok = await sendEmail({
    to: row.to_email,
    subject: row.subject ?? "",
    html,
    text: text ?? undefined,
    cc: row.cc ? row.cc.split(",").map((s: string) => s.trim()).filter(Boolean) : [],
    autoCcTeamLeader: false, // same CC as the original
  });
  if (!ok) return NextResponse.json({ error: "Gmail rejected it again - try later" }, { status: 502 });

  const resent_at = new Date().toISOString();
  await admin.from("email_log").update({ resent_at }).eq("id", id);
  return NextResponse.json({ ok: true, resent_at });
}
