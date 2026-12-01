-- 047 — a native ad's size must be one its format allows.
BEGIN;
DO $$
DECLARE s json := (SELECT payload_schema::json FROM public.template WHERE id = 'native_ad');
BEGIN
  IF NOT extensions.jsonb_matches_schema(s, '{"format":"card","headline":"h","size":"medium"}') THEN RAISE EXCEPTION 'FAIL: card medium refused'; END IF;
  IF NOT extensions.jsonb_matches_schema(s, '{"format":"banner","headline":"h","size":"leaderboard"}') THEN RAISE EXCEPTION 'FAIL: banner leaderboard refused'; END IF;
  IF NOT extensions.jsonb_matches_schema(s, '{"format":"media","headline":"h","size":"portrait"}') THEN RAISE EXCEPTION 'FAIL: media portrait refused'; END IF;
  IF NOT extensions.jsonb_matches_schema(s, '{"format":"compact","headline":"h"}') THEN RAISE EXCEPTION 'FAIL: size must stay optional'; END IF;
  IF extensions.jsonb_matches_schema(s, '{"format":"banner","headline":"h","size":"square"}') THEN RAISE EXCEPTION 'FAIL: banner accepted square'; END IF;
  IF extensions.jsonb_matches_schema(s, '{"format":"media","headline":"h","size":"leaderboard"}') THEN RAISE EXCEPTION 'FAIL: media accepted leaderboard'; END IF;
  IF extensions.jsonb_matches_schema(s, '{"format":"card","headline":"h","size":"huge"}') THEN RAISE EXCEPTION 'FAIL: unknown size accepted'; END IF;
  IF NOT extensions.jsonb_matches_schema(s, (SELECT default_payload FROM public.template WHERE id = 'native_ad')) THEN RAISE EXCEPTION 'FAIL: default payload invalid'; END IF;
  RAISE NOTICE 'PASS: allowed sizes accepted per format, size optional, cross-format and unknown sizes refused, default valid';
END $$;
ROLLBACK;
