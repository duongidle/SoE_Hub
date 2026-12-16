import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface AuthConfig {
  google_enabled: boolean;
  allowed_domains: string[];
  /** `test` on the test instance (the "BẢN TEST" strip is shown). */
  app_env: "prod" | "test";
}

/** The public config of the sign-in page; one query for the login page and the test strip. */
export function useAuthConfig() {
  return useQuery({ queryKey: ["auth-config"], queryFn: () => api<AuthConfig>("GET", "/auth/config"), staleTime: 5 * 60_000 });
}
