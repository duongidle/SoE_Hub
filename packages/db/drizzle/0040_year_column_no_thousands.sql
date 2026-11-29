-- A year has no thousands separator (2026, not 2.026): the column with the role "nam" shows without one. Display only, no stored value changes.
UPDATE "dh_columns" SET "display" = COALESCE("display", '{}'::jsonb) || '{"thousands": false}'::jsonb WHERE "role" = 'nam' AND "type" = 'number' AND NOT (COALESCE("display", '{}'::jsonb) ? 'thousands');
