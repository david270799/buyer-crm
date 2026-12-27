import { Check, ChevronRight, Download, HandCoins, Send } from "lucide-react";
import { useState } from "react";

import { useCargoDebt, usePayCargoDebt } from "../api/hooks";
import type { Order, Shipment } from "../api/types";
import { Thumb } from "../components/orders";
import { useShare } from "../components/ShareButton";
import { Confirm, ErrorState, Loading, Seg, Sheet, errorText, useToast } from "../components/ui";
import { date, krw, plural } from "../lib/format";
import { cargoDebtPicture, shipmentPicture } from "../lib/shareCard";

const shipmentsWord = (n: number) => `${n} ${plural(n, "отправка", "отправки", "отправок")}`;

/** «Долг карго» above the shipments: shown only while something is owed. */
export function CargoDebtBar() {
  const { data } = useCargoDebt();
  const [open, setOpen] = useState(false);
  if (!data?.items.length) return null;
  return (
    <>
      <button type="button" className="card debt-bar" onClick={() => setOpen(true)}>
        <HandCoins size={20} strokeWidth={1.8} />
        <span className="grow">
          <b>Долг карго</b>
          <span className="small muted">{shipmentsWord(data.items.length)}</span>
        </span>
        <b className="num">{krw(data.total_krw)}</b>
        <ChevronRight size={18} />
      </button>
      {open && (
        <Sheet title="Долг карго" onClose={() => setOpen(false)}>
          <DebtPanel onDone={() => setOpen(false)} />
        </Sheet>
      )}
    </>
  );
}

/** The paper plane on a shipment: its picture, or the debt to the cargo company. */
export function ShipmentShareButton({ shipment, orders }: { shipment: Shipment; orders: Order[] }) {
  const [open, setOpen] = useState(false);
  const [what, setWhat] = useState<"shipment" | "debt">("shipment");
  const share = useShare(() => shipmentPicture(shipment, orders), `${shipment.tracking_code ?? shipment.id}.png`);
  const run = (how: "send" | "download") => {
    setOpen(false);
    share.run(how);
  };
  return (
    <>
      <button type="button" className="btn small icon-only" onClick={() => setOpen(true)} disabled={share.busy} aria-label="Поделиться" title="Поделиться">
        <Send size={16} />
      </button>
      {open && (
        <Sheet title="Картинка" onClose={() => setOpen(false)}>
          <div className="stack" style={{ gap: 14 }}>
            <Seg
              label="Что показать"
              value={what}
              options={[
                { value: "shipment", label: "Эта отправка" },
                { value: "debt", label: "Долг карго" },
              ]}
              onChange={setWhat}
            />
            {what === "shipment" ? <PictureButtons onRun={run} /> : <DebtPanel onDone={() => setOpen(false)} />}
          </div>
        </Sheet>
      )}
      {share.ui}
    </>
  );
}

function PictureButtons({ onRun, disabled }: { onRun: (how: "send" | "download") => void; disabled?: boolean }) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      <button className="btn primary block" disabled={disabled} onClick={() => onRun("send")}>
        <Send size={18} /> Отправить в чат
      </button>
      <button className="btn block" disabled={disabled} onClick={() => onRun("download")}>
        <Download size={18} /> Скачать
      </button>
    </div>
  );
}

/** The same list as on the picture, the picture itself, and «Оплачено». */
function DebtPanel({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const { data, error, isLoading, refetch } = useCargoDebt();
  const pay = usePayCargoDebt();
  const [asking, setAsking] = useState(false);
  const items = data?.items ?? [];
  const share = useShare(() => cargoDebtPicture(items), "dolg-kargo.png");
  if (isLoading) return <Loading rows={2} />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  if (!items.length) return <div className="small muted">Долга перед карго нет. Галочка «В долг» — в форме отправки.</div>;
  const noAmount = items.filter((s) => !s.cargo_owed_krw).length;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row between">
        <span className="muted">Всего · {shipmentsWord(items.length)}</span>
        <b className="num" style={{ fontSize: 22 }}>
          {krw(data.total_krw)}
        </b>
      </div>
      <div className="list debt-list">
        {items.map((s) => (
          <div key={s.id} className="list-item" style={{ cursor: "default" }}>
            <Thumb src={s.thumbnail_url ?? s.photo_url} alt={s.tracking_code ?? s.id} />
            <div className="grow">
              <div className="title num">{s.tracking_code ?? `Отправка #${s.shipment_number}`}</div>
              <div className="tiny faint">{date(s.shipment_date ?? s.created_at)}</div>
            </div>
            <div className="amount">{s.cargo_owed_krw ? krw(s.cargo_owed_krw) : "без суммы"}</div>
          </div>
        ))}
      </div>
      {noAmount > 0 && (
        <div className="banner warning small">Без суммы: {shipmentsWord(noAmount)}. Впишите её в «Изменить» отправки.</div>
      )}
      <PictureButtons onRun={share.run} disabled={share.busy} />
      <button className="btn ghost block" onClick={() => setAsking(true)}>
        <Check size={18} /> Оплатил карго — закрыть долг
      </button>
      {share.ui}
      {asking && (
        <Confirm
          title="Долг карго оплачен?"
          text={`${shipmentsWord(items.length)} на ${krw(data.total_krw)}. Баланс клиента не изменится.`}
          confirmLabel="Да, оплачен"
          busy={pay.isPending}
          onClose={() => setAsking(false)}
          onConfirm={() =>
            pay.mutate(
              items.map((s) => s.id),
              {
                onSuccess: () => {
                  toast("Долг карго закрыт");
                  onDone();
                },
                onError: (e) => toast(errorText(e), "error"),
              },
            )
          }
        />
      )}
    </div>
  );
}
