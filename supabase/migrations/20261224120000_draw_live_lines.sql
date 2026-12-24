-- Ticket 07: phones send the line being drawn to the others on the drawing's channel.
--
-- Realtime is shared with the other app in this project. As before, the policy only ever allows
-- channels named draw:<drawing id>, and it takes nothing away from any other channel.
--
-- Realtime checks the right to send once per connection and remembers the answer, so a policy
-- cannot limit event names. A member could therefore forge a `changed` message. That is harmless,
-- because phones treat it only as a hint and read the database for what really changed.

drop policy "draw: members show they are here" on realtime.messages;

create policy "draw: members show they are here and send lines" on realtime.messages
  for insert to authenticated with check (
    extension in ('broadcast', 'presence')
    and (select draw_private.is_member(draw_private.channel_canvas((select realtime.topic()))))
  );
