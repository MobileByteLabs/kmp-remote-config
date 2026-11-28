-- Reverts 029: drops parameter groups. parameter_snapshot keeps emitting `group` (as null) until
-- 026's definition is reapplied, which is harmless — /v1-configs then returns no groups.
ALTER TABLE public.parameter DROP COLUMN IF EXISTS group_name;
