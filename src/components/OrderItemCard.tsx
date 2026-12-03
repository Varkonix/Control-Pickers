import React from 'react';
import { Pencil, X } from 'lucide-react';
import { formatClp } from '../domain/calculations';
import { formatChileTime12h } from '../domain/chileCalendar';
import type { OrderEntity } from '../types/models';

export const OrderItemCard: React.FC<{
  order: OrderEntity;
  indexNumber: number;
  onEdit: (order: OrderEntity) => void;
  onDelete: (order: OrderEntity) => void;
}> = ({ order, indexNumber, onEdit, onDelete }) => {
  const isAmberAccent =
    order.isHolidayOrWeekend || order.shift === 'PM' || order.shift === 'FULL';

  return (
    <div className="bg-white border border-[#D9E2EC] rounded-[18px] shadow-[0_1px_2px_rgba(16,42,67,0.04)] overflow-hidden flex items-stretch">
      {/* 5px vertical accent bar */}
      <div
        className={`w-[5px] shrink-0 ${isAmberAccent ? 'bg-[#F59E0B]' : 'bg-[#102A43]'}`}
        aria-hidden="true"
      />

      <div className="flex-1 min-w-0 px-3.5 py-3 flex items-center justify-between gap-2.5">
        {/* Left block */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold text-[#102A43]">
              Pedido #{indexNumber}
            </span>
            {order.shift && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FEF3C7] text-[#B45309] border border-[#F59E0B]/40">
                {order.shift}
              </span>
            )}
          </div>

          <p className="text-[12.5px] text-[#486581] mt-0.5 tabular-nums truncate">
            {order.orderCode ? `Orden ${order.orderCode} · ` : ''}
            {order.skuCount} SKUs · {formatChileTime12h(order.timestampMillis)}
          </p>

          {order.note && (
            <p className="text-[12px] text-[#627D98] mt-0.5 truncate">
              Nota: {order.note}
            </p>
          )}
        </div>

        {/* Center-right amounts */}
        <div className="text-right shrink-0 tabular-nums">
          <div className="text-[11.5px] font-medium text-[#627D98]">
            Bruto {formatClp(order.grossClp)}
          </div>
          <div className="font-display font-bold text-[15.5px] text-[#059669]">
            {formatClp(order.estimatedNetClp)}
          </div>
        </div>

        {/* Right circular action buttons (44px touch target around 36px circle) */}
        <div className="flex items-center shrink-0 -mr-1">
          <button
            type="button"
            onClick={() => onEdit(order)}
            aria-label={`Editar pedido #${indexNumber}`}
            className="w-11 h-11 flex items-center justify-center rounded-full cursor-pointer group"
          >
            <span className="w-9 h-9 rounded-full bg-[#FEF3C7] text-[#B45309] group-hover:bg-[#FDE68A] group-active:scale-95 transition-all flex items-center justify-center">
              <Pencil className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onDelete(order)}
            aria-label={`Eliminar pedido #${indexNumber}`}
            className="w-11 h-11 flex items-center justify-center rounded-full cursor-pointer group -ml-1"
          >
            <span className="w-9 h-9 rounded-full bg-[#FEE2E2] text-[#DC2626] group-hover:bg-[#FECACA] group-active:scale-95 transition-all flex items-center justify-center">
              <X className="w-4 h-4" />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
