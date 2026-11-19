DO $g4$
BEGIN
    IF (SELECT count(*) FROM conversation_messages WHERE length(body) > 0) < 5 THEN
        RAISE EXCEPTION 'Expected at least five synchronized messages';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM conversation_messages WHERE body LIKE '%SYNTHETIC_G4_PRIVATE_RESUME%') THEN
        RAISE EXCEPTION 'Expected synchronized synthetic message';
    END IF;
    IF EXISTS (SELECT 1 FROM notifications WHERE safe_summary LIKE '%SYNTHETIC_G4_PRIVATE_RESUME%') THEN
        RAISE EXCEPTION 'Private text appeared in a notification';
    END IF;
END $g4$;
