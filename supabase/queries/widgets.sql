-- How long widgets took to show a new picture at their 30-minute check, in the last 30 days.
select version, device, count(*) as pictures,
  round((percentile_cont(0.5) within group (order by ms) / 60000)::numeric, 1) as typical_minutes,
  round(max(ms) / 60000.0, 1) as slowest_minutes
from draw_measurements
where kind = 'widget'
group by version, device
order by pictures desc;
