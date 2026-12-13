import * as React from "react";
import { createPortal } from "react-dom";
import { UnderlineTabs } from "@/components/ui/v2";
import { usePageChrome } from "@/lib/page-chrome";

/**
 * The page-level tabs of a module, shown in the top bar INSTEAD of the page title (V1-U20; the sub bar is gone): the tabs go into the `top-tabs` slot of the shell.
 * The actions of the page stay at the right of the top bar (`PageTitle`'s `actions` / `items`). Outside the shell (no chrome) the tabs stay where they are written.
 */
export function SubBarTabs<T extends string>({ testid, ...props }: React.ComponentProps<typeof UnderlineTabs<T>> & { testid?: string }) {
  const chrome = usePageChrome();
  const add = chrome?.addTabs;
  React.useLayoutEffect(() => {
    if (!add) return;
    add(1);
    return () => add(-1);
  }, [add]);
  const inner = <UnderlineTabs {...props} variant={chrome?.tabsEl ? "pill" : props.variant} className={props.className} />;
  const tabs = testid ? <div data-testid={testid} className="flex min-w-0">{inner}</div> : inner;
  return chrome?.tabsEl ? createPortal(tabs, chrome.tabsEl) : tabs;
}
