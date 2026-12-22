select title, id, parent_id, owner_id,
       forked_from_note_id, forked_from_owner_id, fork_base_revision, created_at
from notes
where forked_from_note_id is not null
order by created_at, title;