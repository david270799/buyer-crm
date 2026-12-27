import { Ban, Camera, CheckCheck, Copy, ExternalLink, type LucideIcon, Pencil, Repeat, ShoppingBag, Sparkles, Trash2, Truck, Warehouse } from "lucide-react";
import { ArrivalPanel, ArrivalSheet } from "./ArrivalPanel";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useBulkStatus } from "../api/hooks";
import type { Order, OrderStatus, Recognition } from "../api/types";
import { errorText, MoreMenu, useToast } from "../components/ui";
import { date, krw } from "../lib/format";
import { bulkSummary, BuySheet, CancelConfirm, DeleteConfirm, DuplicateConfirm, EditOrderSheet, RebuySheet, ShipmentSheet } from "./sheets";

type Dialog = "buy" | "cancel" | "edit" | "ship" | "rebuy" | "delete" | "copy" | "arrival" | null;

function shopName(url: string | null | undefined): string {
  if (!url) return "без ссылки";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** t.me link to the client's message in a supergroup, when the order came from one. */
function telegramLink(order: Order): string | null {
  const chat = order.source_chat_id ? String(order.source_chat_id) : "";
  if (!chat.startsWith("-100") || !order.source_message_id) return null;
  return `https://t.me/c/${chat.slice(4)}/${order.source_message_id}`;
}

function RecognitionInfo({ recognition, link }: { recognition: Recognition; link: string | null }) {
  const percent = recognition.confidence !== null ? Math.round(recognition.confidence * 100) : null;
  let text: string;
  if (!recognition.engine) text = `Без распознавания: ${recognition.error ?? "Gemini не подключён"}`;
  else if (recognition.recognized) text = `Распознано Gemini${percent !== null ? ` · уверенность ${percent}%` : ""}`;
  else text = "Gemini не уверен — впишите бренд и модель вручную";
  return (
    <div className="row small muted" style={{ gap: 8, alignItems: "flex-start" }}>
      <Sparkles size={16} style={{ flex: "none", marginTop: 1 }} />
      <div className="grow">
        {text}
        {recognition.category ? ` · ${recognition.category}` : ""}
        {link && (
          <>
            {" · "}
            <a href={link} target="_blank" rel="noopener noreferrer" className="link">
              сообщение в Telegram <ExternalLink size={12} style={{ verticalAlign: -1 }} />
            </a>
          </>
        )}
      </div>
    </div>
  );
}

type Action = { label: string; icon: LucideIcon; onClick: () => void; danger?: boolean };

/** What can be done with the order now, and the dialogs. Shared by the card on a
 * wide screen and the bar on a phone, so both always offer the same. */
export function useOrderActions(order: Order) {
  const toast = useToast();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog>(null);
  const setStatus = useBulkStatus();
  const move = (status: OrderStatus) =>
    setStatus.mutate(
      { order_ids: [order.id], status },
      { onSuccess: (r) => toast(bulkSummary(r)), onError: (e) => toast(errorText(e), "error") },
    );
  const status = order.status;
  const beforeShipping = (status === "bought" || status === "warehouse") && !order.shipment_id;
  const shipped = status === "cargo" || status === "delivered";
  const close = () => setDialog(null);

  const buy: Action | null = status === "new" ? { label: "Выкупить", icon: ShoppingBag, onClick: () => setDialog("buy") } : null;
  const toWarehouse: Action | null = status === "bought" ? { label: "На склад", icon: Warehouse, onClick: () => move("warehouse") } : null;
  const ship: Action | null = beforeShipping ? { label: "В отправку", icon: Truck, onClick: () => setDialog("ship") } : null;
  const delivered: Action | null = status === "cargo" ? { label: "Доставлен", icon: CheckCheck, onClick: () => move("delivered") } : null;
  const rebuy: Action | null =
    beforeShipping && (order.charged_amount_krw ?? 0) > 0 ? { label: "Перезаказ", icon: Repeat, onClick: () => setDialog("rebuy") } : null;
  const cancel: Action | null =
    status && status !== "cancelled"
      ? { label: shipped ? "Возврат" : "Отменить заказ", icon: Ban, onClick: () => setDialog("cancel"), danger: true }
      : null;
  const arrived: Action | null = status === "bought" ? { label: "Пришло на склад", icon: Warehouse, onClick: () => setDialog("arrival") } : null;
  const newPhoto: Action | null =
    status === "warehouse" ? { label: "Новое фото со склада", icon: Camera, onClick: () => setDialog("arrival") } : null;
  const edit: Action = { label: "Изменить", icon: Pencil, onClick: () => setDialog("edit") };
  const copy: Action = { label: "Копия заказа", icon: Copy, onClick: () => setDialog("copy") };
  const remove: Action = { label: "Удалить заказ", icon: Trash2, onClick: () => setDialog("delete"), danger: true };

  const dialogs = (
    <>
      {dialog === "buy" && <BuySheet order={order} onClose={close} />}
      {dialog === "cancel" && <CancelConfirm order={order} onClose={close} />}
      {dialog === "rebuy" && <RebuySheet order={order} onClose={close} />}
      {dialog === "edit" && <EditOrderSheet order={order} onClose={close} />}
      {dialog === "copy" && <DuplicateConfirm order={order} onClose={close} />}
      {dialog === "arrival" && (
        <ArrivalSheet
          order={order}
          onClose={close}
          onNoPhoto={
            status === "bought"
              ? () => {
                  close();
                  move("warehouse");
                }
              : undefined
          }
        />
      )}
      {dialog === "delete" && <DeleteConfirm ids={[order.id]} onClose={close} onDone={() => navigate("/orders", { replace: true })} />}
      {dialog === "ship" && <ShipmentSheet ids={[order.id]} onClose={close} onDone={close} />}
    </>
  );
  return { busy: setStatus.isPending, buy, toWarehouse, ship, delivered, rebuy, cancel, arrived, newPhoto, edit, copy, remove, dialogs };
}

/** The purchases of an order bought again elsewhere. */
export function PurchaseList({ order }: { order: Order }) {
  const purchases = order.purchases ?? [];
  if (purchases.length < 2) return null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="small muted">Закупки ({purchases.length})</div>
      <ol className="purchases">
        {purchases.map((p, i) => (
          <li key={i} className={p.replaced_at ? "replaced" : ""}>
            <div className="row between">
              <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                {p.shop ?? shopName(p.source_url)}
              </span>
              <span className="num">{krw(p.purchase_price)}</span>
            </div>
            <div className="tiny faint num">
              {date(p.bought_at)} · клиенту {krw(p.client_price)} ·{" "}
              {p.replaced_at ? "заменена" : "текущая"}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ShopLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="link">
      {shopName(url)} <ExternalLink size={12} style={{ verticalAlign: -1 }} />
    </a>
  );
}

export function RecognitionNote({ order }: { order: Order }) {
  return order.recognition ? <RecognitionInfo recognition={order.recognition} link={telegramLink(order)} /> : null;
}

export function OrderAdminPanel({ order }: { order: Order }) {
  const act = useOrderActions(order);
  const button = (a: Action | null, className = "") =>
    a && (
      <button className={`btn ${className}`} onClick={a.onClick} disabled={act.busy}>
        <a.icon size={16} /> {a.label}
      </button>
    );
  const profit = order.profit ?? null;
  return (
    <>
      <div className="card pad stack">
        <div className="row between">
          <h3>Для администратора</h3>
          <div className="row" style={{ gap: 4 }}>
            <button className="btn small ghost" onClick={act.edit.onClick}>
              <Pencil size={14} /> Изменить
            </button>
            {/* Rare actions (the owner, 22.10.2026): out of the main row. */}
            <MoreMenu
              label="Ещё действия с заказом"
              items={[act.copy, act.remove]}
            />
          </div>
        </div>
        <dl className="kv">
          <dt>Закупка</dt>
          <dd>{krw(order.purchase_price)}</dd>
          <dt>Цена клиенту</dt>
          <dd>{krw(order.client_price)}</dd>
          <dt>Прибыль</dt>
          <dd className={profit !== null && profit < 0 ? "negative" : ""}>{krw(profit)}</dd>
          <dt>Списано с баланса</dt>
          <dd>{krw(order.charged_amount_krw ?? 0)}</dd>
          {order.shop && (
            <>
              <dt>Магазин</dt>
              <dd>{order.shop}</dd>
            </>
          )}
          {order.source_url && (
            <>
              <dt>Ссылка</dt>
              <dd style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                <ShopLink url={order.source_url} />
              </dd>
            </>
          )}
        </dl>
        <ArrivalPanel order={order} />
        <RecognitionNote order={order} />
        <PurchaseList order={order} />
        {order.internal_comment && (
          <div className="banner info small">
            <div>🔒 {order.internal_comment}</div>
          </div>
        )}
        <div className="row wrap" style={{ gap: 8 }}>
          {button(act.buy, "primary")}
          {button(act.toWarehouse)}
          {button(act.ship)}
          {button(act.delivered)}
          {button(act.rebuy)}
          {button(act.cancel, "danger")}
        </div>
      </div>
      {act.dialogs}
    </>
  );
}
