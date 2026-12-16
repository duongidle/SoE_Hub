import { useEffect } from "react";
import { useAuthConfig } from "@/lib/auth-config";

/**
 * "BẢN TEST" strip on top of every page of the test instance (design ha-tang 7). It sits in the flow above the whole app; the
 * `html[data-app-env="test"]` rule in index.css takes its height off the full-height containers so nothing scrolls.
 */
export function TestBanner() {
  const test = useAuthConfig().data?.app_env === "test";
  useEffect(() => {
    if (!test) return;
    document.documentElement.dataset.appEnv = "test";
    return () => {
      delete document.documentElement.dataset.appEnv;
    };
  }, [test]);
  if (!test) return null;
  return (
    <div role="status" data-testid="test-banner" className="sticky top-0 z-[90] flex h-6 items-center justify-center border-b border-warn-border bg-warn-bg text-[11px] font-semibold tracking-wide text-warn">
      BẢN TEST
    </div>
  );
}
