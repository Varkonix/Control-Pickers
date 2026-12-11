import React, { useEffect, useRef, useState } from 'react';
import { BarChart3, CalendarDays, History, Wallet, X } from 'lucide-react';
import { SyncConflictConfirmDialog } from './components/CommonDialogs';
import { ControlPickersHeader } from './components/ControlPickersHeader';
import { ErrorBoundary } from './components/ErrorBoundary';
import { trackAppOpen, trackWalletOpened } from './firebase/analytics';
import { HistoryTab } from './screens/HistoryTab';
import { MetricsTab } from './screens/MetricsTab';
import { SettingsScreen } from './screens/SettingsScreen';
import { TodayTab } from './screens/TodayTab';
import { WalletScreen } from './screens/WalletScreen';
import { WizardScreen } from './screens/WizardScreen';
import { useIOSViewport, useKeyboardOpen } from './hooks/useIOSViewport';
import { AppStateProvider, useAppState } from './state/AppStateContext';

type MainTab = 'TODAY' | 'HISTORY' | 'METRICS' | 'WALLET';

function MainShell() {
  useIOSViewport();
  const isKeyboardOpen = useKeyboardOpen();

  const {
    isLoading,
    tariffConfig,
    syncState,
    confirmPendingMerge,
    cancelPendingMerge,
    snackbarMessage,
    dismissSnackbar,
    flushDraft,
  } = useAppState();

  const [activeTab, setActiveTab] = useState<MainTab>('TODAY');
  const [showSettings, setShowSettings] = useState(false);

  if (isLoading) {
    return (
      <div className="h-[100dvh] w-full bg-[#F0F4F8] flex items-center justify-center pt-safe pb-safe">
        <div className="w-10 h-10 rounded-full border-4 border-[#102A43] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!tariffConfig.wizardCompleted) {
    return (
      <>
        <WizardScreen />
        {snackbarMessage && (
          <Snackbar message={snackbarMessage} onDismiss={dismissSnackbar} />
        )}
      </>
    );
  }

  if (showSettings) {
    return (
      <>
        <SettingsScreen onBack={() => setShowSettings(false)} />
        {snackbarMessage && (
          <Snackbar message={snackbarMessage} onDismiss={dismissSnackbar} />
        )}
      </>
    );
  }

  const switchTab = (next: MainTab) => {
    if (activeTab === 'TODAY' && next !== 'TODAY') {
      flushDraft();
    }
    if (next === 'WALLET' && activeTab !== 'WALLET') {
      trackWalletOpened();
    }
    setActiveTab(next);
  };

  const navItems: Array<{
    key: MainTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: 'TODAY', label: 'Hoy', icon: CalendarDays },
    { key: 'HISTORY', label: 'Historial', icon: History },
    { key: 'METRICS', label: 'Métricas', icon: BarChart3 },
    { key: 'WALLET', label: 'Billetera', icon: Wallet },
  ];

  return (
    <div className="h-[100dvh] w-full bg-[#F0F4F8] flex flex-col min-[700px]:flex-row overflow-hidden">
      {/* NavigationRail on >= 700px */}
      <aside className="hidden min-[700px]:flex flex-col w-24 bg-white border-r border-[#D9E2EC] py-6 px-2 items-center gap-3 shrink-0 h-full overflow-y-auto no-scrollbar pt-safe pb-safe">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => switchTab(item.key)}
              className={`w-full min-h-[44px] py-2.5 px-1 rounded-[14px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#E6EEF6] text-[#102A43]'
                  : 'text-[#486581] hover:bg-[#F0F4F8]'
              }`}
            >
              <Icon className={`w-5 h-5 ${active ? 'stroke-[2.4]' : 'stroke-[1.8]'}`} />
              <span className={`text-[11px] ${active ? 'font-bold' : 'font-medium'}`}>
                {item.label}
              </span>
            </button>
          );
        })}
      </aside>

      {/* Main content area */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <ControlPickersHeader
          onOpenSettings={() => {
            if (activeTab === 'TODAY') flushDraft();
            setShowSettings(true);
          }}
        />

        <main
          className={`flex-1 min-h-0 overflow-y-auto scroll-region no-scrollbar px-safe pt-1 ${
            isKeyboardOpen
              ? 'pb-[calc(1.5rem+var(--keyboard-height,0px))]'
              : 'pb-[calc(4.75rem+env(safe-area-inset-bottom,0px))] min-[700px]:pb-6'
          }`}
        >
          <div className="max-w-[640px] mx-auto">
            {activeTab === 'TODAY' && <TodayTab />}
            {activeTab === 'HISTORY' && <HistoryTab />}
            {activeTab === 'METRICS' && <MetricsTab />}
            {activeTab === 'WALLET' && <WalletScreen />}
          </div>
        </main>
      </div>

      {/* Bottom NavigationBar on < 700px — fixed to bottom edge, single safe-area padding, hidden while keyboard is open */}
      {!isKeyboardOpen && (
        <nav
          aria-label="Navegación principal"
          className="min-[700px]:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-[#D9E2EC] shadow-[0_-2px_10px_rgba(16,42,67,0.06)]"
          style={{
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            paddingLeft: 'env(safe-area-inset-left, 0px)',
            paddingRight: 'env(safe-area-inset-right, 0px)',
          }}
        >
          <div className="grid grid-cols-4 h-14 w-full max-w-[640px] mx-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => switchTab(item.key)}
                  className="w-full min-w-0 min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                >
                  <span
                    className={`px-4 py-1 rounded-full transition-colors ${
                      active ? 'bg-[#E6EEF6] text-[#102A43]' : 'text-[#486581]'
                    }`}
                  >
                    <Icon className={`w-5 h-5 ${active ? 'stroke-[2.4]' : 'stroke-[1.8]'}`} />
                  </span>
                  <span
                    className={`text-[11px] leading-none ${
                      active ? 'font-bold text-[#102A43]' : 'font-medium text-[#486581]'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Global Sync conflict dialog if triggered outside Settings */}
      {syncState.phase === 'AWAITING_CONFIRMATION' && syncState.pendingConflict && (
        <SyncConflictConfirmDialog
          summary={syncState.pendingConflict}
          onCancel={cancelPendingMerge}
          onConfirm={confirmPendingMerge}
        />
      )}

      {snackbarMessage && (
        <Snackbar message={snackbarMessage} onDismiss={dismissSnackbar} />
      )}
    </div>
  );
}

const Snackbar: React.FC<{ message: string; onDismiss: () => void }> = ({
  message,
  onDismiss,
}) => {
  const isKeyboardOpen = useKeyboardOpen();
  return (
    <div
      className={`fixed ${
        isKeyboardOpen
          ? 'bottom-[calc(1rem+var(--keyboard-height,0px))]'
          : 'bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] min-[700px]:bottom-6'
      } left-1/2 -translate-x-1/2 z-50 px-4 w-full max-w-[420px] pointer-events-none`}
    >
      <div className="pointer-events-auto bg-[#0B1F33] text-white text-[13px] font-medium pl-4 pr-1.5 py-2 rounded-[12px] shadow-lg flex items-center justify-between gap-2 min-h-[44px]">
        <span>{message}</span>
        <button
          type="button"
          aria-label="Cerrar aviso"
          onClick={onDismiss}
          className="w-11 h-11 flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer shrink-0 rounded-full"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export default function App() {
  const didTrackOpenRef = useRef(false);

  useEffect(() => {
    if (didTrackOpenRef.current) return;
    didTrackOpenRef.current = true;
    trackAppOpen();
  }, []);

  return (
    <ErrorBoundary>
      <AppStateProvider>
        <MainShell />
      </AppStateProvider>
    </ErrorBoundary>
  );
}
