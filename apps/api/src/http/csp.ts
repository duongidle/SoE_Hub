interface StorageEnv { STORAGE_DRIVER?: string; S3_ENDPOINT?: string; S3_BUCKET?: string; S3_REGION?: string; S3_FORCE_PATH_STYLE?: boolean }

/**
 * The origins the signed links of the configured file store point to (S3 driver only; the local driver is served from the app's own origin).
 * They are the only places added to `img-src` (cover images of Knowledge, design module8 3.1): never `https:`.
 * Path style: the endpoint. Virtual-hosted style: `<bucket>.<endpoint host>`; without an endpoint, AWS S3 of the region.
 */
export function storageImgOrigins(c: StorageEnv): string[] {
  if (c.STORAGE_DRIVER !== "s3" || !c.S3_BUCKET) return [];
  const out = new Set<string>();
  try {
    if (c.S3_ENDPOINT) {
      const u = new URL(c.S3_ENDPOINT);
      out.add(u.origin);
      if (!c.S3_FORCE_PATH_STYLE) out.add(`${u.protocol}//${c.S3_BUCKET}.${u.host}`);
    } else {
      out.add(`https://${c.S3_BUCKET}.s3.${c.S3_REGION && c.S3_REGION !== "auto" ? c.S3_REGION : "us-east-1"}.amazonaws.com`);
    }
  } catch {
    return [];
  }
  return [...out];
}

/** Content-Security-Policy directives. Google Picker hosts are opened only when the Picker is configured (GOOGLE_API_KEY and GOOGLE_APP_ID); the file store origin only when the store is S3. */
export function cspDirectives(opts: { isProduction: boolean; googlePicker: boolean; storageOrigins?: string[] }): Record<string, string[] | null> {
  const picker = opts.googlePicker;
  const store = opts.storageOrigins ?? [];
  return {
    defaultSrc: ["'self'"],
    // YouTube: the IFrame Player API of the game host screen (background music): its script and the hidden player frame. Nothing else of YouTube.
    scriptSrc: ["'self'", ...(picker ? ["https://apis.google.com"] : []), "https://www.youtube.com"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:", ...(picker ? ["https://*.googleusercontent.com", "https://ssl.gstatic.com"] : []), ...store],
    connectSrc: picker ? ["'self'", "https://*.googleapis.com"] : ["'self'"],
    frameSrc: ["'self'", ...(picker ? ["https://docs.google.com", "https://drive.google.com"] : []), "https://www.youtube.com", "https://www.youtube-nocookie.com"],
    // Game background music: an audio file by link (any https host the host pastes) or from the file store; never a script or a frame.
    mediaSrc: ["'self'", "https:", "blob:"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    objectSrc: ["'none'"],
    formAction: ["'self'"],
    upgradeInsecureRequests: opts.isProduction ? [] : null,
  };
}
