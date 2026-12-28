import { MessageCircle } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import type { WATemplate } from '../../master-data/data';
import type { TechnicianOrder } from './visitModel';
import { handleWhatsApp } from './visitUi';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/app/components/ui/dropdown-menu';

export function VisitContact({
  order,
  templates,
  checkShiftActive,
}: {
  order: TechnicianOrder;
  templates: WATemplate[];
  checkShiftActive?: () => boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={
            checkShiftActive
              ? 'flex items-center gap-2.5 text-sm text-slate-600 hover:bg-green-50 w-full p-1 -ml-1 rounded-lg transition-colors group text-left'
              : 'flex items-center gap-2 text-sm text-slate-600'
          }
          onClick={(e) => {
            if (checkShiftActive && !checkShiftActive()) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
        >
          <div className="w-5 flex justify-center">
            <MessageCircle className="w-4 h-4 text-green-600" aria-label="WhatsApp" />
          </div>
          <span className="font-medium group-hover:text-green-700 transition-colors">
            {order.customerPhone || '-'}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[280px] bg-white dark:bg-slate-800 z-50 shadow-xl border-slate-200 dark:border-slate-700"
      >
        <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800">
          <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Pilih Template</h4>
        </div>
        <TemplateItems templates={templates} order={order} />
        <div className="p-2 border-t border-slate-100 dark:border-slate-700">
          <Button
            variant="outline"
            size="sm"
            className="w-full text-xs h-8 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
            onClick={(e) => {
              e.stopPropagation();
              handleWhatsApp(order);
            }}
          >
            Chat Kosong (Tanpa Template)
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Radix mounts this subtree only while the menu is open. Avoid expanding
// every message for every visit when the schedule first appears.
function TemplateItems({ templates, order }: { templates: WATemplate[]; order: TechnicianOrder }) {
  return (
    <div className="max-h-[250px] overflow-y-auto py-1 custom-scrollbar">
      {templates.length === 0 && (
        <div className="px-3 py-2 text-xs text-slate-400 text-center">Belum ada template teknisi</div>
      )}
      {templates.map((t) => (
        <DropdownMenuItem
          key={t.id}
          onClick={(e) => {
            e.stopPropagation();
            handleWhatsApp(order, t);
          }}
          className="flex flex-col items-start px-3 py-2 cursor-pointer focus:bg-slate-50 dark:focus:bg-slate-700 mx-1 rounded my-0.5"
        >
          <span className="font-medium text-xs text-slate-900 dark:text-slate-200 mb-0.5">{t.title}</span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 line-clamp-1 w-full text-left">
            {t.message.replace(/\[Nama\]/g, order.customerName || '')}
          </span>
        </DropdownMenuItem>
      ))}
    </div>
  );
}
