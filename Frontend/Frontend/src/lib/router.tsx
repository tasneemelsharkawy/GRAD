import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", emit);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("popstate", emit);
  };
}

export const usePath = () => useSyncExternalStore(subscribe, () => `${window.location.pathname}${window.location.search}`);

export function navigate(to: string) {
  const url = new URL(to, window.location.href);
  const samePage = url.pathname === window.location.pathname;
  window.history.pushState(null, "", url);
  if (samePage && url.hash) {
    document.getElementById(url.hash.slice(1))?.scrollIntoView();
  } else if (!url.hash) {
    window.scrollTo(0, 0);
  }
  emit();
}

export function Link({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    // Let the browser handle new-tab / modified clicks.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={handleClick} {...props} />;
}
