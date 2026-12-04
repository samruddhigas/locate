-- Reversible Phase 1 policy switch: false pauses office GPS verification.
-- Set value back to 'true' to reactivate the historic approval requirement.
insert into public.lpg_security(key,value,updated_at)
values ('gps_verification_required','false',now())
on conflict (key) do update set value=excluded.value, updated_at=now();
