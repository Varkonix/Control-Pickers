import { useEffect, useSyncExternalStore } from 'react';

let keyboardOpenState = false;
const listeners = new Set<() => void>();

function setKeyboardOpen(next: boolean) {
  if (keyboardOpenState === next) return;
  keyboardOpenState = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): boolean {
  return keyboardOpenState;
}

export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

function isEditableElement(el: Element | null): el is HTMLElement {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function ensureElementVisibleInScrollRegion(target: HTMLElement) {
  const vv = window.visualViewport;
  const vvTop = vv ? vv.offsetTop : 0;
  const vvHeight = vv ? vv.height : window.innerHeight;

  const safeTopPx =
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--safe-area-top-probe')
    ) || 0;

  const visibleTop = vvTop + safeTopPx + 16;
  const visibleBottom = vvTop + vvHeight - 16;

  const rect = target.getBoundingClientRect();
  if (rect.top >= visibleTop && rect.bottom <= visibleBottom) {
    return;
  }

  const scrollRegion = target.closest('.scroll-region') as HTMLElement | null;
  if (!scrollRegion) return;

  if (rect.bottom > visibleBottom) {
    scrollRegion.scrollTop += rect.bottom - visibleBottom + 12;
  } else if (rect.top < visibleTop) {
    scrollRegion.scrollTop -= visibleTop - rect.top + 12;
  }
}

export function useIOSViewport(): void {
  useEffect(() => {
    const root = document.documentElement;
    let maxLayoutHeight = window.innerHeight;
    let lastLayoutWidth = window.innerWidth;
    const timers: number[] = [];

    const clearPendingTimers = () => {
      while (timers.length > 0) {
        const id = timers.pop();
        if (id !== undefined) window.clearTimeout(id);
      }
    };

    const scheduleTimer = (fn: () => void, delayMs: number) => {
      const id = window.setTimeout(fn, delayMs);
      timers.push(id);
    };

    const updateViewportVars = () => {
      const currentWidth = window.innerWidth;
      const layoutHeight = window.innerHeight;

      if (Math.abs(currentWidth - lastLayoutWidth) > 20) {
        lastLayoutWidth = currentWidth;
        maxLayoutHeight = layoutHeight;
      } else if (layoutHeight > maxLayoutHeight) {
        maxLayoutHeight = layoutHeight;
      }

      const vv = window.visualViewport;
      const visibleHeight = vv ? vv.height : layoutHeight;
      const offsetTop = vv ? vv.offsetTop : 0;

      const keyboardFromVV = Math.max(0, Math.round(layoutHeight - visibleHeight - offsetTop));
      const keyboardFromResizedContent = Math.max(0, Math.round(maxLayoutHeight - visibleHeight));
      const isTouch =
        window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
      const focusedEditable = isEditableElement(document.activeElement);

      const effectiveKeyboardHeight =
        keyboardFromVV > 120
          ? keyboardFromVV
          : isTouch && focusedEditable && keyboardFromResizedContent > 120
            ? keyboardFromResizedContent
            : 0;

      const isOpen =
        keyboardFromVV > 120 ||
        (isTouch && focusedEditable && keyboardFromResizedContent > 120);

      root.style.setProperty('--visual-viewport-height', `${Math.round(visibleHeight)}px`);
      root.style.setProperty('--visual-viewport-top', `${Math.round(offsetTop)}px`);
      root.style.setProperty('--keyboard-height', `${effectiveKeyboardHeight}px`);

      setKeyboardOpen(isOpen);

      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
    };

    const handleReturnFromSystemUI = () => {
      if (document.visibilityState === 'hidden') return;
      maxLayoutHeight = Math.max(maxLayoutHeight, window.innerHeight);
      updateViewportVars();
      scheduleTimer(updateViewportVars, 80);
      scheduleTimer(updateViewportVars, 280);
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as Element | null;
      if (!isEditableElement(target)) return;

      updateViewportVars();
      scheduleTimer(() => {
        updateViewportVars();
        if (document.activeElement === target) {
          ensureElementVisibleInScrollRegion(target);
        }
      }, 120);
      scheduleTimer(() => {
        updateViewportVars();
        if (document.activeElement === target) {
          ensureElementVisibleInScrollRegion(target);
        }
      }, 320);
      scheduleTimer(() => {
        updateViewportVars();
      }, 500);
    };

    const handleFocusOut = () => {
      scheduleTimer(updateViewportVars, 80);
      scheduleTimer(updateViewportVars, 260);
    };

    updateViewportVars();

    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateViewportVars);
    vv?.addEventListener('scroll', updateViewportVars);
    window.addEventListener('resize', updateViewportVars);
    window.addEventListener('orientationchange', handleReturnFromSystemUI);
    window.addEventListener('pageshow', handleReturnFromSystemUI);
    document.addEventListener('visibilitychange', handleReturnFromSystemUI);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);

    return () => {
      clearPendingTimers();
      vv?.removeEventListener('resize', updateViewportVars);
      vv?.removeEventListener('scroll', updateViewportVars);
      window.removeEventListener('resize', updateViewportVars);
      window.removeEventListener('orientationchange', handleReturnFromSystemUI);
      window.removeEventListener('pageshow', handleReturnFromSystemUI);
      document.removeEventListener('visibilitychange', handleReturnFromSystemUI);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);
}
