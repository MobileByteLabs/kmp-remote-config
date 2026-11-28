-- Restores the column 028 dropped. Values are not recoverable — none existed when it was dropped.
ALTER TABLE public.config ADD COLUMN IF NOT EXISTS cohort text;
