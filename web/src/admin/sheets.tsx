import { Camera, CheckCheck, History, Loader2, Plus, Sparkles, Split, Undo2, X } from "lucide-react";
import { CategoryPicker } from "../shared/CategoryPicker";
import { ShopPicker } from "./ShopPicker";
import { type ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  recognizePhoto,
  uploadImage,
  useBulkStatus,
  useBulkUpdate,
  useBulkDiscount,
  useBuy,
  useCancel,
  useCreateShipment,
  useDeleteOrders,
  useDeletePreview,
  useMoney,
  useOrders,
  useOverview,
  useRebuy,
  useSettings,
  useUpdateOrder,
  useUpdateShipment,
  useSplitShipment,
  useDuplicateOrder,
  useSimilarOrders,
  recognizeLink,
} from "../api/hooks";
import type { BulkResult, Category, LinkImport, Order, OrderStatus, PhotoRecognition, Shipment } from "../api/types";
import { Thumb } from "../components/orders";
import { Checkbox, Confirm, errorText, Field, MoneyInput, Sheet, Switch, useToast } from "../components/ui";
import { STATUS_LABEL, krw, sizeText, todayKey, usdNote, withUsdNote } from "../lib/format";

// --- helpers ------------------------------------------------------------------

export function useBalance(): number | null {
  return useOverview().data?.balance.krw ?? null;
}

function BalancePreview({ delta, label }: { delta: number; label: string }) {
  const balance = useBalance();
  if (!delta) return null;
  return (
    <div className="banner info" style={{ marginTop: 14 }}>
      <div className="stack" style={{ gap: 4 }}>
        <div>
          {label}: <b className="num">{krw(delta, true)}</b>
        </div>
        {balance !== null && (
          <div className="small num">
            Баланс: {krw(balance)} → <b>{krw(balance + delta)}</b>
          </div>
        )}
      </div>
    </div>
  );
}

export function bulkSummary(result: BulkResult, done = "Обновлено"): string {
  const lines: string[] = [];
  if (result.updated.length) lines.push(`${done}: ${result.updated.join(", ")}`);
  if (result.unchanged.length) lines.push(`Без изменений: ${result.unchanged.join(", ")}`);
  if (result.not_found.length) lines.push(`Не найдено: ${result.not_found.join(", ")}`);
  for (const s of result.skipped) lines.push(`${s.order_id}: ${s.reason}`);
  return lines.join("\n") || "Нечего обновлять";
}

// --- photo upload -----------------------------------------------------------------

export interface PhotoValue {
  photo_url: string | null;
  thumbnail_url: string | null;
}

/** Fields Gemini is sure about, for filling a form; empty strings are left out. */
export function recognizedFields(r: PhotoRecognition): {
  brand?: string;
  model?: string;
  size?: string;
  size_kr?: string;
  category?: Category;
} {
  const fields: { brand?: string; model?: string; size?: string; size_kr?: string; category?: Category } = {};
  if (r.brand) fields.brand = r.brand;
  if (r.model) fields.model = r.model;
  if (r.size) fields.size = r.size;
  if (r.size_kr) fields.size_kr = r.size_kr;
  if (r.category_code) fields.category = r.category_code;
  return fields;
}

function recognitionToast(r: PhotoRecognition): string {
  if (r.not_a_product) return "Gemini: на фото не товар — впишите данные вручную";
  if (!r.recognized) return "Gemini не уверен — впишите бренд и модель вручную";
  const name = [r.brand, r.model].filter(Boolean).join(" ");
  return `Gemini: ${name}${r.size ? ` · размер ${r.size}` : ""}`;
}

/** Small AI button next to the order name: Gemini reads the uploaded photo and
 * fills brand, model and size in the form (nothing is saved by itself). */
export function AiFillButton({
  photoUrl,
  onRecognized,
}: {
  photoUrl: string | null;
  onRecognized: (r: PhotoRecognition) => void;
}) {
  const settings = useSettings();
  const toast = useToast();
  const [reading, setReading] = useState(false);
  if (!settings.data?.recognition_enabled) return null;
  const run = async () => {
    if (!photoUrl) {
      toast("Сначала добавьте фото", "error");
      return;
    }
    setReading(true);
    try {
      const result = await recognizePhoto(photoUrl);
      onRecognized(result);
      toast(recognitionToast(result), result.recognized ? undefined : "error");
    } catch (error) {
      toast(errorText(error), "error");
    } finally {
      setReading(false);
    }
  };
  return (
    <button
      type="button"
      className="btn ai-fill"
      onClick={run}
      disabled={reading}
      title="Заполнить по фото (Gemini)"
      aria-label="Заполнить по фото (Gemini)"
    >
      {reading ? <Loader2 className="spin" size={14} /> : <Sparkles size={14} />}
    </button>
  );
}

/** A button that opens the photo picker. The file input itself lies, invisible,
 * over the whole button, so the finger taps the input directly: Telegram on
 * Android ignored a <label> around a hidden input (28.10.2026) and froze on a
 * script calling input.click() (the owner, 11.12.2026: «галерею даже не
 * открывает, всё зависает»). A direct tap is what every browser allows. */
export function PhotoPick({
  className,
  label,
  disabled,
  multiple,
  onFiles,
  children,
}: {
  className: string;
  label?: string;
  disabled?: boolean;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode;
}) {
  return (
    <span className={`photo-pick ${className} ${disabled ? "is-disabled" : ""}`}>
      {children}
      <input
        type="file"
        accept="image/*"
        multiple={multiple}
        disabled={disabled}
        aria-label={label ?? (typeof children === "string" ? children : "Добавить фото")}
        className="photo-pick-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </span>
  );
}

export function PhotoInput({ value, onChange }: { value: PhotoValue; onChange: (v: PhotoValue) => void }) {
  const settings = useSettings();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const enabled = settings.data?.uploads_enabled ?? true;
  return (
    <div className="upload">
      <div className="preview">
        {busy ? (
          <Loader2 className="spin" size={20} />
        ) : value.thumbnail_url || value.photo_url ? (
          <img src={value.thumbnail_url ?? value.photo_url ?? ""} alt="Фото" />
        ) : (
          <Camera size={20} />
        )}
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <PhotoPick
          className="btn small"
          disabled={!enabled || busy}
          onFiles={async ([file]) => {
            setBusy(true);
            try {
              onChange(await uploadImage(file));
            } catch (error) {
              toast(errorText(error), "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Загружаем…" : value.photo_url ? "Заменить фото" : "Добавить фото"}
        </PhotoPick>
        <div className="tiny faint">
          {enabled ? "Сожмём до WebP, пропорции сохранятся" : "Хранилище фото не настроено"}
        </div>
      </div>
    </div>
  );
}

/** Photos of a shipment, also for shipments saved with a single photo. */
export function shipmentPhotos(shipment: Shipment): PhotoValue[] {
  if (shipment.photos?.length) return shipment.photos;
  return shipment.photo_url ? [{ photo_url: shipment.photo_url, thumbnail_url: shipment.thumbnail_url }] : [];
}

function photoList(photos: PhotoValue[]): { photo_url: string; thumbnail_url: string | null }[] {
  return photos.filter((p) => p.photo_url).map((p) => ({ photo_url: p.photo_url!, thumbnail_url: p.thumbnail_url }));
}

const MAX_SHIPMENT_PHOTOS = 10;

/** Several photos: small tiles with a remove button, and "+" to add more. */
export function PhotosInput({ value, onChange }: { value: PhotoValue[]; onChange: (v: PhotoValue[]) => void }) {
  const settings = useSettings();
  const toast = useToast();
  const [busy, setBusy] = useState(0);
  const enabled = settings.data?.uploads_enabled ?? true;
  const room = MAX_SHIPMENT_PHOTOS - value.length;
  return (
    <div className="photo-tiles">
      {value.map((photo, index) => (
        <div key={`${photo.photo_url}-${index}`} className="photo-tile">
          <img src={photo.thumbnail_url ?? photo.photo_url ?? ""} alt={`Фото ${index + 1}`} />
          <button
            type="button"
            className="remove"
            aria-label="Убрать фото"
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            <X size={12} />
          </button>
        </div>
      ))}
      {Array.from({ length: busy }, (_, i) => (
        <div key={`busy-${i}`} className="photo-tile add">
          <Loader2 className="spin" size={18} />
        </div>
      ))}
      {room > busy && (
        <PhotoPick
          className={`photo-tile add ${enabled ? "" : "disabled"}`}
          label="Добавить фото"
          disabled={!enabled}
          multiple
          onFiles={async (picked) => {
            const files = picked.slice(0, room - busy);
            setBusy((n) => n + files.length);
            const added: PhotoValue[] = [];
            for (const file of files) {
              try {
                added.push(await uploadImage(file));
              } catch (error) {
                toast(errorText(error), "error");
              } finally {
                setBusy((n) => n - 1);
              }
            }
            if (added.length) onChange([...value, ...added]);
          }}
        >
          <Plus size={18} />
        </PhotoPick>
      )}
    </div>
  );
}

// --- buy / cancel ---------------------------------------------------------------------

export function BuySheet({ order, onClose }: { order: Order; onClose: () => void }) {
  const toast = useToast();
  const buy = useBuy(order.id);
  const [purchase, setPurchase] = useState<number | null>(order.purchase_price ?? null);
  const [price, setPrice] = useState<number | null>(order.client_price || null);
  const [shop, setShop] = useState<string | null>(order.shop ?? null);
  const valid = purchase !== null && purchase >= 0 && price !== null && price > 0;
  const profit = valid ? price - purchase : null;
  return (
    <Sheet
      title={`Выкуп ${order.id}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={!valid || buy.isPending}
            onClick={() =>
              buy.mutate(
                { purchase_price: purchase!, client_price: price!, shop },
                {
                  onSuccess: (r) => {
                    toast(r.already_done ? "Уже выкуплен с этими ценами — повторного списания нет" : `Выкуплен. Списано ${krw(price)}`);
                    onClose();
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            {buy.isPending ? "Подождите…" : `Выкупить${valid ? ` · ${krw(price)}` : ""}`}
          </button>
        </>
      }
    >
      <div className="form-grid two">
        <Field label="Закупка">
          <MoneyInput value={purchase} onChange={setPurchase} autoFocus />
        </Field>
        <Field label="Цена для клиента">
          <MoneyInput value={price} onChange={setPrice} />
        </Field>
        <div className="full">
          <Field label="Магазин" hint="Видите только вы" group>
            <ShopPicker value={shop} onChange={setShop} />
          </Field>
        </div>
      </div>
      {profit !== null && (
        <div className={`small num ${profit < 0 ? "negative" : "muted"}`} style={{ marginTop: 10 }}>
          Прибыль: {krw(profit)}
          {profit < 0 ? " — отрицательная, проверьте цены" : ""}
        </div>
      )}
      {valid && <BalancePreview delta={-price} label="Будет списано с баланса" />}
    </Sheet>
  );
}

export function RebuySheet({ order, onClose }: { order: Order; onClose: () => void }) {
  const toast = useToast();
  const rebuy = useRebuy(order.id);
  const [purchase, setPurchase] = useState<number | null>(null);
  const [price, setPrice] = useState<number | null>(order.client_price ?? null);
  const [link, setLink] = useState(order.source_url ?? "");
  const [shop, setShop] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const charged = order.charged_amount_krw ?? 0;
  const valid = purchase !== null && purchase >= 0 && price !== null && price > 0;
  const delta = valid ? price - charged : 0; // extra to charge (+) or to refund (−)
  const profit = valid ? price - purchase : null;
  return (
    <Sheet
      title={`Перезаказ ${order.id}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={!valid || rebuy.isPending}
            onClick={() =>
              rebuy.mutate(
                {
                  purchase_price: purchase!,
                  client_price: price!,
                  source_url: link.trim() || null,
                  ...(shop ? { shop } : {}),
                  reason: reason.trim() || null,
                },
                {
                  onSuccess: (r) => {
                    toast(
                      r.already_done
                        ? "Ничего не изменилось — данные те же"
                        : r.change
                          ? `Перезаказан. Баланс: ${krw(r.change.amount_krw, true)}`
                          : "Перезаказан. Цена для клиента та же",
                    );
                    onClose();
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            {rebuy.isPending ? "Подождите…" : "Перезаказать"}
          </button>
        </>
      }
    >
      <div className="small muted" style={{ marginBottom: 12 }}>
        Магазин отменил заказ, и вы выкупили товар в другом месте. Сейчас: закупка{" "}
        {krw(order.purchase_price)}, клиенту {krw(order.client_price)}.
      </div>
      <div className="form-grid two">
        <Field label="Новая закупка">
          <MoneyInput value={purchase} onChange={setPurchase} autoFocus />
        </Field>
        <Field label="Цена для клиента">
          <MoneyInput value={price} onChange={setPrice} />
        </Field>
        <div className="full">
          <Field label="Новый магазин" hint="Видите только вы" group>
            <ShopPicker value={shop} onChange={setShop} />
          </Field>
        </div>
        <div className="full">
          <Field label="Ссылка на новый магазин" hint="Видите только вы">
            <input className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
          </Field>
        </div>
        <div className="full">
          <Field label="Причина" hint="Клиент увидит её в истории заказа и в уведомлении">
            <textarea
              className="textarea"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="напр. Магазин отменил заказ: товара нет в наличии"
            />
          </Field>
        </div>
      </div>
      {profit !== null && (
        <div className={`small num ${profit < 0 ? "negative" : "muted"}`} style={{ marginTop: 10 }}>
          Прибыль: {krw(profit)}
        </div>
      )}
      {valid && delta === 0 && (
        <div className="small" style={{ marginTop: 10 }}>
          Цена для клиента не меняется — баланс не изменится.
        </div>
      )}
      {valid && delta !== 0 && (
        <BalancePreview delta={-delta} label={delta > 0 ? "Доплата с баланса" : "Возврат разницы"} />
      )}
    </Sheet>
  );
}

export function CancelConfirm({ order, onClose }: { order: Order; onClose: () => void }) {
  const toast = useToast();
  const cancel = useCancel(order.id);
  const refund = order.charged_amount_krw ?? 0;
  const shipped = order.status === "cargo" || order.status === "delivered";
  return (
    <Confirm
      title={shipped ? `Возврат ${order.id}?` : `Отменить ${order.id}?`}
      confirmLabel={refund ? `${shipped ? "Возврат" : "Отменить"} и вернуть ${krw(refund)}` : "Отменить заказ"}
      danger
      busy={cancel.isPending}
      onClose={onClose}
      onConfirm={() =>
        cancel.mutate(undefined, {
          onSuccess: (r) => {
            toast(r.already_done ? "Заказ уже был отменён" : r.refunded_krw ? `Отменён. Возврат ${krw(r.refunded_krw)}` : "Заказ отменён");
            onClose();
          },
          onError: (e) => toast(errorText(e), "error"),
        })
      }
    >
      <div className="muted small">
        Статус станет «Отменён». Отменить отмену нельзя.
        {shipped && " Товар вернули: клиенту вернётся цена заказа, доставка не возвращается."}
      </div>
      {refund > 0 ? (
        <BalancePreview delta={refund} label="Вернётся на баланс" />
      ) : (
        <div className="small" style={{ marginTop: 10 }}>
          Списаний по заказу не было — баланс не изменится.
        </div>
      )}
    </Confirm>
  );
}

/** Delete orders everywhere, after showing exactly what will happen (from the server). */
export function DeleteConfirm({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const preview = useDeletePreview(ids);
  const remove = useDeleteOrders();
  const orders = preview.data?.orders ?? [];
  const refund = preview.data?.refund_krw ?? 0;
  const single = ids.length === 1;
  return (
    <Confirm
      title={single ? `Удалить ${ids[0]}?` : `Удалить заказы: ${ids.length} шт.?`}
      confirmLabel={orders.length ? `Удалить${single ? "" : ` (${orders.length})`}` : "Удалить"}
      danger
      busy={remove.isPending || preview.isLoading || !orders.length}
      onClose={onClose}
      onConfirm={() =>
        // mutateAsync, not mutate(..., callbacks): the refreshed order page
        // unmounts this dialog on 404, and per-call callbacks would then be lost.
        remove.mutateAsync(orders.map((o) => o.id)).then(
          (r) => {
            const lines = [`Удалено: ${r.deleted.join(", ")}`];
            if (r.refunded_krw) lines.push(`Возврат ${krw(r.refunded_krw)}`);
            for (const s of r.skipped) lines.push(`${s.order_id}: ${s.reason}`);
            if (r.next_order_id) lines.push(`Следующий заказ: ${r.next_order_id}`);
            toast(lines.join("\n"));
            onDone();
          },
          (e) => toast(errorText(e), "error"),
        )
      }
    >
      {preview.isLoading ? (
        <div className="muted small">Проверяю заказы…</div>
      ) : preview.error ? (
        <div className="banner negative small">{errorText(preview.error)}</div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          <div className="muted small">
            Заказ исчезнет у клиента, из списков и истории, фото удалятся. Вернуть нельзя. В журнале действий
            запись останется.
          </div>
          {!single && orders.length > 0 && (
            <div className="small">{orders.map((o) => o.id).join(", ")}</div>
          )}
          {preview.data?.skipped.map((s) => (
            <div key={s.order_id} className="small">
              ⏭ {s.order_id}: {s.reason}
            </div>
          ))}
          {preview.data?.not_found.length ? (
            <div className="small">Не найдено: {preview.data.not_found.join(", ")}</div>
          ) : null}
          {refund > 0 ? (
            <BalancePreview delta={refund} label="Вернётся на баланс" />
          ) : orders.length ? (
            <div className="small">Списаний нет — баланс не изменится.</div>
          ) : (
            <div className="small">Удалять нечего.</div>
          )}
        </div>
      )}
    </Confirm>
  );
}

// --- bulk -------------------------------------------------------------------------------

const BULK_STATUSES: { status: OrderStatus; hint: string }[] = [
  { status: "warehouse", hint: "Товар пришёл на склад" },
  { status: "cargo", hint: "Только для заказов, уже входящих в отправку" },
  { status: "delivered", hint: "Клиент получил товар" },
];

export function BulkStatusSheet({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const mutation = useBulkStatus();
  const [status, setStatus] = useState<OrderStatus>("warehouse");
  return (
    <Sheet
      title={`Статус: ${ids.length} шт.`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={mutation.isPending}
            onClick={() =>
              mutation.mutate(
                { order_ids: ids, status },
                {
                  onSuccess: (r) => {
                    toast(bulkSummary(r));
                    onDone();
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            Применить
          </button>
        </>
      }
    >
      <div className="stack">
        {BULK_STATUSES.map((option) => (
          <button
            key={option.status}
            className={`card pad row choice ${status === option.status ? "selected" : ""}`}
            style={{ textAlign: "left" }}
            aria-pressed={status === option.status}
            onClick={() => setStatus(option.status)}
          >
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{STATUS_LABEL[option.status]}</div>
              <div className="small muted">{option.hint}</div>
            </div>
            {status === option.status && <CheckCheck size={18} />}
          </button>
        ))}
        <div className="tiny faint">
          «Выкуплен» и «Отменён» ставятся отдельными действиями, потому что двигают деньги.
        </div>
      </div>
    </Sheet>
  );
}

export function CommentSheet({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const mutation = useBulkUpdate();
  const [internal, setInternal] = useState(false);
  const [text, setText] = useState("");
  return (
    <Sheet
      title={`Комментарий: ${ids.length} шт.`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={mutation.isPending}
            onClick={() =>
              mutation.mutate(
                { order_ids: ids, [internal ? "internal_comment" : "client_comment"]: text.trim() || null },
                {
                  onSuccess: (r) => {
                    toast(bulkSummary(r));
                    onDone();
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            Сохранить
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="chips" style={{ margin: 0, padding: 0 }}>
          <button className={`chip ${!internal ? "active" : ""}`} onClick={() => setInternal(false)}>
            Для клиента
          </button>
          <button className={`chip ${internal ? "active" : ""}`} onClick={() => setInternal(true)}>
            Внутренний
          </button>
        </div>
        <textarea
          className="textarea"
          placeholder={internal ? "Видит только администратор" : "Например: поставка задерживается на 2 дня"}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="tiny faint">
          {internal ? "Клиент этот комментарий не увидит." : "Клиент увидит комментарий в карточке заказа."} Пустое
          поле удалит комментарий.
        </div>
      </div>
    </Sheet>
  );
}

export function AttentionSheet({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const mutation = useBulkUpdate();
  const apply = (value: boolean) =>
    mutation.mutate(
      { order_ids: ids, attention_required: value },
      {
        onSuccess: (r) => {
          toast(bulkSummary(r));
          onDone();
        },
        onError: (e) => toast(errorText(e), "error"),
      },
    );
  return (
    <Sheet title={`Внимание: ${ids.length} шт.`} onClose={onClose}>
      <div className="stack">
        <div className="small muted">Отмеченные заказы выделяются у клиента значком «Требуется внимание».</div>
        <button className="btn primary block" disabled={mutation.isPending} onClick={() => apply(true)}>
          Отметить
        </button>
        <button className="btn block" disabled={mutation.isPending} onClick={() => apply(false)}>
          Снять отметку
        </button>
      </div>
    </Sheet>
  );
}

// --- shipments ------------------------------------------------------------------------

interface ShipmentFormValue {
  tracking_code: string;
  box_number: string;
  weight_kg: string;
  shipping_cost_krw: number | null;
  shipment_date: string;
  comment: string;
  photos: PhotoValue[];
  watch_count: number;
  /** «В долг»: the cargo company is paid later. */
  cargo_credit: boolean;
  /** null — the same as the shipping cost. */
  cargo_debt_krw: number | null;
}

const WATCH_PRICE_USD = 15; // $10 → $15 (the owner, 28.11.2026)

/** Watches in the parcel: − n +, priced in $ at the rate (owner, 12.10). */
function WatchesField({ count, onChange, rate, price }: { count: number; onChange: (n: number) => void; rate: number | null; price: number }) {
  const usd = count * price;
  return (
    <div className="full field">
      <span>
        Часы ⌚ <span className="tiny faint">· доставка ${price} за штуку</span>
      </span>
      <div className="row" style={{ gap: 10, alignItems: "center" }}>
        <button type="button" className="btn icon-only" disabled={count <= 0} onClick={() => onChange(count - 1)} aria-label="Меньше часов">
          −
        </button>
        <b className="num" style={{ fontSize: 22, minWidth: 28, textAlign: "center" }}>
          {count}
        </b>
        <button type="button" className="btn icon-only" disabled={count >= 50} onClick={() => onChange(count + 1)} aria-label="Больше часов">
          +
        </button>
        <div className="grow" style={{ textAlign: "right" }}>
          {count > 0 &&
            (rate ? (
              <>
                <div className="num" style={{ fontWeight: 600 }}>
                  ${usd} = {krw(Math.round(usd * rate))}
                </div>
                <div className="tiny faint num">по курсу 1 $ = {rate.toLocaleString("en-US")} ₩</div>
              </>
            ) : (
              <div className="small" style={{ color: "var(--negative)" }}>
                Задайте курс $ в «Настройках»
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

/** What the balance will see: shipping and watches as two lines, then the total. */
function ShipmentChargeSummary({ shipping, watches, watchCount }: { shipping: number; watches: number; watchCount: number }) {
  const balance = useBalance();
  if (!shipping && !watches) return null;
  const total = shipping + watches;
  const line = (label: string, delta: number) => (
    <div className="row between">
      <span>{label}</span>
      <b className="num">{krw(delta, true)}</b>
    </div>
  );
  return (
    <div className="card pad stack" style={{ gap: 6, marginTop: 14 }}>
      <div className="small muted">Баланс клиента:</div>
      {shipping ? line(shipping < 0 ? "Доставка" : "Возврат за доставку", shipping) : null}
      {watches ? line(watches < 0 ? `Доставка часов (${watchCount} шт.)` : "Возврат за часы", watches) : null}
      <div className="divider" />
      <div className="row between">
        <b>Итого</b>
        <b className="num" style={{ color: total < 0 ? "var(--negative)" : "var(--positive)" }}>
          {krw(total, true)}
        </b>
      </div>
      {balance !== null && (
        <div className="small num muted">
          Баланс: {krw(balance)} → <b>{krw(balance + total)}</b>
        </div>
      )}
    </div>
  );
}

function ShipmentFields({
  value,
  onChange,
  rate,
  watchPrice = WATCH_PRICE_USD,
}: {
  value: ShipmentFormValue;
  onChange: (v: ShipmentFormValue) => void;
  rate: number | null;
  watchPrice?: number;
}) {
  const set = <K extends keyof ShipmentFormValue>(key: K, v: ShipmentFormValue[K]) => onChange({ ...value, [key]: v });
  return (
    <div className="form-grid two">
      <Field label="Трек-номер">
        <input className="input" value={value.tracking_code} onChange={(e) => set("tracking_code", e.target.value.toUpperCase())} placeholder="напр. TRACK123" />
      </Field>
      <Field label="Номер коробки">
        <input className="input" value={value.box_number} onChange={(e) => set("box_number", e.target.value)} placeholder="напр. B-18" />
      </Field>
      <Field label="Вес, кг">
        <input className="input num" inputMode="decimal" value={value.weight_kg} onChange={(e) => set("weight_kg", e.target.value.replace(",", "."))} placeholder="напр. 12.5" />
      </Field>
      <Field label="Стоимость доставки" hint="Спишется с баланса клиента">
        <MoneyInput value={value.shipping_cost_krw} onChange={(v) => set("shipping_cost_krw", v)} />
      </Field>
      <WatchesField count={value.watch_count} onChange={(n) => set("watch_count", n)} rate={rate} price={watchPrice} />
      <div className="full stack debt-field" style={{ gap: 10 }}>
        <Switch
          label="В долг"
          hint="Карго отправил за свой счёт. Клиент не видит"
          checked={value.cargo_credit}
          onChange={(on) => set("cargo_credit", on)}
        />
        {value.cargo_credit && (
          <Field
            label="Сумма долга карго"
            hint={value.watch_count ? "Пусто — как стоимость доставки, без часов" : "Пусто — как стоимость доставки"}
          >
            <MoneyInput
              value={value.cargo_debt_krw}
              onChange={(v) => set("cargo_debt_krw", v)}
              placeholder={value.shipping_cost_krw ? value.shipping_cost_krw.toLocaleString("en-US") : undefined}
            />
          </Field>
        )}
      </div>
      <Field label="Дата отправки">
        <input className="input" type="date" value={value.shipment_date} onChange={(e) => set("shipment_date", e.target.value)} />
      </Field>
      <div className="full field">
        <span>Фото отправки</span>
        <PhotosInput value={value.photos} onChange={(photos) => set("photos", photos)} />
      </div>
      <div className="full">
        <Field label="Комментарий">
          <textarea className="textarea" value={value.comment} onChange={(e) => set("comment", e.target.value)} placeholder="Видит клиент" />
        </Field>
      </div>
    </div>
  );
}

function parseWeight(text: string): number | null | "invalid" {
  if (!text.trim()) return null;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : "invalid";
}

/** Same rule as the server: before shipping, with a price, not cancelled. */
function discountable(o: Order): boolean {
  return (o.status === "new" || o.status === "bought" || o.status === "warehouse") && !o.shipment_id && (o.client_price ?? 0) > 0;
}

/** "Скидка" for the selected orders: a percent off the client price. Paid orders get
 * the difference back on the balance (a "Скидка N%" line the client sees). */
export function DiscountSheet({ orders, onClose, onDone }: { orders: Order[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const mutation = useBulkDiscount();
  const [text, setText] = useState("");
  const [key] = useState(() => crypto.getRandomValues(new Uint32Array(3)).join("-"));
  const percent = Number(text.replace(",", "."));
  const valid = text.trim() !== "" && percent > 0 && percent < 100 && /^\d+([.,]\d{1,2})?$/.test(text.trim());
  const eligible = orders.filter(discountable);
  const others = orders.filter((o) => !discountable(o));
  const rows = eligible.map((o) => {
    const cut = valid ? Math.round(((o.client_price ?? 0) * percent) / 100) : 0;
    return { order: o, cut, price: (o.client_price ?? 0) - cut, refund: Math.min(cut, o.charged_amount_krw ?? 0) };
  });
  const refund = rows.reduce((sum, r) => sum + r.refund, 0);
  return (
    <Sheet
      title={`Скидка: ${orders.length} шт.`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={!valid || !eligible.length || mutation.isPending}
            onClick={() =>
              mutation.mutate(
                { order_ids: eligible.map((o) => o.id), percent, idempotency_key: key },
                {
                  onSuccess: (r) => {
                    const lines = [`Скидка ${percent}%: ${r.updated.map((u) => u.order_id).join(", ") || "—"}`];
                    if (r.refunded_krw) lines.push(`Вернулось на баланс: ${krw(r.refunded_krw)}`);
                    for (const s of r.skipped) lines.push(`${s.order_id}: ${s.reason}`);
                    toast(lines.join("\n"));
                    onDone();
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            {mutation.isPending ? "Применяем…" : "Применить скидку"}
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="Скидка, %" hint="Цена для клиента уменьшится на этот процент (без округления)">
          <input
            className="input num"
            inputMode="decimal"
            autoFocus
            placeholder="10"
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ""))}
          />
        </Field>
        {valid && rows.length > 0 && (
          <div className="list">
            {rows.map((r) => (
              <div key={r.order.id} className="list-item" style={{ cursor: "default" }}>
                <div className="grow">
                  <div className="title">
                    {r.order.id} · {[r.order.brand, r.order.model].filter(Boolean).join(" ") || "Без названия"}
                  </div>
                  <div className="small muted num">
                    {krw(r.order.client_price)} → <b>{krw(r.price)}</b>
                  </div>
                </div>
                <div className="amount small">−{krw(r.cut)}</div>
              </div>
            ))}
          </div>
        )}
        {valid && refund > 0 && <BalancePreview delta={refund} label="Вернётся на баланс (уже оплаченные)" />}
        {others.length > 0 && (
          <div className="small muted">
            Без скидки (отправлены, отменены или без цены): {others.map((o) => o.id).join(", ")}
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** "Доставлена" on a shipment page: every order of the shipment → delivered. */
/** Admin only: undo «Доставлено» (the client may have tapped it by mistake). No money moves. */
function ShipmentUndeliverButton({ orders }: { orders: Order[] }) {
  const toast = useToast();
  const setStatus = useBulkStatus();
  const [confirming, setConfirming] = useState(false);
  const delivered = orders.filter((o) => o.status === "delivered");
  if (!delivered.length) return null;
  return (
    <>
      <button className="btn small" onClick={() => setConfirming(true)}>
        <Undo2 size={14} /> В пути
      </button>
      {confirming && (
        <Confirm
          title="Вернуть «В пути»?"
          confirmLabel="Вернуть «Отправлен»"
          busy={setStatus.isPending}
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            setStatus.mutate(
              { order_ids: delivered.map((o) => o.id), status: "cargo" },
              {
                onSuccess: (r) => {
                  toast(bulkSummary(r, "Снова «Отправлен»"));
                  setConfirming(false);
                },
                onError: (e) => toast(errorText(e), "error"),
              },
            )
          }
          text={`Отметка «Доставлено» снимается (например, клиент нажал по ошибке). Снова «Отправлен»: ${delivered.map((o) => o.id).join(", ")}. Деньги не меняются.`}
        />
      )}
    </>
  );
}

export function ShipmentDeliveredButton({ orders }: { orders: Order[] }) {
  const toast = useToast();
  const setStatus = useBulkStatus();
  const [confirming, setConfirming] = useState(false);
  const pending = orders.filter((o) => o.status !== "delivered" && o.status !== "cancelled");
  if (!orders.length) return null;
  if (!pending.length) return <ShipmentUndeliverButton orders={orders} />;
  return (
    <>
      <button className="btn small primary" onClick={() => setConfirming(true)}>
        <CheckCheck size={14} /> Доставлена
      </button>
      {confirming && (
        <Confirm
          title="Отметить отправку доставленной?"
          confirmLabel={`Доставлено: ${pending.length}`}
          busy={setStatus.isPending}
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            setStatus.mutate(
              { order_ids: pending.map((o) => o.id), status: "delivered" },
              {
                onSuccess: (r) => {
                  toast(bulkSummary(r, "Доставлены"));
                  setConfirming(false);
                },
                onError: (e) => toast(errorText(e), "error"),
              },
            )
          }
          text={`Станут «Доставлен»: ${pending.map((o) => o.id).join(", ")}. Деньги не двигаются; клиент увидит смену статуса, на фото в канале появится реакция.`}
        />
      )}
    </>
  );
}

/** "+" on the shipments page: pick orders that can be sent, then the usual form. */
export function NewShipmentFlow({ onClose }: { onClose: () => void }) {
  const orders = useOrders({ sort: "newest", limit: 200 });
  const [picked, setPicked] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const candidates = (orders.data?.items ?? []).filter(
    (o) => (o.status === "bought" || o.status === "warehouse") && !o.shipment_id,
  );
  const toggle = (id: string) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  if (ready) return <ShipmentSheet ids={picked} onClose={() => setReady(false)} onDone={onClose} />;
  return (
    <Sheet
      title="Новая отправка: заказы"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" disabled={!picked.length} onClick={() => setReady(true)}>
            Далее{picked.length ? ` (${picked.length})` : ""}
          </button>
        </>
      }
    >
      {orders.isLoading ? (
        <div className="muted small">Загрузка…</div>
      ) : !candidates.length ? (
        <div className="muted small">Нет заказов для отправки: нужны выкупленные или на складе, ещё не отправленные.</div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row between small">
            <span className="muted">Выкуплены или на складе</span>
            <button
              className="btn small ghost"
              onClick={() => setPicked(picked.length === candidates.length ? [] : candidates.map((o) => o.id))}
            >
              {picked.length === candidates.length ? "Снять все" : "Выбрать все"}
            </button>
          </div>
          <div className="list">
            {candidates.map((o) => (
              <div key={o.id} className="list-item" onClick={() => toggle(o.id)}>
                <Checkbox checked={picked.includes(o.id)} onChange={() => toggle(o.id)} label={`Выбрать ${o.id}`} />
                <Thumb src={o.thumbnail_url ?? o.photo_url} alt={o.id} />
                <div className="grow">
                  <div className="title">
                    {o.id} · {[o.brand, o.model].filter(Boolean).join(" ") || "Без названия"}
                  </div>
                  <div className="small muted">
                    {o.status_label ?? ""}
                    {sizeText(o) ? ` · размер ${sizeText(o)}` : ""}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}

export function ShipmentSheet({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const create = useCreateShipment();
  const [form, setForm] = useState<ShipmentFormValue>({
    tracking_code: "",
    box_number: "",
    weight_kg: "",
    shipping_cost_krw: null,
    shipment_date: todayKey(),
    comment: "",
    photos: [],
    watch_count: 0,
    cargo_credit: false,
    cargo_debt_krw: null,
  });
  const weight = parseWeight(form.weight_kg);
  const rate = useSettings().data?.krw_per_usd ?? null;
  const watchCost = rate ? Math.round(form.watch_count * WATCH_PRICE_USD * rate) : 0;
  const noRate = form.watch_count > 0 && !rate;
  return (
    <Sheet
      title="Новая отправка"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={create.isPending || weight === "invalid" || noRate}
            onClick={() =>
              create.mutate(
                {
                  order_ids: ids,
                  tracking_code: form.tracking_code.trim() || null,
                  box_number: form.box_number.trim() || null,
                  weight_kg: weight === "invalid" ? null : weight,
                  shipping_cost_krw: form.shipping_cost_krw,
                  shipment_date: form.shipment_date || null,
                  comment: form.comment.trim() || null,
                  photos: photoList(form.photos),
                  watch_count: form.watch_count,
                  // Only when ticked: adding orders to an old shipment keeps its own mark.
                  ...(form.cargo_credit ? { cargo_credit: true, cargo_debt_krw: form.cargo_debt_krw } : {}),
                },
                {
                  onSuccess: (r) => {
                    if (!r.shipment) {
                      toast(bulkSummary({ updated: [], unchanged: [], not_found: r.not_found, skipped: r.skipped }), "error");
                      return;
                    }
                    const head = r.created ? `Отправка #${r.shipment.shipment_number} создана` : `Добавлено в отправку #${r.shipment.shipment_number}`;
                    toast([head, bulkSummary({ updated: r.added, unchanged: r.already_in_shipment, not_found: r.not_found, skipped: r.skipped }, "Отправлены")].join("\n"));
                    onDone();
                    navigate(`/shipments/${r.shipment.id}`);
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            {create.isPending ? "Подождите…" : "Создать отправку"}
          </button>
        </>
      }
    >
      <div className="small muted" style={{ marginBottom: 12 }}>
        Заказы: {ids.join(", ")}. Их статус станет «Отправлен».
      </div>
      <ShipmentFields value={form} onChange={setForm} rate={rate} />
      <ShipmentChargeSummary shipping={-(form.shipping_cost_krw ?? 0)} watches={-watchCost} watchCount={form.watch_count} />
    </Sheet>
  );
}

export function ShipmentEditSheet({ shipment, onClose }: { shipment: Shipment; onClose: () => void }) {
  const toast = useToast();
  const update = useUpdateShipment(shipment.id);
  const [form, setForm] = useState<ShipmentFormValue>({
    tracking_code: shipment.tracking_code ?? "",
    box_number: shipment.box_number ?? "",
    weight_kg: shipment.weight_kg ? String(shipment.weight_kg) : "",
    shipping_cost_krw: shipment.shipping_cost_krw,
    shipment_date: toSeoulDay(shipment.shipment_date),
    comment: shipment.comment ?? "",
    photos: shipmentPhotos(shipment),
    watch_count: shipment.watch_count ?? 0,
    cargo_credit: Boolean(shipment.cargo_owed),
    cargo_debt_krw: shipment.cargo_owed ? (shipment.cargo_debt_krw ?? null) : null,
  });
  const weight = parseWeight(form.weight_kg);
  const charged = shipment.shipping_charged_krw ?? 0;
  const delta = -((form.shipping_cost_krw ?? 0) - charged);
  // Watches keep the rate fixed when they were first charged.
  const currentRate = useSettings().data?.krw_per_usd ?? null;
  const rate = shipment.watch_krw_per_usd ?? currentRate;
  // A shipment whose watches were charged keeps its price; otherwise the current one.
  const watchPrice = shipment.watch_charged_krw ? (shipment.watch_price_usd ?? WATCH_PRICE_USD) : WATCH_PRICE_USD;
  const watchCost = rate ? Math.round(form.watch_count * watchPrice * rate) : 0;
  const watchDelta = form.watch_count === (shipment.watch_count ?? 0) ? 0 : -(watchCost - (shipment.watch_charged_krw ?? 0));
  const noRate = form.watch_count > 0 && !rate;
  return (
    <Sheet
      title="Изменить отправку"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={update.isPending || weight === "invalid" || noRate}
            onClick={() =>
              update.mutate(
                {
                  tracking_code: form.tracking_code.trim() || null,
                  box_number: form.box_number.trim() || null,
                  weight_kg: weight === "invalid" ? null : weight,
                  shipping_cost_krw: form.shipping_cost_krw,
                  shipment_date: form.shipment_date || null,
                  comment: form.comment.trim() || null,
                  photos: photoList(form.photos),
                  watch_count: form.watch_count,
                  // Only a change: a debt already paid must not come back by itself.
                  ...(form.cargo_credit !== Boolean(shipment.cargo_owed) ? { cargo_credit: form.cargo_credit } : {}),
                  ...(form.cargo_credit ? { cargo_debt_krw: form.cargo_debt_krw } : {}),
                },
                {
                  onSuccess: (r) => {
                    const moved = (r.change?.amount_krw ?? 0) + (r.watch_change?.amount_krw ?? 0);
                    toast(r.change || r.watch_change ? `Сохранено. Баланс: ${krw(moved, true)}` : "Сохранено");
                    onClose();
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            Сохранить
          </button>
        </>
      }
    >
      <ShipmentFields value={form} onChange={setForm} rate={rate} watchPrice={watchPrice} />
      <ShipmentChargeSummary shipping={delta} watches={watchDelta} watchCount={form.watch_count} />
    </Sheet>
  );
}

function toSeoulDay(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
}

// --- order edit ------------------------------------------------------------------------

/** Undo a mis-tap on the status: "На складе" → "Выкуплен", "Доставлен" → "Отправлен".
 * No money moves: both statuses of each pair are already paid. */
function StatusRollback({ order, onDone }: { order: Order; onDone: () => void }) {
  const toast = useToast();
  const setStatus = useBulkStatus();
  const target: OrderStatus | null =
    order.status === "warehouse" && (order.charged_amount_krw ?? 0) > 0
      ? "bought"
      : order.status === "delivered" && order.shipment_id
        ? "cargo"
        : null;
  if (!target) return null;
  return (
    <div className="banner info row between" style={{ marginBottom: 14, gap: 10 }}>
      <div className="small">
        Статус: <b>{order.status_label}</b>
      </div>
      <button
        type="button"
        className="btn small"
        disabled={setStatus.isPending}
        onClick={() =>
          setStatus.mutate(
            { order_ids: [order.id], status: target },
            {
              onSuccess: (r) => {
                toast(r.updated.length ? `Статус возвращён: «${STATUS_LABEL[target]}»` : bulkSummary(r), r.updated.length ? undefined : "error");
                if (r.updated.length) onDone();
              },
              onError: (e) => toast(errorText(e), "error"),
            },
          )
        }
      >
        <Undo2 size={14} /> Вернуть «{STATUS_LABEL[target]}»
      </button>
    </div>
  );
}

export function EditOrderSheet({ order, onClose }: { order: Order; onClose: () => void }) {
  const toast = useToast();
  const update = useUpdateOrder(order.id);
  const editablePrices = order.status === "new" && !order.charged_amount_krw;
  const [form, setForm] = useState({
    brand: order.brand ?? "",
    model: order.model ?? "",
    size: order.size ?? "",
    size_kr: order.size_kr ?? "",
    source_url: order.source_url ?? "",
    shop: order.shop ?? null,
    category: (order.category ?? null) as Category | null,
    client_comment: order.client_comment ?? "",
    internal_comment: order.internal_comment ?? "",
    attention_required: order.attention_required,
    purchase_price: order.purchase_price ?? null,
    client_price: order.client_price ?? null,
    photo: { photo_url: order.photo_url, thumbnail_url: order.thumbnail_url } as PhotoValue,
  });
  // Functional update: the photo arrives after an upload, when `form` of the
  // click is already stale (fields typed meanwhile, or the photo itself, were lost).
  const set = <K extends keyof typeof form>(key: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: v }));
  const text = (v: string) => v.trim() || null;
  return (
    <Sheet
      title={`Изменить ${order.id}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={update.isPending}
            onClick={() =>
              update.mutate(
                {
                  brand: text(form.brand),
                  model: text(form.model),
                  size: text(form.size),
                  size_kr: text(form.size_kr),
                  source_url: text(form.source_url),
                  shop: form.shop,
                  category: form.category,
                  client_comment: text(form.client_comment),
                  internal_comment: text(form.internal_comment),
                  attention_required: form.attention_required,
                  photo_url: form.photo.photo_url,
                  thumbnail_url: form.photo.thumbnail_url,
                  ...(editablePrices ? { purchase_price: form.purchase_price, client_price: form.client_price } : {}),
                },
                {
                  onSuccess: () => {
                    toast("Сохранено");
                    onClose();
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            Сохранить
          </button>
        </>
      }
    >
      <StatusRollback order={order} onDone={onClose} />
      <div className="form-grid two">
        <div className="full field">
          <span>Фото</span>
          <PhotoInput value={form.photo} onChange={(photo) => set("photo", photo)} />
        </div>
        <div className="field">
          <span className="field-head">
            Бренд
            <AiFillButton
              photoUrl={form.photo.photo_url}
              onRecognized={(r) => setForm((f) => ({ ...f, ...recognizedFields(r) }))}
            />
          </span>
          <input className="input" aria-label="Бренд" value={form.brand} onChange={(e) => set("brand", e.target.value)} />
        </div>
        <Field label="Модель">
          <input className="input" value={form.model} onChange={(e) => set("model", e.target.value)} />
        </Field>
        <Field label="Размер">
          <input className="input" value={form.size} onChange={(e) => set("size", e.target.value)} />
        </Field>
        <Field label="Корейский размер" hint="Если есть: 265, 95, 100">
          <input className="input" value={form.size_kr} onChange={(e) => set("size_kr", e.target.value)} />
        </Field>
        <Field label="Ссылка" hint="Видите только вы">
          <input className="input" value={form.source_url} onChange={(e) => set("source_url", e.target.value)} placeholder="https://" />
        </Field>
        <div className="full">
          <Field label="Категория" group>
            <CategoryPicker value={form.category} onChange={(category) => set("category", category)} />
          </Field>
        </div>
        <div className="full">
          <Field label="Магазин" hint="Видите только вы" group>
            <ShopPicker value={form.shop} onChange={(shop) => set("shop", shop)} />
          </Field>
        </div>
        <LinkFill
          url={form.source_url}
          orderId={order.id}
          onBrandModel={(brand, model) =>
            setForm((f) => ({ ...f, brand: brand ?? f.brand, model: model ?? f.model }))
          }
          onPhoto={(photo) => setForm((f) => ({ ...f, photo }))}
          onCategory={(category) => setForm((f) => ({ ...f, category }))}
          onDetails={(o) =>
            // An empty field of the earlier order keeps what this one has.
            setForm((f) => ({
              ...f,
              size: o.size || f.size,
              size_kr: o.size_kr || f.size_kr,
              source_url: o.source_url || f.source_url,
              shop: o.shop || f.shop,
              // Prices only while this order can still change them (before «Выкуп»).
              ...(editablePrices
                ? { purchase_price: o.purchase_price ?? f.purchase_price, client_price: o.client_price ?? f.client_price }
                : {}),
            }))
          }
        />
        {editablePrices && (
          <>
            <Field label="Закупка (черновик)">
              <MoneyInput value={form.purchase_price} onChange={(v) => set("purchase_price", v)} />
            </Field>
            <Field label="Цена клиенту (черновик)" hint="Деньги спишутся только при выкупе">
              <MoneyInput value={form.client_price} onChange={(v) => set("client_price", v)} />
            </Field>
          </>
        )}
        <div className="full">
          <Field label="Комментарий для клиента">
            <textarea className="textarea" value={form.client_comment} onChange={(e) => set("client_comment", e.target.value)} />
          </Field>
        </div>
        <div className="full">
          <Field label="Внутренний комментарий" hint="Клиент не видит">
            <textarea className="textarea" value={form.internal_comment} onChange={(e) => set("internal_comment", e.target.value)} />
          </Field>
        </div>
        <div className="full card pad">
          <Switch
            checked={form.attention_required}
            onChange={(v) => set("attention_required", v)}
            label="Требует внимания"
            hint="Заказ выделится у клиента"
          />
        </div>
      </div>
    </Sheet>
  );
}

// --- money ----------------------------------------------------------------------------------

export function MoneySheet({ kind, onClose }: { kind: "deposit" | "adjust"; onClose: () => void }) {
  const toast = useToast();
  const mutation = useMoney(kind);
  const [amount, setAmount] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  // Typed in dollars → «$100 · 1 $ = 1,350 ₩» goes into the comment (owner, 26.10.2026).
  const [usd, setUsd] = useState<{ dollars: number; rate: number } | null>(null);
  const fullComment = withUsdNote(comment, kind === "adjust" ? null : usd);
  const [confirming, setConfirming] = useState(false);
  // One key per opened form: a double tap or a retry cannot post twice.
  const [key] = useState(() => crypto.getRandomValues(new Uint32Array(3)).join("-"));
  const adjust = kind === "adjust";
  const valid = amount !== null && amount !== 0 && (adjust || amount > 0) && (!adjust || comment.trim().length > 0);
  const submit = () =>
    mutation.mutate(
      { amount_krw: amount!, comment: fullComment || null, idempotency_key: key },
      {
        onSuccess: (r) => {
          toast(r.already_done ? "Операция уже была проведена" : `${adjust ? "Корректировка" : "Пополнение"}: ${krw(amount, true)}`);
          onClose();
        },
        onError: (e) => toast(errorText(e), "error"),
      },
    );
  if (confirming && valid) {
    return (
      <Confirm
        title={adjust ? "Провести корректировку?" : "Пополнить баланс?"}
        confirmLabel={`Подтвердить ${krw(amount, true)}`}
        busy={mutation.isPending}
        onClose={() => setConfirming(false)}
        onConfirm={submit}
      >
        {fullComment && <div className="small muted">«{fullComment}»</div>}
        <BalancePreview delta={amount!} label={adjust ? "Корректировка" : "Пополнение"} />
      </Confirm>
    );
  }
  return (
    <Sheet
      title={adjust ? "Корректировка баланса" : "Пополнение баланса"}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" disabled={!valid} onClick={() => setConfirming(true)}>
            Продолжить
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label={adjust ? "Сумма (минус — списание)" : "Сумма"}>
          <MoneyInput value={amount} onChange={setAmount} allowNegative={adjust} autoFocus placeholder={adjust ? "-15,000" : "5,000,000"} usd={!adjust} onUsd={(dollars, rate) => setUsd(dollars !== null && rate ? { dollars, rate } : null)} />
        </Field>
        <Field label={adjust ? "Причина (обязательно)" : "Комментарий"} hint="Клиент увидит комментарий в истории баланса">
          <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder={adjust ? "Комиссия банка" : "Перевод 26.09"} />
        </Field>
        {!adjust && usd && <div className="tiny muted">В комментарий добавится: {usdNote(usd.dollars, usd.rate)}</div>}
      </div>
    </Sheet>
  );
}

/** The cargo sent part of a shipment separately: chosen orders → a new shipment. */
export function ShipmentSplitButton({ shipment, orders }: { shipment: Shipment; orders: Order[] }) {
  const [open, setOpen] = useState(false);
  if (orders.length < 2) return null;
  return (
    <>
      <button className="btn small" onClick={() => setOpen(true)}>
        <Split size={14} /> Разделить
      </button>
      {open && <ShipmentSplitSheet shipment={shipment} orders={orders} onClose={() => setOpen(false)} />}
    </>
  );
}

function ShipmentSplitSheet({ shipment, orders, onClose }: { shipment: Shipment; orders: Order[]; onClose: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const split = useSplitShipment(shipment.id);
  const [picked, setPicked] = useState<string[]>([]);
  const [tracking, setTracking] = useState("");
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const valid = picked.length > 0 && picked.length < orders.length;
  return (
    <Sheet
      title="Разделить отправку"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={!valid || split.isPending}
            onClick={async () => {
              // mutateAsync: the sheet may unmount when the shipment refreshes.
              try {
                const r = await split.mutateAsync({ order_ids: picked, tracking_code: tracking.trim() || null });
                toast(`Создана отправка ${r.shipment.shipment_number}`);
                onClose();
                navigate(`/shipments/${r.shipment.id}`);
              } catch (e) {
                toast(errorText(e), "error");
              }
            }}
          >
            {split.isPending ? <Loader2 size={16} className="spin" /> : null} Разделить
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="small muted">
          Отметьте заказы, которые карго отправило отдельной частью. Они перейдут в новую отправку со своим
          трек-номером и статусом. Деньги не двигаются: стоимость доставки новой части укажите потом через «Изменить».
        </div>
        <Field label="Трек-номер второй части">
          <input className="input" value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="можно позже" />
        </Field>
        <div className="card list">
          {orders.map((o) => (
            <div key={o.id} className="list-item" onClick={() => toggle(o.id)}>
              <Checkbox checked={picked.includes(o.id)} onChange={() => {}} label={o.id} />
              <Thumb src={o.thumbnail_url ?? o.photo_url} alt={o.id} />
              <div className="grow">
                <div className="title">
                  {o.id} · {[o.brand, o.model].filter(Boolean).join(" ") || "Без названия"}
                </div>
                {o.size && <div className="small muted">{o.size}</div>}
              </div>
            </div>
          ))}
        </div>
        {picked.length === orders.length && (
          <div className="small negative">В этой отправке должен остаться хотя бы один заказ.</div>
        )}
      </div>
    </Sheet>
  );
}

/** «Копия»: the client wants the same item several times — new orders with the same photo. */
export function DuplicateConfirm({ order, onClose }: { order: Order; onClose: () => void }) {
  const toast = useToast();
  const duplicate = useDuplicateOrder(order.id);
  const [count, setCount] = useState(1);
  return (
    <Confirm
      title={`Копия ${order.id}`}
      confirmLabel={count === 1 ? "Создать копию" : `Создать копии: ${count}`}
      busy={duplicate.isPending}
      onClose={onClose}
      onConfirm={() =>
        duplicate.mutateAsync(count).then(
          (r) => {
            toast(`Создано: ${r.items.map((o) => o.id).join(", ")}`);
            onClose();
          },
          (e) => toast(errorText(e), "error"),
        )
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <div className="small muted">
          Новый заказ с тем же фото, размером, ценами и магазином. Деньги не двигаются: копию выкупаете кнопкой
          «Выкуп» — цены и магазин там уже заполнены.
        </div>
        <div className="row" style={{ gap: 12, justifyContent: "center" }}>
          <button className="btn" disabled={count <= 1} onClick={() => setCount((c) => c - 1)}>
            −
          </button>
          <div className="num" style={{ fontSize: 22, fontWeight: 600, minWidth: 32, textAlign: "center" }}>
            {count}
          </div>
          <button className="btn" disabled={count >= 10} onClick={() => setCount((c) => c + 1)}>
            +
          </button>
        </div>
      </div>
    </Confirm>
  );
}

/** «Из ссылки»: the server opens the shop page; Gemini gives brand and model in English.
 * Only fills the form — nothing is saved until «Сохранить». */
function LinkFill({
  url,
  orderId,
  onBrandModel,
  onPhoto,
  onCategory,
  onDetails,
}: {
  url: string;
  orderId?: string;
  onBrandModel: (brand: string | null, model: string | null) => void;
  onPhoto: (photo: PhotoValue) => void;
  onCategory?: (category: Category) => void;
  /** «Да»: sizes, prices, the shop and its link of the earlier order too (26.12.2026). */
  onDetails?: (order: Order) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<LinkImport | null>(null);
  const [fromOrder, setFromOrder] = useState(false);
  const [picked, setPicked] = useState<Order | null>(null);
  const takeBasic = (o: Order) => {
    onBrandModel(o.brand, o.model);
    onPhoto({ photo_url: o.photo_url, thumbnail_url: o.thumbnail_url });
    if (o.category) onCategory?.(o.category);
  };
  const run = async () => {
    if (!url.trim()) {
      toast("Сначала впишите ссылку", "error");
      return;
    }
    setBusy(true);
    try {
      const r = await recognizeLink(url.trim());
      setFound(r);
      onBrandModel(r.brand, r.model);
      if (r.category_code) onCategory?.(r.category_code);
      toast(r.brand || r.model ? `Со страницы: ${[r.brand, r.model].filter(Boolean).join(" ")}` : "Название не определено");
    } catch (error) {
      toast(errorText(error), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="full stack" style={{ gap: 8 }}>
      {/* Two ways to a better photo and name (the owner, 28.11.2026). */}
      <div className="fill-row">
        <button type="button" className="btn small" onClick={run} disabled={busy}>
          {busy ? <Loader2 className="spin" size={14} /> : <Sparkles size={14} />} Из ссылки
        </button>
        {orderId && (
          <button type="button" className={`btn small ${fromOrder ? "primary" : ""}`} onClick={() => setFromOrder(!fromOrder)}>
            <History size={14} /> Из прошлого заказа
          </button>
        )}
      </div>
      {orderId && fromOrder && (
        <EarlierOrders
          orderId={orderId}
          onPick={(o) => {
            setFromOrder(false);
            if (onDetails) {
              setPicked(o);
              return;
            }
            takeBasic(o);
            toast(`Взято из ${o.id} — сохраните заказ`);
          }}
        />
      )}
      {picked && (
        <Confirm
          title={`Взять из ${picked.id}`}
          text="Перенести ещё размер, цены, ссылку и магазин? «Нет» — только фото и название."
          confirmLabel="Да, всё"
          declineLabel="Нет"
          onConfirm={() => {
            takeBasic(picked);
            onDetails?.(picked);
            setPicked(null);
            toast(`Всё взято из ${picked.id} — сохраните заказ`);
          }}
          onDecline={() => {
            takeBasic(picked);
            setPicked(null);
            toast(`Фото и название из ${picked.id} — сохраните заказ`);
          }}
          onClose={() => setPicked(null)}
        />
      )}
      {found && (
        <div className="card pad stack" style={{ gap: 8 }}>
          {found.title && <div className="small muted">На сайте: {found.title}</div>}
          {found.note && <div className="small muted">⚠️ {found.note}</div>}
          {found.photo_url && (
            <div className="row" style={{ gap: 10 }}>
              <Thumb src={found.thumbnail_url ?? found.photo_url} alt="Фото с сайта" />
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  onPhoto({ photo_url: found.photo_url, thumbnail_url: found.thumbnail_url });
                  toast("Фото с сайта поставлено — сохраните заказ");
                }}
              >
                Поставить это фото
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** «Из прошлого заказа»: earlier orders of the same brand (case ignored) with a
 * photo; a tap puts that photo, brand, model and category into the form. */
function EarlierOrders({ orderId, onPick }: { orderId: string; onPick: (order: Order) => void }) {
  const [q, setQ] = useState("");
  const found = useSimilarOrders(orderId, q, true);
  const items = found.data?.items ?? [];
  return (
    <div className="card pad stack earlier" style={{ gap: 8 }}>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск по модели" aria-label="Поиск по модели" />
      {found.isLoading ? (
        <div className="small muted">
          <Loader2 className="spin" size={14} /> Ищу…
        </div>
      ) : items.length ? (
        <div className="list">
          {items.map((o) => (
            <button key={o.id} type="button" className="list-item earlier-item" onClick={() => onPick(o)}>
              <Thumb src={o.thumbnail_url ?? o.photo_url} alt={o.title ?? o.id} />
              <div className="grow">
                <div className="title">{[o.brand, o.model].filter(Boolean).join(" ")}</div>
                <div className="small muted">
                  {o.id}
                  {sizeText(o) ? ` · ${sizeText(o)}` : ""}
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="small muted">
          {q.trim() ? "Ничего не нашлось." : "Прошлых заказов этого бренда с фото нет."}
        </div>
      )}
    </div>
  );
}
