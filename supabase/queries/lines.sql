-- How many lines appeared within half a second, for the last 30 days.
-- Save it once in the Supabase SQL editor, then press Run whenever you want to look.
--
-- One line in ten is measured, once on each friend's phone that showed it. The time runs from the
-- finger touching the paper to the line showing on the friend's screen. "too_close_to_tell" are lines
-- so near half a second that the phones' clocks are not exact enough to say which side they fall.
-- A line whose live messages were all lost is not in here, because no phone saw it start.
select
  coalesce(to_char(date_trunc('day', at), 'YYYY-MM-DD'), 'all days') as day,
  count(*) as lines_measured,
  count(*) filter (where ms <= 500) as within_half_a_second,
  round(100.0 * count(*) filter (where ms <= 500) / nullif(count(*), 0), 1) as percent,
  count(*) filter (where abs(ms - 500) < give_ms) as too_close_to_tell,
  round(percentile_cont(0.5) within group (order by ms)) as typical_ms,
  round(percentile_cont(0.95) within group (order by ms)) as slowest_5_percent_over_ms
from public.draw_measurements
where kind = 'line' and at > now() - interval '30 days'
group by rollup (date_trunc('day', at))
order by grouping(date_trunc('day', at)) desc, date_trunc('day', at) desc;
