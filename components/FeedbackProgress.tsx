"use client";
// v60: admin edit/delete feedback reservations
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import MultiSelectCombobox, { type MSOption } from "@/components/MultiSelectCombobox";

type Attendance = "Attended" | "Attended Late" | "Absent" | "Cancelled";
const STATUSES: Attendance[] = ["Attended", "Attended Late", "Absent", "Cancelled"];

export type Attendee = {
  id: string;
  hr_code: string;
  attendance: Attendance | null;
  comment: string | null;
  name: string | null;
  team: string | null;
};
export type Session = {
  id: string;
  session_date: string;
  session_time: string | null;
  shift: string | null;
  mode: "Online" | "Offline";
  is_group: boolean;
  location: string | null;
  meet_link: string | null;
  // v59: duration + free-text topic captured at booking time.
  duration_minutes?: number | null;
  topic?: string | null;
  comment?: string | null;
  attendees: Attendee[];
};

const statusStyle: Record<string, string> = {
  Attended: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  "Attended Late": "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  Absent: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  Cancelled: "bg-slate-200 text-slate-600 dark:text-slate-300",
  "": "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400",
};

// Same options as the booking form (FeedbackReservationForm).
const EDIT_SHIFTS = ["Morning", "Night", "Overnight"];
const EDIT_LOCATIONS = ["Mahmoud El-Badry", "Hassan Ma'moun", "Maadi"];

const first3 = (s: string | null) => (s ? s.trim().split(/\s+/).slice(0, 3).join(" ") : "");

function pad(n: number) { return String(n).padStart(2, "0"); }
function isoDate(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function FeedbackProgress({
  initial,
  isAdmin = false,
  collectors = [],
}: {
  initial: Session[];
  isAdmin?: boolean;
  // Admin: directory used to add collectors to an existing session.
  collectors?: { hr_code: string; name: string | null; team: string | null }[];
}) {
  const supabase = createClient();
  const [sessions, setSessions] = useState<Session[]>(initial);

  // Admin: add collectors to an existing session (+ send them the booking email).
  const [addPick, setAddPick] = useState<string[]>([]);
  // Codes typed by hand (may not exist in Users -> attendance only, no email).
  const [addManual, setAddManual] = useState<string[]>([]);
  const [manualText, setManualText] = useState("");
  const [adding, setAdding] = useState(false);
  const [addMsg, setAddMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const collectorByHr = useMemo(() => new Map(collectors.map((c) => [c.hr_code, c])), [collectors]);

  async function addCollectors(s: Session) {
    const existing = new Set(s.attendees.map((a) => a.hr_code.toUpperCase()));
    const codes = Array.from(new Set([...addPick, ...addManual])).filter((c) => !existing.has(c.toUpperCase()));
    if (codes.length === 0) return;
    setAdding(true);
    setAddMsg(null);
    const { data, error } = await supabase
      .from("feedback_attendees")
      .insert(codes.map((hr) => ({ reservation_id: s.id, hr_code: hr })))
      .select("id, hr_code, attendance, comment");
    if (error || !data) {
      setAdding(false);
      setAddMsg({ type: "err", text: error?.message ?? "Could not add" });
      return;
    }
    const newCount = s.attendees.length + data.length;
    if (newCount > 1 && !s.is_group) {
      await supabase.from("feedback_reservations").update({ is_group: true }).eq("id", s.id);
    }
    // Same booking email (+ TeamLeader CC) the new collectors would have got.
    fetch("/api/feedback-notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hr_codes: codes,
        session_date: s.session_date,
        session_time: s.session_time,
        mode: s.mode,
        meet_link: s.meet_link,
        location: s.location,
        shift: s.shift,
        topic: s.topic ?? null,
        comment: s.comment ?? null,
      }),
    }).catch(() => {});
    setSessions((prev) =>
      prev.map((x) =>
        x.id !== s.id
          ? x
          : {
              ...x,
              is_group: newCount > 1,
              attendees: [
                ...x.attendees,
                ...(data as any[]).map((a) => ({
                  id: a.id,
                  hr_code: a.hr_code,
                  attendance: a.attendance,
                  comment: a.comment,
                  name: collectorByHr.get(a.hr_code)?.name ?? null,
                  team: collectorByHr.get(a.hr_code)?.team ?? null,
                })),
              ],
            }
      )
    );
    setAddPick([]);
    setAddManual([]);
    setManualText("");
    setAdding(false);
    const noUser = codes.filter((c) => !collectorByHr.has(c)).length;
    setAddMsg({
      type: "ok",
      text:
        `Added ${data.length} collector(s).` +
        (data.length - noUser > 0 ? ` Emailed ${data.length - noUser}.` : "") +
        (noUser > 0 ? ` ${noUser} not in Users - added for attendance only, no email.` : ""),
    });
  }
  // v59: multi-select filters. Empty arrays = "all".
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [teamFilter, setTeamFilter] = useState<string[]>([]);
  const [collectorFilter, setCollectorFilter] = useState<string[]>([]);

  // v59: reviewer's Assigned Collectors toggle.
  const [myAssigned, setMyAssigned] = useState<string[]>([]);
  const [assignmentsLoaded, setAssignmentsLoaded] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
  useEffect(() => {
    fetch("/api/my-assigned", { cache: "no-store" })
      .then((r) => r.json())
      .then(({ hr_codes }: { hr_codes?: string[] }) => {
        if (Array.isArray(hr_codes)) setMyAssigned(hr_codes);
      })
      .catch(() => {})
      .finally(() => setAssignmentsLoaded(true));
  }, []);

  // Default range: Jan 1 of the current year through today.
  const now = new Date();
  const [fromDate, setFromDate] = useState<string>(`${now.getFullYear()}-01-01`);
  const [toDate, setToDate] = useState<string>(isoDate(now));

  // v59: Feedback Analysis links land here with ?from=&to=&status=<csv>.
  // Preload those into state on mount so drill-through filters apply.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    const f = q.get("from");
    const t = q.get("to");
    const s = q.get("status");
    const c = q.get("collector");
    if (f && /^\d{4}-\d{2}-\d{2}$/.test(f)) setFromDate(f);
    if (t && /^\d{4}-\d{2}-\d{2}$/.test(t)) setToDate(t);
    if (s) setStatusFilter(s.split(",").map((v) => v.trim()).filter(Boolean));
    if (c) setCollectorFilter(c.split(",").map((v) => v.trim()).filter(Boolean));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Admin: edit session date/time/topic
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    session_date: string;
    session_time: string;
    topic: string;
    comment: string;
    shift: string;
    mode: "Online" | "Offline";
    location: string;
    meet_link: string;
  }>({
    session_date: "", session_time: "", topic: "", comment: "",
    shift: "", mode: "Online", location: "", meet_link: "",
  });
  const [editSaving, setEditSaving] = useState(false);
  const [editMsg, setEditMsg] = useState<string | null>(null);

  // Admin: delete session
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Admin: per-attendee edit (reschedule / remove)
  const [editAttId, setEditAttId] = useState<string | null>(null);
  const [attDraft, setAttDraft] = useState<{ session_date: string; session_time: string }>({
    session_date: "",
    session_time: "",
  });
  const [attSaving, setAttSaving] = useState(false);
  const [attMsg, setAttMsg] = useState<string | null>(null);
  const [confirmDelAttId, setConfirmDelAttId] = useState<string | null>(null);
  const [attDeleting, setAttDeleting] = useState(false);

  function openEditAttendee(s: Session, aid: string) {
    setEditAttId(aid);
    setAttDraft({
      session_date: s.session_date ?? "",
      session_time: s.session_time ?? "",
    });
    setAttMsg(null);
  }

  async function saveAttendee() {
    if (!editAttId) return;
    setAttSaving(true);
    setAttMsg(null);
    const res = await fetch(`/api/admin/feedback-attendee/${editAttId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_date: attDraft.session_date,
        session_time: attDraft.session_time,
      }),
    });
    const json = await res.json();
    setAttSaving(false);
    if (!res.ok) {
      setAttMsg(json.error ?? "Error saving");
      return;
    }
    // Simplest: reload to reflect the new reservation grouping.
    window.location.reload();
  }

  async function deleteAttendee(aid: string) {
    setAttDeleting(true);
    const res = await fetch(`/api/admin/feedback-attendee/${aid}`, {
      method: "DELETE",
    });
    setAttDeleting(false);
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setAttMsg(json.error ?? "Error deleting");
      return;
    }
    // Remove from local state
    setSessions((prev) =>
      prev
        .map((s) => ({ ...s, attendees: s.attendees.filter((a) => a.id !== aid) }))
        .filter((s) => s.attendees.length > 0)
    );
    setConfirmDelAttId(null);
  }

  function openEdit(s: Session) {
    setEditingId(s.id);
    setAddPick([]);
    setAddManual([]);
    setManualText("");
    setAddMsg(null);
    setEditDraft({
      session_date: s.session_date ?? "",
      session_time: s.session_time ?? "",
      topic: s.topic ?? "",
      comment: s.comment ?? "",
      shift: s.shift ?? "",
      mode: s.mode,
      location: s.location ?? "",
      meet_link: s.meet_link ?? "",
    });
    setEditMsg(null);
  }

  async function saveSession() {
    if (!editingId) return;
    setEditSaving(true);
    setEditMsg(null);
    const res = await fetch(`/api/admin/feedback-reservation/${editingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_date: editDraft.session_date,
        session_time: editDraft.session_time,
        topic: editDraft.topic,
        comment: editDraft.comment,
        shift: editDraft.shift,
        mode: editDraft.mode,
        location: editDraft.mode === "Offline" ? editDraft.location : "",
        meet_link: editDraft.mode === "Online" ? editDraft.meet_link : "",
      }),
    });
    const json = await res.json();
    setEditSaving(false);
    if (!res.ok) {
      setEditMsg(json.error ?? "Error saving");
      return;
    }
    // update local state
    setSessions((prev) =>
      prev.map((s) =>
        s.id !== editingId
          ? s
          : {
              ...s,
              session_date: editDraft.session_date || s.session_date,
              session_time: editDraft.session_time || null,
              topic: editDraft.topic || null,
              comment: editDraft.comment || null,
              shift: editDraft.shift || null,
              mode: editDraft.mode,
              location: editDraft.mode === "Offline" ? editDraft.location || null : null,
              meet_link: editDraft.mode === "Online" ? editDraft.meet_link.trim() || null : null,
            }
      )
    );
    setEditingId(null);
  }

  async function deleteSession(id: string) {
    setDeleting(true);
    const res = await fetch(`/api/admin/feedback-reservation/${id}`, {
      method: "DELETE",
    });
    setDeleting(false);
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setEditMsg(json.error ?? "Error deleting session");
      return;
    }
    setSessions((prev) => prev.filter((s) => s.id !== id));
    setEditingId(null);
    setConfirmDeleteId(null);
  }

  function editAttendee(sid: string, aid: string, patch: Partial<Attendee>) {
    setSessions((p) =>
      p.map((s) =>
        s.id !== sid
          ? s
          : { ...s, attendees: s.attendees.map((a) => (a.id === aid ? { ...a, ...patch } : a)) }
      )
    );
  }

  // Auto-save: attendance saves immediately; comment saves 800ms after the
  // last keystroke (or instantly on blur).
  const commentTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  function scheduleCommentSave(sess: Session, a: Attendee) {
    clearTimeout(commentTimers.current[a.id]);
    commentTimers.current[a.id] = setTimeout(() => save(sess, a), 800);
  }
  function flushCommentSave(sess: Session, a: Attendee) {
    if (commentTimers.current[a.id]) {
      clearTimeout(commentTimers.current[a.id]);
      delete commentTimers.current[a.id];
      save(sess, a);
    }
  }

  async function save(_sess: Session, a: Attendee) {
    setSavingId(a.id);
    setSavedId(null);
    setMsg(null);
    const { data, error } = await supabase
      .from("feedback_attendees")
      .update({ attendance: a.attendance, comment: a.comment })
      .eq("id", a.id)
      .select("id");
    setSavingId(null);
    if (error || !data || data.length === 0) {
      // 0 rows = blocked by RLS (no permission) or row no longer exists.
      const text = error?.message ?? "Not saved - no permission to update this row.";
      setMsg(text);
      showToast(text, false);
      return;
    }
    setSavedId(a.id);
    showToast(`Saved ${a.hr_code}`, true);
    setTimeout(() => setSavedId((s) => (s === a.id ? null : s)), 1500);
  }

  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);
  function showToast(text: string, ok: boolean) {
    setToast({ text, ok });
    setTimeout(() => setToast((t) => (t && t.text === text ? null : t)), ok ? 1500 : 5000);
  }

  const teamOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) for (const a of s.attendees) if (a.team) set.add(a.team);
    return Array.from(set).sort();
  }, [sessions]);

  const teamSet = useMemo(() => new Set(teamFilter), [teamFilter]);
  const collectorSet = useMemo(() => new Set(collectorFilter), [collectorFilter]);
  const statusSet = useMemo(() => new Set(statusFilter), [statusFilter]);

  const collectorOptions = useMemo(() => {
    const map = new Map<string, { hr_code: string; name: string | null; team: string | null }>();
    for (const s of sessions) {
      for (const a of s.attendees) {
        if (!a.hr_code) continue;
        if (!map.has(a.hr_code)) {
          map.set(a.hr_code, { hr_code: a.hr_code, name: a.name, team: a.team });
        }
      }
    }
    return Array.from(map.values())
      .filter((c) => teamSet.size === 0 || (c.team && teamSet.has(c.team)))
      .sort((a, b) => (a.name ?? a.hr_code).localeCompare(b.name ?? b.hr_code));
  }, [sessions, teamSet]);

  const visible = useMemo(() => {
    return sessions
      .map((s) => {
        const attendees = s.attendees.filter((a) => {
          if (statusSet.size > 0) {
            // "__none__" pseudo-value matches un-marked rows.
            const key = a.attendance ?? "__none__";
            if (!statusSet.has(key)) return false;
          }
          if (teamSet.size > 0 && (!a.team || !teamSet.has(a.team))) return false;
          if (collectorSet.size > 0 && !collectorSet.has(a.hr_code)) return false;
          // v59: reviewer's "only mine" gate.
          if (onlyMine && myAssigned.length > 0 && !myAssigned.includes(a.hr_code)) return false;
          return true;
        });
        return { ...s, attendees };
      })
      .filter((s) => {
        if (!s.session_date) return false;
        if (fromDate && s.session_date < fromDate) return false;
        if (toDate && s.session_date > toDate) return false;
        return s.attendees.length > 0;
      });
  }, [sessions, statusSet, teamSet, collectorSet, fromDate, toDate, onlyMine, myAssigned]);

  const stats = useMemo(() => {
    let total = 0, attended = 0, late = 0, absent = 0, cancelled = 0, notMarked = 0;
    for (const s of visible) {
      for (const a of s.attendees) {
        total++;
        switch (a.attendance) {
          case "Attended": attended++; break;
          case "Attended Late": late++; break;
          case "Absent": absent++; break;
          case "Cancelled": cancelled++; break;
          default: notMarked++;
        }
      }
    }
    const completed = attended + late;
    const notCompleted = total - completed;
    return { total, completed, notCompleted, attended, late, absent, cancelled, notMarked };
  }, [visible]);

  // Export the currently filtered sessions (one row per attendee) as CSV.
  function exportCsv() {
    const q = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const header = [
      "Session Date", "Session Time", "Shift", "Mode", "Location", "Meet Link",
      "Group", "Duration (min)", "Topic", "Session Comment",
      "HR Code", "Collector Name", "Team", "Attendance", "Attendee Comment",
    ];
    const lines = [header.map(q).join(",")];
    for (const s of visible) {
      for (const a of s.attendees) {
        lines.push(
          [
            s.session_date, s.session_time, s.shift, s.mode, s.location, s.meet_link,
            s.is_group ? "Yes" : "No", s.duration_minutes, s.topic, s.comment,
            a.hr_code, a.name, a.team, a.attendance ?? "Not marked", a.comment,
          ].map(q).join(",")
        );
      }
    }
    // BOM so Excel opens UTF-8 (Arabic names) correctly.
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `feedback-sessions_${fromDate}_to_${toDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const cards = [
    { label: "Total sessions", value: stats.total, color: "text-slate-800 dark:text-slate-100" },
    { label: "Completed", value: stats.completed, color: "text-emerald-600" },
    { label: "Not completed", value: stats.notCompleted, color: stats.notCompleted ? "text-amber-600" : "text-slate-800 dark:text-slate-100" },
    { label: "Attended", value: stats.attended, color: "text-emerald-600" },
    { label: "Late attendance", value: stats.late, color: stats.late ? "text-amber-600" : "text-slate-800 dark:text-slate-100" },
    { label: "Absent", value: stats.absent, color: stats.absent ? "text-red-600" : "text-slate-800 dark:text-slate-100" },
    { label: "Cancelled", value: stats.cancelled, color: "text-slate-500 dark:text-slate-400" },
    { label: "Not marked", value: stats.notMarked, color: stats.notMarked ? "text-amber-600" : "text-slate-800 dark:text-slate-100" },
  ];

  const inputCls = "rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 bg-white dark:bg-slate-900 text-sm";

  const anyFilter =
    statusFilter.length > 0 ||
    teamFilter.length > 0 ||
    collectorFilter.length > 0 ||
    fromDate !== `${now.getFullYear()}-01-01` ||
    toDate !== isoDate(now);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Feedback Progress</h1>
        <p className="text-slate-500 dark:text-slate-400">Track attendance for every scheduled feedback session.</p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {cards.map((c) => (
          <div key={c.label} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3">
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{c.label}</p>
            <p className={`text-2xl font-bold mt-1 ${c.color}`}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">From</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">To</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className={inputCls}
          />
        </div>

        <div className="w-52">
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Statuses</label>
          <MultiSelectCombobox
            options={[
              { value: "__none__", label: "Not marked" },
              ...STATUSES.map((s) => ({ value: s as string, label: s as string })),
            ]}
            values={statusFilter}
            onApply={setStatusFilter}
            placeholder="All statuses"
            showSearch={false}
          />
        </div>

        <div className="w-52">
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Teams</label>
          <MultiSelectCombobox
            options={teamOptions.map((t) => ({ value: t, label: t }))}
            values={teamFilter}
            onApply={(next) => {
              setTeamFilter(next);
              // Drop collector picks no longer on any applied team.
              if (next.length > 0 && collectorFilter.length > 0) {
                const allowed = new Set(
                  collectorOptions.filter((c) => c.team && next.includes(c.team)).map((c) => c.hr_code)
                );
                setCollectorFilter((prev) => prev.filter((v) => allowed.has(v)));
              }
            }}
            placeholder="All teams"
          />
        </div>

        <div className="w-72">
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Collectors</label>
          <MultiSelectCombobox
            options={collectorOptions.map((c) => ({
              value: c.hr_code,
              label: `${c.hr_code}${c.name && c.name !== c.hr_code ? ` - ${first3(c.name)}` : ""}${c.team ? ` - ${c.team}` : ""}`,
            }))}
            values={collectorFilter}
            onApply={setCollectorFilter}
            placeholder="All collectors"
          />
        </div>

        {assignmentsLoaded && (
          <div className="flex items-end">
            <label
              className={`flex items-center gap-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 bg-white dark:bg-slate-900 ${
                myAssigned.length === 0
                  ? "text-slate-400 dark:text-slate-500 cursor-not-allowed"
                  : "text-slate-600 dark:text-slate-300 cursor-pointer"
              }`}
            >
              <input
                type="checkbox"
                checked={onlyMine}
                disabled={myAssigned.length === 0}
                onChange={(e) => setOnlyMine(e.target.checked)}
                className="h-4 w-4"
              />
              <span>Only my assigned ({myAssigned.length})</span>
            </label>
          </div>
        )}

        <div className="flex items-end">
          <button
            type="button"
            onClick={exportCsv}
            disabled={visible.length === 0}
            className="rounded-lg bg-emerald-600 text-white px-3 py-2 text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
          >
            Export CSV
          </button>
        </div>

        {anyFilter && (
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => {
                setStatusFilter([]);
                setTeamFilter([]);
                setCollectorFilter([]);
                setFromDate(`${now.getFullYear()}-01-01`);
                setToDate(isoDate(now));
              }}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {msg && <p className="text-sm text-red-600">{msg}</p>}

      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 rounded-lg px-4 py-3 text-sm font-medium shadow-lg ${
            toast.ok ? "bg-emerald-600 text-white" : "bg-red-600 text-white"
          }`}
        >
          {toast.text}
        </div>
      )}

      <div className="text-sm text-slate-500 dark:text-slate-400">
        {visible.length} session(s) between {fromDate} and {toDate}
      </div>

      {visible.length === 0 ? (
        <p className="text-slate-500 dark:text-slate-400">No sessions match these filters.</p>
      ) : (
        <div className="space-y-4">
          {visible.map((s) => (
            <div key={s.id} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                {/* Admin edit button */}
                {isAdmin && editingId !== s.id && (
                  <button
                    type="button"
                    onClick={() => openEdit(s)}
                    title="Edit session"
                    className="ml-auto rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    {/* pencil icon */}
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                      <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
                    </svg>
                  </button>
                )}
                <span className="font-semibold text-slate-800 dark:text-slate-100">{s.session_date}</span>
                {s.session_time && <span className="text-slate-500 dark:text-slate-400">{s.session_time}</span>}
                {s.shift && (
                  <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs">{s.shift}</span>
                )}
                <span
                  className={`rounded-full px-2 py-0.5 text-xs ${
                    s.mode === "Online" ? "bg-sky-100 text-sky-800" : "bg-violet-100 text-violet-800"
                  }`}
                >
                  {s.mode}
                </span>
                {s.is_group && (
                  <span className="rounded-full bg-indigo-100 text-indigo-800 px-2 py-0.5 text-xs">
                    Group - {s.attendees.length}
                  </span>
                )}
                {s.mode === "Offline" && s.location && (
                  <span className="text-slate-500 dark:text-slate-400">{s.location}</span>
                )}
                {s.mode === "Online" && s.meet_link && (
                  <a
                    href={s.meet_link}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-700 hover:underline truncate max-w-[260px]"
                  >
                    {s.meet_link}
                  </a>
                )}
                {s.duration_minutes != null && s.duration_minutes > 0 && (
                  <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs">
                    {s.duration_minutes} min
                  </span>
                )}
                {s.topic && (
                  <span className="text-slate-600 dark:text-slate-300 italic truncate max-w-[320px]" title={s.topic}>
                    Topic: {s.topic}
                  </span>
                )}
              </div>

              {/* Admin inline edit form */}
              {isAdmin && editingId === s.id && (
                <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-3">Edit session</p>
                  <div className="flex flex-wrap gap-3 items-end">
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Date</label>
                      <input
                        type="date"
                        value={editDraft.session_date}
                        onChange={(e) => setEditDraft((d) => ({ ...d, session_date: e.target.value }))}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Time</label>
                      <input
                        type="time"
                        value={editDraft.session_time}
                        onChange={(e) => setEditDraft((d) => ({ ...d, session_time: e.target.value }))}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Shift</label>
                      <select
                        value={editDraft.shift}
                        onChange={(e) => setEditDraft((d) => ({ ...d, shift: e.target.value }))}
                        className={inputCls}
                      >
                        <option value="">-</option>
                        {EDIT_SHIFTS.map((sh) => (
                          <option key={sh} value={sh}>{sh}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Mode</label>
                      <select
                        value={editDraft.mode}
                        onChange={(e) => setEditDraft((d) => ({ ...d, mode: e.target.value as "Online" | "Offline" }))}
                        className={inputCls}
                      >
                        <option value="Online">Online</option>
                        <option value="Offline">Offline</option>
                      </select>
                    </div>
                    {editDraft.mode === "Offline" ? (
                      <div>
                        <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Location</label>
                        <select
                          value={editDraft.location}
                          onChange={(e) => setEditDraft((d) => ({ ...d, location: e.target.value }))}
                          className={inputCls}
                        >
                          <option value="">Select office...</option>
                          {Array.from(new Set([...EDIT_LOCATIONS, ...(editDraft.location ? [editDraft.location] : [])])).map((l) => (
                            <option key={l} value={l}>{l}</option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="min-w-[240px]">
                        <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Meet link</label>
                        <input
                          type="text"
                          value={editDraft.meet_link}
                          onChange={(e) => setEditDraft((d) => ({ ...d, meet_link: e.target.value }))}
                          placeholder="https://meet.google.com/..."
                          className={`${inputCls} w-full`}
                        />
                      </div>
                    )}
                    <div className="flex-1 min-w-[220px]">
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Topic</label>
                      <input
                        type="text"
                        value={editDraft.topic}
                        onChange={(e) => setEditDraft((d) => ({ ...d, topic: e.target.value }))}
                        placeholder="e.g. Freeze frame mistakes"
                        className={`${inputCls} w-full`}
                      />
                    </div>
                    <div className="w-full">
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Comment</label>
                      <textarea
                        value={editDraft.comment}
                        onChange={(e) => setEditDraft((d) => ({ ...d, comment: e.target.value }))}
                        placeholder="Any extra note…"
                        rows={2}
                        className={`${inputCls} w-full`}
                      />
                    </div>
                    <div className="flex gap-2 items-center">
                      <button
                        type="button"
                        onClick={saveSession}
                        disabled={editSaving}
                        className="rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2 text-sm font-medium disabled:opacity-50"
                      >
                        {editSaving ? "Saving..." : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setEditingId(null); setEditMsg(null); }}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                  {editMsg && <p className="mt-2 text-xs text-red-600">{editMsg}</p>}

                  {/* Add collectors */}
                  {collectors.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-700">
                      <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">Add collectors to this session</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="w-80">
                          <MultiSelectCombobox
                            options={collectors
                              .filter((c) => !s.attendees.some((a) => a.hr_code === c.hr_code))
                              .map((c) => ({
                                value: c.hr_code,
                                label: `${c.hr_code}${c.name ? ` - ${first3(c.name)}` : ""}${c.team ? ` - ${c.team}` : ""}`,
                              }))}
                            values={addPick}
                            onApply={setAddPick}
                            placeholder="Pick collectors…"
                          />
                        </div>
                        <input
                          value={manualText}
                          onChange={(e) => setManualText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter") return;
                            e.preventDefault();
                            const v = manualText.trim().toUpperCase();
                            if (v && !addManual.includes(v)) setAddManual((m) => [...m, v]);
                            setManualText("");
                          }}
                          placeholder="or type a code + Enter"
                          className={`${inputCls} w-48`}
                        />
                        <button
                          type="button"
                          onClick={() => addCollectors(s)}
                          disabled={adding || addPick.length + addManual.length === 0}
                          className="rounded-lg bg-emerald-600 text-white px-4 py-2 text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {adding ? "Adding…" : `Add ${addPick.length + addManual.length || ""} & send email`}
                        </button>
                      </div>
                      {addManual.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {addManual.map((c) => {
                            const known = collectorByHr.has(c);
                            return (
                              <span key={c}
                                title={known ? "In Users - will get an email" : "Not in Users - attendance only, no email"}
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${
                                  known ? "bg-slate-100 dark:bg-slate-800" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                                }`}>
                                {c}{known ? "" : " · no email"}
                                <button type="button" className="text-slate-400 hover:text-red-600"
                                  onClick={() => setAddManual((m) => m.filter((x) => x !== c))}>×</button>
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {addMsg && (
                        <p className={`mt-2 text-xs ${addMsg.type === "ok" ? "text-emerald-600" : "text-red-600"}`}>{addMsg.text}</p>
                      )}
                    </div>
                  )}

                  {/* Delete section */}
                  <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-700">
                    {confirmDeleteId === s.id ? (
                      <div className="flex flex-wrap items-center gap-3">
                        <p className="text-sm text-red-600 font-medium">
                          Are you sure? A cancellation email will be sent to all attendees.
                        </p>
                        <button
                          type="button"
                          onClick={() => deleteSession(s.id)}
                          disabled={deleting}
                          className="rounded-lg bg-red-600 text-white px-4 py-2 text-sm font-medium disabled:opacity-50 hover:bg-red-700"
                        >
                          {deleting ? "Deleting..." : "Yes, delete & notify"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(s.id)}
                        className="rounded-lg border border-red-300 dark:border-red-800 px-4 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                      >
                        Delete session
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800">
                    <tr>
                      <th className="text-left font-medium text-slate-500 dark:text-slate-400 px-4 py-2.5 whitespace-nowrap">Collector</th>
                      <th className="text-left font-medium text-slate-500 dark:text-slate-400 px-4 py-2.5">Attendance</th>
                      <th className="text-left font-medium text-slate-500 dark:text-slate-400 px-4 py-2.5">Comment</th>
                      <th className="text-right font-medium text-slate-500 dark:text-slate-400 px-4 py-2.5"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.attendees.map((a) => (
                      <Fragment key={a.id}>
                      <tr className="border-t border-slate-100 dark:border-slate-800 align-top">
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className="font-medium text-slate-800 dark:text-slate-100">{a.hr_code}</span>
                          {a.name && a.name !== a.hr_code && (
                            <span className="text-slate-500 dark:text-slate-400"> - {first3(a.name)}</span>
                          )}
                          {a.team && <span className="text-slate-400 dark:text-slate-500"> - {a.team}</span>}
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            value={a.attendance ?? ""}
                            onChange={(e) => {
                              const attendance = (e.target.value || null) as Attendance | null;
                              editAttendee(s.id, a.id, { attendance });
                              save(s, { ...a, attendance });
                            }}
                            className={`rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-sm ${
                              statusStyle[a.attendance ?? ""]
                            }`}
                          >
                            <option value="">-- not marked --</option>
                            {STATUSES.map((st) => (
                              <option key={st} value={st}>{st}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-2.5 w-[40%]">
                          <input
                            value={a.comment ?? ""}
                            onChange={(e) => {
                              const comment = e.target.value;
                              editAttendee(s.id, a.id, { comment });
                              scheduleCommentSave(s, { ...a, comment });
                            }}
                            onBlur={() => flushCommentSave(s, a)}
                            placeholder="Reason / notes (late by..., absence reason, etc.)"
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-sm"
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="flex items-center gap-2 justify-end">
                            <button
                              onClick={() => save(s, a)}
                              disabled={savingId === a.id}
                              className="rounded-lg bg-slate-900 text-white px-4 py-1.5 text-sm font-medium disabled:opacity-50"
                            >
                              {savingId === a.id ? "Saving..." : savedId === a.id ? "Saved" : "Save"}
                            </button>
                            {isAdmin && editAttId !== a.id && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditAttendee(s, a.id)}
                                  title="Reschedule this collector"
                                  className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                                    <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
                                  </svg>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDelAttId(a.id)}
                                  title="Remove this collector"
                                  className="rounded-lg border border-red-200 dark:border-red-800 p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                                    <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 100 2h12a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM5 8a1 1 0 011-1h8a1 1 0 011 1v8a2 2 0 01-2 2H7a2 2 0 01-2-2V8z" clipRule="evenodd" />
                                  </svg>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isAdmin && editAttId === a.id && (
                        <tr className="bg-amber-50 dark:bg-amber-900/10 border-t border-amber-200 dark:border-amber-800">
                          <td colSpan={4} className="px-4 py-3">
                            <div className="flex flex-wrap items-end gap-3">
                              <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">New date</label>
                                <input
                                  type="date"
                                  value={attDraft.session_date}
                                  onChange={(e) => setAttDraft((d) => ({ ...d, session_date: e.target.value }))}
                                  className={inputCls}
                                />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">New time</label>
                                <input
                                  type="time"
                                  value={attDraft.session_time}
                                  onChange={(e) => setAttDraft((d) => ({ ...d, session_time: e.target.value }))}
                                  className={inputCls}
                                />
                              </div>
                              <button
                                type="button"
                                onClick={saveAttendee}
                                disabled={attSaving}
                                className="rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2 text-sm font-medium disabled:opacity-50"
                              >
                                {attSaving ? "Saving..." : "Reschedule"}
                              </button>
                              <button
                                type="button"
                                onClick={() => { setEditAttId(null); setAttMsg(null); }}
                                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                              >
                                Cancel
                              </button>
                            </div>
                            {attMsg && <p className="mt-2 text-xs text-red-600">{attMsg}</p>}
                            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                              This moves the collector to a new session with the new date/time (same mode, shift, topic). An email will be sent.
                            </p>
                          </td>
                        </tr>
                      )}
                      {isAdmin && confirmDelAttId === a.id && (
                        <tr className="bg-red-50 dark:bg-red-900/10 border-t border-red-200 dark:border-red-800">
                          <td colSpan={4} className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-3">
                              <p className="text-sm text-red-600 font-medium">
                                Remove {a.hr_code} from this session? A cancellation email will be sent.
                              </p>
                              <button
                                type="button"
                                onClick={() => deleteAttendee(a.id)}
                                disabled={attDeleting}
                                className="rounded-lg bg-red-600 text-white px-4 py-2 text-sm font-medium disabled:opacity-50 hover:bg-red-700"
                              >
                                {attDeleting ? "Removing..." : "Yes, remove & notify"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDelAttId(null)}
                                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                              >
                                Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
