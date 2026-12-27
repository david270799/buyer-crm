import { Camera, History, Loader2, Sparkles } from "lucide-react";
import { type ReactNode, useState } from "react";

import { recognizeLink, uploadImage, useSettings, useSimilarOrders } from "../api/hooks";
import type { Category, LinkImport, Order } from "../api/types";
import { Thumb } from "../components/orders";
import { Confirm, errorText, Field, Fold, MoneyInput, useToast } from "../components/ui";
import { CATEGORY_LABEL, sizeText } from "../lib/format";
import { CategoryPicker } from "../shared/CategoryPicker";
import { ShopPicker } from "./ShopPicker";
import { AiFillButton, PhotoPick, type PhotoValue, recognizedFields } from "./sheets";

export interface OrderFormValue {
  brand: string;
  model: string;
  size: string;
  size_kr: string;
  source_url: string;
  shop: string | null;
  category: Category | null;
  client_comment: string;
  internal_comment: string;
  purchase_price: number | null;
  client_price: number | null;
  photo: PhotoValue;
}

/** One form for «Новый заказ» and «Изменить» (the owner, 27.12.2026): the photo
 * and the link on top, then name and sizes, prices and shop; the rest folded. */
export function OrderFields({
  orderId,
  value,
  onPatch,
  prices,
  extra,
}: {
  orderId?: string;
  value: OrderFormValue;
  /** Merged into the latest value: uploads and recognition answer later than the click. */
  onPatch: (patch: Partial<OrderFormValue>) => void;
  /** False once bought: a price change then moves money and is done by «Перезаказ». */
  prices: boolean;
  extra?: ReactNode;
}) {
  const toast = useToast();
  const [reading, setReading] = useState(false);
  const [found, setFound] = useState<LinkImport | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<Order | null>(null);

  /** The server opens the shop page, Gemini reads brand and model in English. */
  const fromLink = async (url: string) => {
    if (!url.trim()) {
      toast("Сначала впишите ссылку", "error");
      return;
    }
    setReading(true);
    try {
      const r = await recognizeLink(url.trim());
      const patch: Partial<OrderFormValue> = {};
      if (r.brand) patch.brand = r.brand;
      if (r.model) patch.model = r.model;
      if (r.category_code) patch.category = r.category_code;
      // The shop's photo by itself only into an empty place; else it is offered.
      const usePhoto = Boolean(r.photo_url) && !value.photo.photo_url;
      if (usePhoto) patch.photo = { photo_url: r.photo_url, thumbnail_url: r.thumbnail_url };
      onPatch(patch);
      setFound(usePhoto && !r.note ? null : r);
      toast(r.brand || r.model ? `Со страницы: ${[r.brand, r.model].filter(Boolean).join(" ")}` : "Название не определено");
    } catch (error) {
      toast(errorText(error), "error");
    } finally {
      setReading(false);
    }
  };

  const basics = (o: Order): Partial<OrderFormValue> => ({
    ...(o.brand ? { brand: o.brand } : {}),
    ...(o.model ? { model: o.model } : {}),
    ...(o.category ? { category: o.category } : {}),
    photo: { photo_url: o.photo_url, thumbnail_url: o.thumbnail_url },
  });
  /** An empty field of the earlier order keeps what this one has. */
  const details = (o: Order): Partial<OrderFormValue> => ({
    ...(o.size ? { size: o.size } : {}),
    ...(o.size_kr ? { size_kr: o.size_kr } : {}),
    ...(o.source_url ? { source_url: o.source_url } : {}),
    ...(o.shop ? { shop: o.shop } : {}),
    ...(prices && o.purchase_price != null ? { purchase_price: o.purchase_price } : {}),
    ...(prices && o.client_price != null ? { client_price: o.client_price } : {}),
  });

  const note = [
    value.category ? CATEGORY_LABEL[value.category] : null,
    value.client_comment.trim() || value.internal_comment.trim() ? "есть текст" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="stack form-blocks">
      <div className="form-top">
        <PhotoTile value={value.photo} onChange={(photo) => onPatch({ photo })} />
        <div className="grow stack" style={{ gap: 8 }}>
          <div className="field">
            <span className="field-head">
              Ссылка на товар
              <button
                type="button"
                className="btn ai-fill"
                disabled={reading}
                onClick={() => fromLink(value.source_url)}
                title="Заполнить по ссылке"
                aria-label="Заполнить по ссылке"
              >
                {reading ? <Loader2 className="spin" size={14} /> : <Sparkles size={14} />}
              </button>
            </span>
            <input
              className="input"
              aria-label="Ссылка на товар"
              inputMode="url"
              value={value.source_url}
              onChange={(e) => onPatch({ source_url: e.target.value })}
              onPaste={(e) => {
                const url = e.clipboardData.getData("text").trim();
                // By itself only into an empty form: typed names are not replaced.
                if (/^https?:\/\/\S+$/i.test(url) && !value.source_url && !value.brand && !value.model) {
                  e.preventDefault();
                  onPatch({ source_url: url });
                  fromLink(url);
                }
              }}
              placeholder="вставьте ссылку"
            />
          </div>
          <button type="button" className={`btn small block ${choosing ? "primary" : ""}`} onClick={() => setChoosing(!choosing)}>
            <History size={14} /> Из прошлого заказа
          </button>
        </div>
      </div>
      {choosing && (
        <EarlierOrders
          orderId={orderId}
          brand={value.brand}
          onPick={(o) => {
            setChoosing(false);
            setPicked(o);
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
            onPatch({ ...basics(picked), ...details(picked) });
            setPicked(null);
            toast(`Всё взято из ${picked.id} — сохраните заказ`);
          }}
          onDecline={() => {
            onPatch(basics(picked));
            setPicked(null);
            toast(`Фото и название из ${picked.id} — сохраните заказ`);
          }}
          onClose={() => setPicked(null)}
        />
      )}
      {found && (found.title || found.note || found.photo_url) && (
        <div className="card pad stack" style={{ gap: 8 }}>
          {found.title && <div className="small muted">На сайте: {found.title}</div>}
          {found.note && <div className="small muted">⚠️ {found.note}</div>}
          {found.photo_url && found.photo_url !== value.photo.photo_url && (
            <div className="row" style={{ gap: 10 }}>
              <Thumb src={found.thumbnail_url ?? found.photo_url} alt="Фото с сайта" />
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  onPatch({ photo: { photo_url: found.photo_url, thumbnail_url: found.thumbnail_url } });
                  toast("Фото с сайта поставлено — сохраните заказ");
                }}
              >
                Поставить это фото
              </button>
            </div>
          )}
        </div>
      )}
      <div className="card pad form-block">
        <div className="field">
          <span className="field-head">
            Бренд
            <AiFillButton photoUrl={value.photo.photo_url} onRecognized={(r) => onPatch(recognizedFields(r))} />
          </span>
          <input className="input" aria-label="Бренд" value={value.brand} onChange={(e) => onPatch({ brand: e.target.value })} placeholder="напр. Nike" />
        </div>
        <Field label="Модель">
          <input className="input" value={value.model} onChange={(e) => onPatch({ model: e.target.value })} placeholder="напр. Air Max 95" />
        </Field>
        <div className="pair">
          <Field label="Размер">
            <input className="input" value={value.size} onChange={(e) => onPatch({ size: e.target.value })} placeholder="42 или L" />
          </Field>
          <Field label="Корейский">
            <input className="input" value={value.size_kr} onChange={(e) => onPatch({ size_kr: e.target.value })} placeholder="265" />
          </Field>
        </div>
      </div>
      <div className="card pad form-block">
        {prices && (
          <div className="pair">
            <Field label="Закупка">
              <MoneyInput value={value.purchase_price} onChange={(v) => onPatch({ purchase_price: v })} />
            </Field>
            <Field label="Цена клиенту">
              <MoneyInput value={value.client_price} onChange={(v) => onPatch({ client_price: v })} />
            </Field>
          </div>
        )}
        <Field label="Магазин · видите только вы" group>
          <ShopPicker value={value.shop} onChange={(shop) => onPatch({ shop })} />
        </Field>
      </div>
      <Fold title="Комментарии и категория" note={note}>
        <div className="form-block">
          <Field label="Категория" group>
            <CategoryPicker value={value.category} onChange={(category) => onPatch({ category })} />
          </Field>
          <Field label="Комментарий для клиента">
            <textarea className="textarea" value={value.client_comment} onChange={(e) => onPatch({ client_comment: e.target.value })} />
          </Field>
          <Field label="Заметка для себя" hint="Клиент не видит">
            <textarea className="textarea" value={value.internal_comment} onChange={(e) => onPatch({ internal_comment: e.target.value })} />
          </Field>
          {extra}
        </div>
      </Fold>
    </div>
  );
}

function PhotoTile({ value, onChange }: { value: PhotoValue; onChange: (v: PhotoValue) => void }) {
  const toast = useToast();
  const enabled = useSettings().data?.uploads_enabled ?? true;
  const [busy, setBusy] = useState(false);
  const src = value.thumbnail_url || value.photo_url;
  return (
    <PhotoPick
      className={`photo-tile form-photo ${src ? "" : "add"}`}
      label={src ? "Заменить фото" : "Добавить фото"}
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
      {src && <img src={src} alt="Фото" />}
      {busy ? (
        <span className="form-photo-note">
          <Loader2 className="spin" size={20} />
        </span>
      ) : src ? (
        <span className="form-photo-note">Заменить</span>
      ) : (
        <>
          <Camera size={24} strokeWidth={1.8} />
          <span className="tiny">Фото</span>
        </>
      )}
    </PhotoPick>
  );
}

/** «Из прошлого заказа»: earlier orders of the same brand (case ignored) with a
 * photo; a tap puts that photo, brand, model and category into the form. */
function EarlierOrders({ orderId, brand, onPick }: { orderId?: string; brand: string; onPick: (order: Order) => void }) {
  const [q, setQ] = useState("");
  const found = useSimilarOrders(orderId, q, brand);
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
