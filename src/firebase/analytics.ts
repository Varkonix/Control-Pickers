import {
  getAnalytics,
  isSupported,
  logEvent,
  setAnalyticsCollectionEnabled,
  type Analytics,
} from 'firebase/analytics';
import { app, resolvedMeasurementId } from './firebaseApp';

const ANALYTICS_ENABLED_STORAGE_KEY = 'control_pickers_analytics_enabled';

export type WebAnalyticsEventName =
  | 'app_open'
  | 'order_saved'
  | 'wallet_opened'
  | 'receipt_scan_used';

let analyticsInstance: Analytics | null = null;
let analyticsInitPromise: Promise<Analytics | null> | null = null;

function applyGtagDisableFlag(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined' && resolvedMeasurementId) {
      (window as unknown as Record<string, unknown>)[`ga-disable-${resolvedMeasurementId}`] =
        !enabled;
    }
  } catch {
    // ignore
  }
}

export function isAnalyticsEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    return window.localStorage.getItem(ANALYTICS_ENABLED_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setAnalyticsEnabled(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(ANALYTICS_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // ignore storage errors
  }

  applyGtagDisableFlag(enabled);

  try {
    if (analyticsInstance) {
      setAnalyticsCollectionEnabled(analyticsInstance, enabled);
    } else if (enabled) {
      void ensureAnalytics();
    }
  } catch {
    // ignore analytics errors
  }
}

async function ensureAnalytics(): Promise<Analytics | null> {
  if (!isAnalyticsEnabled()) return null;
  if (!resolvedMeasurementId) return null;
  if (analyticsInstance) return analyticsInstance;

  if (!analyticsInitPromise) {
    analyticsInitPromise = (async () => {
      try {
        applyGtagDisableFlag(true);
        const supported = await isSupported();
        if (!supported || !isAnalyticsEnabled()) {
          return null;
        }
        const instance = getAnalytics(app);
        setAnalyticsCollectionEnabled(instance, isAnalyticsEnabled());
        analyticsInstance = instance;
        return instance;
      } catch {
        return null;
      } finally {
        if (!analyticsInstance) {
          analyticsInitPromise = null;
        }
      }
    })();
  }

  return analyticsInitPromise;
}

async function trackEvent(eventName: WebAnalyticsEventName): Promise<void> {
  try {
    if (!isAnalyticsEnabled()) return;
    const instance = await ensureAnalytics();
    if (!instance || !isAnalyticsEnabled()) return;
    logEvent(instance, eventName, { platform: 'web' });
  } catch {
    // Never disrupt the app if Analytics is blocked or offline
  }
}

export function trackAppOpen(): void {
  void trackEvent('app_open');
}

export function trackOrderSaved(): void {
  void trackEvent('order_saved');
}

export function trackWalletOpened(): void {
  void trackEvent('wallet_opened');
}

export function trackReceiptScanUsed(): void {
  void trackEvent('receipt_scan_used');
}
