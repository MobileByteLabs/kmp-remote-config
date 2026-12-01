-- Rollback 045. Refuses while any native_ad config exists (they would violate the restored CHECKs).
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM public.config WHERE display = 'inline') THEN
        RAISE EXCEPTION 'ABORT: inline (native_ad) configs exist — delete them before rolling back 045';
    END IF;
END $$;
DELETE FROM public.template WHERE id = 'native_ad';
ALTER TABLE public.config DROP CONSTRAINT IF EXISTS config_display_renderable;
ALTER TABLE public.config ADD CONSTRAINT config_display_renderable
    CHECK (display IN ('dialog','bottom_sheet','banner','fullscreen','none'));
ALTER TABLE public.template DROP CONSTRAINT IF EXISTS template_displays_renderable;
ALTER TABLE public.template ADD CONSTRAINT template_displays_renderable
    CHECK (allowed_displays <@ ARRAY['dialog','bottom_sheet','banner','fullscreen','none']::text[]);
