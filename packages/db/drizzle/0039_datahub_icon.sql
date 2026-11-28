-- Stage 12H-33: the icon of a datahub, chosen by the owner (a name from a fixed list; null = the default icon).
ALTER TABLE "dh_datahubs" ADD COLUMN "icon" text;
