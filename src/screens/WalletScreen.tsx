import React, { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Pencil,
  RefreshCw,
  Trash2,
  Wallet,
} from 'lucide-react';
import { DeleteConfirmDialog } from '../components/CommonDialogs';
import {
  WalletAdjustBalanceDialog,
  WalletEditMovementDialog,
  WalletIncomeDialog,
  WalletWithdrawDialog,
} from '../components/WalletDialogs';
import { formatClp } from '../domain/calculations';
import { formatDateTimeMillisEsCl } from '../domain/chileCalendar';
import { useAppState } from '../state/AppStateContext';
import type { WalletMovementEntity } from '../types/models';

export const WalletScreen: React.FC = () => {
  const {
    liveDate,
    walletSummary,
    addWalletIncome,
    withdrawFromWallet,
    adjustWalletBalance,
    updateWalletMovementAmount,
    deleteWalletMovement,
  } = useAppState();

  const [showIncomeModal, setShowIncomeModal] = useState(false);
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [editingMovement, setEditingMovement] = useState<WalletMovementEntity | null>(null);
  const [deletingItem, setDeletingItem] = useState<{
    movement: WalletMovementEntity;
    signedDeltaClp: number;
  } | null>(null);

  const count = walletSummary.items.length;
  const balanceColorClass =
    walletSummary.balanceClp > 0
      ? 'text-[#059669]'
      : walletSummary.balanceClp < 0
        ? 'text-[#DC2626]'
        : 'text-[#102A43]';

  return (
    <div className="space-y-3">
      {/* Hero Card */}
      <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
            BILLETERA
          </span>
          <Wallet className="w-4 h-4 text-[#486581]" />
        </div>

        <div className="rounded-[14px] bg-[#F0F4F8] border border-[#D9E2EC] p-4 space-y-1">
          <div className="text-[13px] font-semibold text-[#486581]">
            Saldo acumulado en Subale sin retirar
          </div>
          <div
            className={`font-display font-bold text-[32px] leading-[38px] tabular-nums ${balanceColorClass}`}
          >
            {formatClp(walletSummary.balanceClp)}
          </div>
          <div className="text-[12px] text-[#627D98] tabular-nums">
            Calculado desde {count} {count === 1 ? 'movimiento' : 'movimientos'}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setShowIncomeModal(true)}
            className="h-11 px-3 rounded-[12px] bg-[#102A43] text-white text-[13.5px] font-bold flex items-center justify-center gap-1.5 hover:bg-[#1B3B5A] cursor-pointer"
          >
            <ArrowDownLeft className="w-4 h-4" />
            Ingreso
          </button>

          <button
            type="button"
            onClick={() => setShowWithdrawModal(true)}
            className="h-11 px-3 rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] text-[#102A43] text-[13.5px] font-bold flex items-center justify-center gap-1.5 hover:bg-[#D9E2EC] cursor-pointer"
          >
            <ArrowUpRight className="w-4 h-4" />
            Retirar
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowAdjustModal(true)}
          className="w-full h-11 px-3 rounded-[12px] bg-white border border-[#D9E2EC] text-[#102A43] text-[13.5px] font-semibold flex items-center justify-center gap-1.5 hover:bg-[#F0F4F8] cursor-pointer"
        >
          <RefreshCw className="w-4 h-4 text-[#486581]" />
          Actualizar saldo
        </button>
      </section>

      {/* Movements History */}
      {count === 0 ? (
        <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-6 text-center shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-1.5">
          <div className="text-[15px] font-bold text-[#102A43]">Sin movimientos aún</div>
          <p className="text-[13px] text-[#627D98] max-w-[340px] mx-auto leading-[19px]">
            Usa Ingreso, Retirar o Actualizar saldo para llevar el control exacto de tu saldo en Subale.
          </p>
        </section>
      ) : (
        <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-2.5">
          <div className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
            HISTORIAL DE MOVIMIENTOS
          </div>

          <div className="divide-y divide-[#D9E2EC]">
            {walletSummary.items.map(({ movement, signedDeltaClp, balanceAfterClp }) => {
              const typeLabel =
                movement.type === 'INGRESO'
                  ? 'Ingreso'
                  : movement.type === 'RETIRO'
                    ? 'Retiro'
                    : 'Ajuste';

              const signedFormatted = `${signedDeltaClp > 0 ? '+' : ''}${formatClp(signedDeltaClp)}`;
              const deltaColor =
                signedDeltaClp > 0
                  ? 'text-[#059669]'
                  : signedDeltaClp < 0
                    ? 'text-[#DC2626]'
                    : 'text-[#102A43]';

              return (
                <div
                  key={movement.syncId}
                  className="py-3 flex items-start justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[14px] font-bold text-[#102A43]">
                        {typeLabel}
                      </span>
                      {movement.linkedPaymentSyncId && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-[8px] text-[11px] font-semibold bg-[#E6EEF6] text-[#102A43]">
                          Pago recibido
                        </span>
                      )}
                    </div>

                    <div className="text-[12px] text-[#627D98] tabular-nums">
                      {formatDateTimeMillisEsCl(movement.timestampMillis)}
                    </div>

                    {movement.type === 'RETIRO' && (
                      <div className="text-[12px] text-[#486581] tabular-nums">
                        Recibido: <strong className="text-[#102A43]">{formatClp(movement.netAmountClp)}</strong>
                        {movement.discountClp > 0
                          ? ` · Descuento: ${formatClp(movement.discountClp)}`
                          : ' · Sin descuento'}
                      </div>
                    )}

                    <div className="text-[12px] text-[#627D98] tabular-nums">
                      Saldo tras mov.: <span className="font-semibold text-[#486581]">{formatClp(balanceAfterClp)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0 -mr-1.5">
                    <span
                      className={`font-display font-bold text-[15px] tabular-nums mr-1 ${deltaColor}`}
                    >
                      {signedFormatted}
                    </span>
                    <button
                      type="button"
                      aria-label={`Editar ${typeLabel.toLowerCase()}`}
                      onClick={() => setEditingMovement(movement)}
                      className="w-11 h-11 rounded-full hover:bg-[#F0F4F8] flex items-center justify-center text-[#486581] cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar ${typeLabel.toLowerCase()}`}
                      onClick={() => setDeletingItem({ movement, signedDeltaClp })}
                      className="w-11 h-11 rounded-full hover:bg-[#FEE2E2] flex items-center justify-center text-[#DC2626] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Dialogs */}
      {showIncomeModal && (
        <WalletIncomeDialog
          liveDateIso={liveDate}
          onClose={() => setShowIncomeModal(false)}
          onConfirm={addWalletIncome}
        />
      )}

      {showWithdrawModal && (
        <WalletWithdrawDialog
          availableBalanceClp={walletSummary.balanceClp}
          onClose={() => setShowWithdrawModal(false)}
          onConfirm={withdrawFromWallet}
        />
      )}

      {showAdjustModal && (
        <WalletAdjustBalanceDialog
          currentBalanceClp={walletSummary.balanceClp}
          onClose={() => setShowAdjustModal(false)}
          onConfirm={(targetBalanceClp) => adjustWalletBalance(targetBalanceClp)}
        />
      )}

      {editingMovement && (
        <WalletEditMovementDialog
          movement={editingMovement}
          onClose={() => setEditingMovement(null)}
          onSave={(newAmountClp) =>
            updateWalletMovementAmount(editingMovement, newAmountClp)
          }
        />
      )}

      {deletingItem && (
        <DeleteConfirmDialog
          title="Eliminar movimiento"
          message={`¿Eliminar este ${
            deletingItem.movement.type === 'INGRESO'
              ? 'ingreso'
              : deletingItem.movement.type === 'RETIRO'
                ? 'retiro'
                : 'ajuste'
          } de ${
            deletingItem.signedDeltaClp > 0 ? '+' : ''
          }${formatClp(deletingItem.signedDeltaClp)}? El saldo de la billetera se recalculará automáticamente.`}
          onClose={() => setDeletingItem(null)}
          onConfirm={() => deleteWalletMovement(deletingItem.movement)}
        />
      )}
    </div>
  );
};
