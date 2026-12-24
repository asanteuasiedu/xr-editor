import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Keep closed panels inert only until their CSS exit animation has finished.
export function usePanelPresence(isOpen: boolean, onClose: () => void, options?: { manageFocus?: boolean; escape?: boolean }) {
  const [present, setPresent] = useState(isOpen);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const closing = !isOpen && present;
  const manageFocus = options?.manageFocus !== false;
  const escape = options?.escape !== false;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (isOpen) {
      setPresent(true);
      if (root) root.inert = false;
      if (manageFocus && !wasOpenRef.current) {
        const focused = document.activeElement;
        triggerRef.current = focused instanceof HTMLElement && !root?.contains(focused) ? focused : null;
        const target = root?.querySelector<HTMLElement>('input:not([type="hidden"]):not([type="file"]):not(:disabled), button:not(:disabled), [tabindex="0"]');
        target?.focus({ preventScroll: true });
      }
    } else if (root) {
      const focusWasInside = root.contains(document.activeElement);
      root.inert = true;
      if (manageFocus && wasOpenRef.current && focusWasInside) {
        const target = triggerRef.current?.isConnected && !triggerRef.current.closest('[inert]')
          ? triggerRef.current
          : document.querySelector<HTMLElement>('[aria-label="Profile"], [aria-label="Explore"]');
        target?.focus({ preventScroll: true });
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, manageFocus]);

  useEffect(() => {
    if (!closing) return;
    const animations = rootRef.current?.getAnimations?.() ?? [];
    if (!animations.length) { setPresent(false); return; }
    let cancelled = false;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (!cancelled) setPresent(false);
    });
    return () => { cancelled = true; };
  }, [closing]);

  useEffect(() => {
    if (!isOpen || !escape) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
        .filter((dialog) => !dialog.closest('[inert]') && dialog.getClientRects().length > 0);
      const focusedDialog = document.activeElement instanceof Element
        ? document.activeElement.closest('[role="dialog"][aria-modal="true"]') : null;
      if (focusedDialog ? focusedDialog !== rootRef.current : dialogs[dialogs.length - 1] !== rootRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, escape]);

  return { rootRef, present: isOpen || present, closing };
}
