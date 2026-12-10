import { useEffect, useState } from "react";

/** A box that always holds the newest value, for callbacks that outlive a render (editor events, timers). Updated after each render, never during it. */
export class Latest<T> {
  current: T;
  constructor(value: T) { this.current = value; }
  set(value: T): void { this.current = value; }
}

export function useLatest<T>(value: T): Latest<T> {
  const [box] = useState(() => new Latest(value));
  useEffect(() => box.set(value));
  return box;
}
