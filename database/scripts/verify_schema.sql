-- ============================================================================
-- SIG-ARIC — Tests automatisés d'intégrité du schéma PostgreSQL/PostGIS
-- Exécution : psql "$DB_DSN" -v ON_ERROR_STOP=1 -f database/scripts/verify_schema.sql
-- ============================================================================

DO $$
DECLARE
    v_schema_count INT;
    v_gist_count INT;
    v_sector_count INT;
    v_non_synth INT;
    v_critical_flags INT;
    v_audit_blocked BOOLEAN := FALSE;
    v_audit_id UUID;
BEGIN
    -- 1. Présence des 9 schémas fonctionnels
    SELECT COUNT(*) INTO v_schema_count
    FROM information_schema.schemata
    WHERE schema_name IN (
        'governance','territorial','taxonomy','inventory',
        'spatial','network','assessment','simulation','resilience'
    );
    IF v_schema_count <> 9 THEN
        RAISE EXCEPTION 'ECHEC: % schémas trouvés au lieu de 9.', v_schema_count;
    END IF;

    -- 2. Présence des index spatiaux GiST
    SELECT COUNT(*) INTO v_gist_count
    FROM pg_indexes
    WHERE indexdef ILIKE '%USING gist%'
      AND schemaname IN ('territorial','spatial','assessment','simulation');
    IF v_gist_count < 8 THEN
        RAISE EXCEPTION 'ECHEC: seulement % index GiST trouvés (attendu >= 8).', v_gist_count;
    END IF;

    -- 3. Vérification des 12 secteurs initiaux
    SELECT COUNT(*) INTO v_sector_count FROM taxonomy.sectors;
    IF v_sector_count < 12 THEN
        RAISE EXCEPTION 'ECHEC: % secteurs trouvés (attendu >= 12).', v_sector_count;
    END IF;

    -- 4. En jeu pilote DEMO, aucune infrastructure ne doit être présentée comme réelle
    SELECT COUNT(*) INTO v_non_synth
    FROM inventory.infrastructures i
    JOIN governance.data_sources ds ON ds.id = i.source_id
    WHERE ds.source_type = 'SYNTHETIC_DEMO' AND i.is_synthetic = FALSE;
    IF v_non_synth > 0 THEN
        RAISE EXCEPTION 'ECHEC: % actif(s) synthétique(s) non marqué(s) is_synthetic = TRUE.', v_non_synth;
    END IF;

    -- 5. Vérification du non-masquage des défaillances critiques
    SELECT COUNT(*) INTO v_critical_flags FROM resilience.vw_resilience_critical_flags;
    IF v_critical_flags < 1 THEN
        RAISE EXCEPTION 'ECHEC: aucun drapeau critique exposé par vw_resilience_critical_flags.';
    END IF;

    -- 6. Vérification de l'immuabilité d'audit_logs (UPDATE bloqué)
    INSERT INTO governance.audit_logs (action, module_code, outcome, details)
    VALUES ('VERIFY_TEST', 'M1', 'SUCCESS', '{"check":"immutability"}'::jsonb)
    RETURNING id INTO v_audit_id;

    BEGIN
        UPDATE governance.audit_logs SET outcome = 'ERROR' WHERE id = v_audit_id;
    EXCEPTION WHEN OTHERS THEN
        v_audit_blocked := TRUE;
    END;

    IF NOT v_audit_blocked THEN
        RAISE EXCEPTION 'ECHEC: governance.audit_logs autorise la modification !';
    END IF;

    RAISE NOTICE 'SUCCES: Schéma SIG-ARIC validé (% schémas, % index GiST, % secteurs, % alertes critiques non masquées, audit immuable OK).',
        v_schema_count, v_gist_count, v_sector_count, v_critical_flags;
END $$;
