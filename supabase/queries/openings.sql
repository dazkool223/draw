-- How long drawings took to open in the last 30 days, by type of phone and page version.
select
  phone, version,
  count(*) as openings,
  round(percentile_cont(0.5) within group (order by ms)) as typical_ms,
  round(percentile_cont(0.95) within group (order by ms)) as slowest_5_percent_over_ms,
  max(ms) as slowest_ms
from public.draw_measurements
where kind = 'open' and at > now() - interval '30 days'
group by phone, version
order by version desc, phone;
