// Only the production site is allowed by the API's CORS policy.
export function apiUrl(path: string): string {
  const base =
    location.origin === "https://www.gengyue.dev"
      ? "https://api.gy.run"
      : "/api";
  return `${base}${path}`;
}
