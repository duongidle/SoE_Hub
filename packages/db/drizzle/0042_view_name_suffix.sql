-- Export view name: the collision suffix used the first 6 hex of the table id (UUIDv7 time part), so tables created together with the same long prefix got the same name ("relation already exists").
-- Now the last 12 hex (random part). Existing views get the new name on their next regenerate (the old one is dropped through dh_tables.sql_view).
CREATE OR REPLACE FUNCTION soe_dh_regenerate_view(p_table uuid) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  t dh_tables%ROWTYPE;
  d dh_datahubs%ROWTYPE;
  v_owner text;
  v_name text;
  v_base text;
  v_cols text := 'id, row_no AS ' || quote_ident('row_no');
  v_used text[] := ARRAY['id', 'row_no'];
  c record;
  v_alias text;
  v_i integer;
BEGIN
  SELECT * INTO t FROM dh_tables WHERE id = p_table;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO d FROM dh_datahubs WHERE id = t.datahub_id;
  -- Two regenerations at once could both pick the same free name: take a short transaction lock.
  PERFORM pg_advisory_xact_lock(hashtext('soe_dh_regenerate_view'));
  IF t.sql_view IS NOT NULL THEN EXECUTE format('DROP VIEW IF EXISTS dh_views.%I', t.sql_view); END IF;
  IF t.deleted_at IS NOT NULL OR d.deleted_at IS NOT NULL THEN
    UPDATE dh_tables SET sql_view = NULL WHERE id = p_table;
    RETURN NULL;
  END IF;
  SELECT split_part(coalesce(email, full_name), '@', 1) INTO v_owner FROM users WHERE id = d.owner_id;
  v_base := v_owner || ' – ' || d.name || ' – ' || t.name;
  v_name := soe_dh_ident(v_base);
  -- Two tables that cut down to the same name: the later one gets a short id suffix.
  -- The suffix is the LAST 12 hex of the id (the random part of a UUIDv7); the first hex are the creation time and are shared by tables made together.
  IF EXISTS (SELECT 1 FROM dh_tables x WHERE x.sql_view = v_name AND x.id <> p_table) THEN
    v_name := soe_dh_ident(v_base, 49) || ' #' || right(replace(p_table::text, '-', ''), 12);
  END IF;
  -- Old suffixed name of this table (6 first hex) is dropped above through dh_tables.sql_view; a view with the chosen name that no table owns is a leftover.
  EXECUTE format('DROP VIEW IF EXISTS dh_views.%I', v_name);
  FOR c IN SELECT * FROM dh_columns WHERE table_id = p_table AND deleted_at IS NULL AND layer IS DISTINCT FROM 'custom' ORDER BY position, created_at, id LOOP
    v_alias := soe_dh_ident(c.name);
    v_i := 1;
    WHILE lower(v_alias) = ANY (v_used) LOOP
      v_i := v_i + 1;
      v_alias := soe_dh_ident(c.name, 56) || '_' || v_i;
    END LOOP;
    v_used := v_used || lower(v_alias);
    v_cols := v_cols || ', ' || soe_dh_view_expr(c.type, c.key, c.config) || ' AS ' || quote_ident(v_alias);
  END LOOP;
  EXECUTE format('CREATE VIEW dh_views.%I AS SELECT %s FROM public.dh_rows WHERE table_id = %L AND deleted_at IS NULL', v_name, v_cols, p_table);
  UPDATE dh_tables SET sql_view = v_name WHERE id = p_table;
  RETURN v_name;
END
$$;
