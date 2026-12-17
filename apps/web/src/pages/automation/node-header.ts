/** The small line above the name of a step in the panel: the group, the step number, and the kind of step only when the person named it something else (the name is never repeated). */
export function crumbOf(o: { group: string; groupLabel: string; number: number | null; typeLabel: string; name: string }): string {
  const parts: string[] = [];
  if (o.group === "trigger") parts.push(o.groupLabel);
  else parts.push(o.number != null ? `Bước ${o.number}` : "", o.groupLabel);
  const named = o.name.trim();
  if (named && named !== o.typeLabel && o.typeLabel) parts.push(o.typeLabel);
  return parts.filter(Boolean).join(" · ");
}
