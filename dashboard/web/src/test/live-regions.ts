/** The live regions around an element (itself included). Two or more = announced more than once. */
export function liveRegions(el: Element): Element[] {
  const out: Element[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (e.matches('[role="alert"], [role="status"], [aria-live]:not([aria-live="off"])'))
      out.push(e);
  }
  return out;
}
