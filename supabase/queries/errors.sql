-- What went wrong in the last 30 days, the most frequent first.
-- A phone notes the same error at most once a minute, so this counts minutes with trouble and not tries.
--   draw_save_stroke 540        a request, and the server's answer (540: the project is paused)
--   draw_save_stroke no_answer  no reply although the phone said it was online; "timeout" after 15 seconds
--   live lost                   the live connection dropped or could not be made
--   live too_many               the server cut a phone off for sending too many messages
--   crash TypeError 1:2345      a fault in the page, with its line and column in index.html
select what, count(*) as times, count(distinct device) as phones,
  string_agg(distinct phone, ', ') as types, max(version) as newest_version, max(at) as last_seen
from public.draw_measurements
where kind = 'error' and at > now() - interval '30 days'
group by what
order by times desc, last_seen desc;
