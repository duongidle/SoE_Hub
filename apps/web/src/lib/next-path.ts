const PUBLIC_AFTER = ["/dang-nhap", "/dang-ky", "/quen-mat-khau", "/dat-mat-khau"];

/** Page to open after login: the `next` query value, only if it is a path inside this app. */
export function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") && !PUBLIC_AFTER.some((p) => next.startsWith(p)) ? next : "/";
}
