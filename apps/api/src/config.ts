import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** Which of the two deployed instances this is (design ha-tang 7). `test` blocks what leaves the system (automation HTTP, writes to Google, Web Push); default `prod` = no restriction. */
  APP_ENV: z.enum(["prod", "test"]).default("prod"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().default(3000),
  /** Public base URL, used to build signed file URLs for the local storage driver. */
  PUBLIC_URL: z.string().default("http://localhost:3000"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Behind Caddy the real client IP is in X-Forwarded-For. */
  TRUST_PROXY: bool.default(false),

  /** Runtime role (soe_app), no schema rights. */
  DATABASE_URL: z.string().min(1),
  DB_POOL_MAX: z.coerce.number().int().min(1).default(10),

  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  RATE_LIMIT_WINDOW: z.string().default("1 minute"),

  /** Test-only actor (X-Dev-Actor header). Used only when NODE_ENV=test; never in development or production. */
  DEV_ACTOR_ID: z.string().default("01900000-0000-7000-8000-000000000001"),

  /** Secret for CSRF tokens, verification-code hashes and encrypting codes in the outbox. 32+ chars in production. */
  AUTH_SECRET: z.string().min(16).default("dev-only-auth-secret-change-me-please"),
  SESSION_IDLE_DAYS: z.coerce.number().int().min(1).default(7),
  SESSION_ABSOLUTE_DAYS: z.coerce.number().int().min(1).default(30),
  /** Google login (optional, also needs the setting auth.google_enabled). */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Redirect URI registered in Google Cloud. Default: PUBLIC_URL + /api/auth/callback/google. */
  GOOGLE_REDIRECT_URI: z.string().optional(),
  /** Linking a Google account for Calendar / Drive (design module10 8.2), separate from login: same client, its own redirect. Default: PUBLIC_URL + /api/google/link/callback. */
  GOOGLE_LINK_REDIRECT_URI: z.string().optional(),
  /** Browser key and project number for the Google Picker; without them only the Drive Picker button is hidden. */
  GOOGLE_API_KEY: z.string().optional(),
  GOOGLE_APP_ID: z.string().optional(),

  /** Web Push (design module6 8). Both keys empty = push off. Generate with `pnpm --filter @soe/api notify:vapid`. Subject: a mailto: or https: URL of the owner. */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),

  TRASH_RETENTION_DAYS: z.coerce.number().int().min(1).default(7),

  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default(".local-storage"),
  /** HMAC key for local signed URLs. Required in production when the local driver is used. */
  STORAGE_SIGNING_SECRET: z.string().min(16).default("dev-only-signing-secret-change-me"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool.default(false),

  FILE_MAX_BYTES: z.coerce.number().int().default(25 * 1024 * 1024),
  FILE_USER_QUOTA_BYTES: z.coerce.number().int().default(2 * 1024 * 1024 * 1024),
  FILE_ALLOWED_TYPES: z
    .string()
    .default("image/png,image/jpeg,image/webp,image/gif,application/pdf,text/csv,text/plain,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/markdown,audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg"),
  DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().default(300),
  UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().default(600),

  /** Folder with the built web app (apps/web/dist). Served by the api when it exists. */
  WEB_DIST_DIR: z.string().optional(),

  WORKER_OUTBOX_POLL_MS: z.coerce.number().int().min(100).default(1000),
});

export type Config = z.infer<typeof EnvSchema> & {
  isProduction: boolean;
  /** True only in tests (NODE_ENV=test): the X-Dev-Actor header is accepted. Never in development or production. */
  devAuthEnabled: boolean;
  /** Cookies get the Secure flag (production, or PUBLIC_URL on https). */
  secureCookies: boolean;
  /** Refuse unscoped queries on owned tables (on outside production). */
  queryGuard: boolean;
  allowedFileTypes: string[];
};

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // An empty variable (for example `S3_ENDPOINT=` in .env or a compose default) means "not set".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Cấu hình môi trường không hợp lệ: ${msg}`);
  }
  const c = parsed.data;
  const isProduction = c.NODE_ENV === "production";
  if (isProduction && c.STORAGE_DRIVER === "local" && c.STORAGE_SIGNING_SECRET === "dev-only-signing-secret-change-me") {
    throw new Error("STORAGE_SIGNING_SECRET phải được đặt trong production.");
  }
  if (isProduction && (c.AUTH_SECRET.startsWith("dev-only") || c.AUTH_SECRET.length < 32)) {
    throw new Error("AUTH_SECRET phải được đặt trong production (ngẫu nhiên, từ 32 ký tự).");
  }
  if (c.STORAGE_DRIVER === "s3" && (!c.S3_BUCKET || !c.S3_ACCESS_KEY_ID || !c.S3_SECRET_ACCESS_KEY)) {
    throw new Error("STORAGE_DRIVER=s3 cần S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY.");
  }
  return {
    ...c,
    isProduction,
    devAuthEnabled: c.NODE_ENV === "test",
    secureCookies: isProduction || c.PUBLIC_URL.startsWith("https://"),
    queryGuard: !isProduction,
    allowedFileTypes: c.FILE_ALLOWED_TYPES.split(",").map((s) => s.trim()).filter(Boolean),
  };
}
