/** Content-Security-Policy directives. Google Picker hosts are opened only when the Picker is configured (GOOGLE_API_KEY and GOOGLE_APP_ID). */
export function cspDirectives(opts: { isProduction: boolean; googlePicker: boolean }): Record<string, string[] | null> {
  const picker = opts.googlePicker;
  return {
    defaultSrc: ["'self'"],
    scriptSrc: picker ? ["'self'", "https://apis.google.com"] : ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: picker ? ["'self'", "data:", "https://*.googleusercontent.com", "https://ssl.gstatic.com"] : ["'self'", "data:"],
    connectSrc: picker ? ["'self'", "https://*.googleapis.com"] : ["'self'"],
    ...(picker ? { frameSrc: ["'self'", "https://docs.google.com", "https://drive.google.com"] } : {}),
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    objectSrc: ["'none'"],
    formAction: ["'self'"],
    upgradeInsecureRequests: opts.isProduction ? [] : null,
  };
}
