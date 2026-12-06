-- Feedback impact: for every ATTENDED feedback session, compare each module's
-- weekly quality score and mistakes (Module Data / Collectors Performance)
-- in the N weeks BEFORE the session vs the M weeks AFTER it.
--   Score  : weekly_quality_scores. Before = full weeks that end before the
--            session day; after = weeks that start on/after the session day.
--   Mistakes: module_totals by review_date. Before = [session - 7N, session),
--            after = (session, session + 7M].
create or replace function public.feedback_impact(
  p_before_weeks int default 4,
  p_after_weeks  int default 2,
  p_from date default null,
  p_to   date default null
)
returns table (
  attendee_id text, hr_code text, session_date date, attendance text, module text,
  score_before numeric, weeks_before int, score_after numeric, weeks_after int,
  mistakes_before bigint, matches_before bigint, mistakes_after bigint, matches_after bigint
)
language sql stable security definer set search_path = public
as $$
  with s as (
    select a.id::text attendee_id, a.hr_code, upper(trim(a.hr_code)) hr, r.session_date, a.attendance
    from feedback_attendees a
    join feedback_reservations r on r.id = a.reservation_id
    where a.attendance in ('Attended', 'Attended Late')
      and r.session_date is not null
      and (p_from is null or r.session_date >= p_from)
      and (p_to   is null or r.session_date <= p_to)
      and public.current_role()::text in ('Admin', 'Reviewer', 'Supervisor')
  ),
  w as (
    select upper(trim(q.hr_code)) hr, q.week_start_date ws, m.module, m.score
    from weekly_quality_scores q
    cross join lateral (values
      ('players', q.players), ('event', q.base), ('formation_tactical', q.formation_tactical),
      ('location', q.location), ('impact', q.impact), ('extras', q.extras),
      ('pressure', q.pressure), ('freeze_frame', q.freeze_frame_score)
    ) m(module, score)
    where m.score is not null
  ),
  sc as (
    select s.attendee_id, w.module,
      avg(w.score) filter (where w.ws + 6 < s.session_date and w.ws + 6 >= s.session_date - 7 * p_before_weeks) sb,
      count(distinct w.ws) filter (where w.ws + 6 < s.session_date and w.ws + 6 >= s.session_date - 7 * p_before_weeks) nb,
      avg(w.score) filter (where w.ws >= s.session_date and w.ws < s.session_date + 7 * p_after_weeks) sa,
      count(distinct w.ws) filter (where w.ws >= s.session_date and w.ws < s.session_date + 7 * p_after_weeks) na
    from s join w on w.hr = s.hr
     and w.ws >= s.session_date - 7 * p_before_weeks - 7
     and w.ws <  s.session_date + 7 * p_after_weeks
    group by s.attendee_id, w.module
  ),
  mt as (
    select s.attendee_id, t.module,
      sum(t.total_mistakes) filter (where t.review_date <  s.session_date) mb,
      count(distinct t.matchid) filter (where t.review_date <  s.session_date) xb,
      sum(t.total_mistakes) filter (where t.review_date >  s.session_date) ma,
      count(distinct t.matchid) filter (where t.review_date >  s.session_date) xa
    from s join module_totals t on upper(trim(t.hr_code)) = s.hr
     and t.review_date >= s.session_date - 7 * p_before_weeks
     and t.review_date <= s.session_date + 7 * p_after_weeks
    group by s.attendee_id, t.module
  ),
  k as (
    select attendee_id, module from sc
    union
    select attendee_id, module from mt
  )
  select s.attendee_id, s.hr_code, s.session_date, s.attendance, k.module,
         round(sc.sb, 2), coalesce(sc.nb, 0)::int, round(sc.sa, 2), coalesce(sc.na, 0)::int,
         coalesce(mt.mb, 0), coalesce(mt.xb, 0), coalesce(mt.ma, 0), coalesce(mt.xa, 0)
  from s
  join k on k.attendee_id = s.attendee_id
  left join sc on sc.attendee_id = k.attendee_id and sc.module = k.module
  left join mt on mt.attendee_id = k.attendee_id and mt.module = k.module;
$$;

grant execute on function public.feedback_impact(int, int, date, date) to authenticated;

-- Speeds up the per-collector lookups above.
create index if not exists module_totals_hr_date_idx on public.module_totals (upper(trim(hr_code)), review_date);
create index if not exists wqs_hr_week_idx on public.weekly_quality_scores (upper(trim(hr_code)), week_start_date);
