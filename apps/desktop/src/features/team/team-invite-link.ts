export function readTeamInviteLink(value: string, origin: string): string | undefined {
  if (/^[A-Za-z0-9_-]{43}$/.test(value.trim())) return value.trim();
  try {
    const url = new URL(value.trim());
    if (url.origin !== origin || url.username || url.password) return;
    const legacyRoute = url.hash.startsWith("#/") ? new URL(url.hash.slice(1), origin) : undefined;
    const route = legacyRoute ?? url;
    if (route.origin !== origin || route.pathname.replace(/\/$/, "") !== "/team") return;
    const code = route.searchParams.get("invite") ?? url.searchParams.get("invite");
    if (code && /^[A-Za-z0-9_-]{43}$/.test(code)) return code;
  } catch {
    return;
  }
}
