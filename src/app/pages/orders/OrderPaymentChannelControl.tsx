import { Check, ChevronDown, QrCode } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu';
import { cn } from '../../components/ui/utils';
import {
  ORDER_PAYMENT_CHANNEL_LABELS,
  type OrderPaymentChannel,
} from './orderPaymentChannel';

const CHANNEL_STYLES: Record<OrderPaymentChannel, string> = {
  bank_transfer: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
  qris: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/30 dark:text-emerald-300',
  cash: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-300',
};

interface OrderPaymentChannelControlProps {
  channel: OrderPaymentChannel;
  canEdit: boolean;
  canViewQris?: boolean;
  disabled?: boolean;
  onChange: (channel: OrderPaymentChannel) => void | Promise<void>;
  onViewQris?: () => void;
}

const controlClassName =
  'inline-flex h-7 w-[116px] max-w-full shrink-0 items-center rounded-md border px-2.5 text-[10px] font-semibold leading-none whitespace-nowrap';

export function OrderPaymentChannelControl({
  channel,
  canEdit,
  canViewQris = false,
  disabled = false,
  onChange,
  onViewQris,
}: OrderPaymentChannelControlProps) {
  const label = ORDER_PAYMENT_CHANNEL_LABELS[channel];

  if (!canEdit) {
    if (channel === 'qris' && canViewQris && onViewQris) {
      return (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onViewQris();
          }}
          className={cn(
            controlClassName,
            'justify-center gap-1.5 transition-colors hover:border-emerald-300 hover:bg-emerald-100',
            CHANNEL_STYLES[channel],
          )}
          title="Lihat gambar QRIS"
        >
          <QrCode className="h-3.5 w-3.5 shrink-0" />
          <span>{label}</span>
        </button>
      );
    }

    return (
      <span className={cn(controlClassName, 'justify-center', CHANNEL_STYLES[channel])}>
        {label}
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          onClick={(event) => event.stopPropagation()}
          className={cn(
            controlClassName,
            'justify-between gap-2 text-left transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/30 disabled:cursor-wait disabled:opacity-60 dark:hover:border-blue-700 dark:hover:bg-blue-950/30',
            CHANNEL_STYLES[channel],
          )}
          aria-label={`Ubah metode pembayaran, saat ini ${label}`}
        >
          <span>{label}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="center"
        className="min-w-[180px] border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-800"
      >
        {channel === 'qris' && canViewQris && onViewQris && (
          <>
            <DropdownMenuItem
              onSelect={onViewQris}
              className="cursor-pointer gap-2 rounded-sm px-3 py-2 text-sm"
            >
              <QrCode className="h-4 w-4" />
              Lihat QRIS
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}

        {(['bank_transfer', 'qris', 'cash'] as OrderPaymentChannel[]).map((option) => (
          <DropdownMenuItem
            key={option}
            disabled={disabled}
            onSelect={() => void onChange(option)}
            className="cursor-pointer rounded-sm px-3 py-2 text-sm"
          >
            <span className={cn('flex-1', channel === option && 'font-medium')}>
              {ORDER_PAYMENT_CHANNEL_LABELS[option]}
            </span>
            {channel === option && <Check className="h-4 w-4 text-blue-600" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
