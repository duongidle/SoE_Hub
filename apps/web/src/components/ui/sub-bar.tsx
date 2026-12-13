import * as React from "react";
import { createPortal } from "react-dom";
import { UnderlineTabs } from "@/components/ui/v2";
import { usePageChrome } from "@/lib/page-chrome";

/**
 * The page-level tabs of a module, shown on the LEFT of the sub bar under the top bar (the strip is in the shell, full width, fixed while the page scrolls).
 * The RIGHT side holds the links and actions of the page: `PageTitle`'s `actions` / `items` go there. A page with neither shows no strip.
 * Outside the shell (no chrome) the tabs stay where they are written.
 */
export function SubBarTabs<T extends string>({ testid, ...props }: React.ComponentProps<typeof UnderlineTabs<T>> & { testid?: string }) {
  const chrome = usePageChrome();
  const add = chrome?.addTabs;
  React.useLayoutEffect(() => {
    if (!add) return;
    add(1);
    return () => add(-1);
  }, [add]);
  const inner = <UnderlineTabs {...props} variant={chrome?.tabsEl ? "pill" : props.variant} className={chrome?.tabsEl ? "h-full" : props.className} />;
  const tabs = testid ? <div data-testid={testid} className="h-full">{inner}</div> : inner;
  return chrome?.tabsEl ? createPortal(tabs, chrome.tabsEl) : tabs;
}
