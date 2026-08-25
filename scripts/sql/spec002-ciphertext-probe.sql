DO $g4$
DECLARE
    marker constant text := 'SYNTHETIC_G4_PRIVATE_RESUME';
    total_messages integer;
    raw_leaked_messages integer;
    decoded_leaked_messages integer := 0;
    ciphertext_value text;
    decoded_ciphertext bytea;
BEGIN
    SELECT count(*) INTO total_messages FROM conversation_messages;
    IF total_messages < 5 THEN
        RAISE EXCEPTION
            'G4 ciphertext probe expected at least five synchronized messages, got %',
            total_messages;
    END IF;

    SELECT count(*) INTO raw_leaked_messages
    FROM conversation_messages
    WHERE position(marker in ciphertext) > 0;
    IF raw_leaked_messages <> 0 THEN
        RAISE EXCEPTION 'G4 plaintext marker appeared directly in ciphertext text';
    END IF;

    FOR ciphertext_value IN SELECT ciphertext FROM conversation_messages LOOP
        IF
            ciphertext_value !~ '^[A-Za-z0-9+/]+={0,2}$'
            OR length(ciphertext_value) % 4 <> 0
        THEN
            RAISE EXCEPTION 'G4 ciphertext is not valid canonical base64';
        END IF;

        BEGIN
            decoded_ciphertext := decode(ciphertext_value, 'base64');
        EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'G4 ciphertext is not valid canonical base64';
        END;

        IF replace(encode(decoded_ciphertext, 'base64'), E'\n', '') <> ciphertext_value THEN
            RAISE EXCEPTION 'G4 ciphertext is not valid canonical base64';
        END IF;
        IF octet_length(decoded_ciphertext) < 16 THEN
            RAISE EXCEPTION 'G4 ciphertext is too short for an AES-GCM authentication tag';
        END IF;
        IF position(convert_to(marker, 'UTF8') in decoded_ciphertext) > 0 THEN
            decoded_leaked_messages := decoded_leaked_messages + 1;
        END IF;
    END LOOP;

    IF decoded_leaked_messages <> 0 THEN
        RAISE EXCEPTION 'G4 plaintext marker appeared in decoded ciphertext bytes';
    END IF;

    RAISE NOTICE 'G4 ciphertext probe passed for % synchronized messages', total_messages;
END
$g4$;
