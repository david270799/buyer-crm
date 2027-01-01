import { Camera, Copy, Loader2, Plus, X } from "lucide-react";
import { sizeText } from "../lib/format";
import { useState } from "react";

import { uploadImage, useArrival, useArrivalPhotos } from "../api/hooks";
import type { ArrivalCheck, Order } from "../api/types";
import { Sheet, errorText, useToast } from "../components/ui";
import { photoList, PhotoPick, PhotosInput, type PhotoValue } from "./sheets";

export function arrivalLine(check: ArrivalCheck, order: Order): { text: string; tone: "ok" | "bad" | "muted" } {
  const seen = check.size_seen ?? "—";
  if (check.status === "match") return { text: `✅ Размер совпадает: ${seen}`, tone: "ok" };
  if (check.status === "mismatch")
    return { text: `⚠️ Размер не тот: на фото ${seen}, заказан ${sizeText(order) ?? check.ordered_size ?? "—"}`, tone: "bad" };
  if (check.status === "unclear") return { text: `❓ Размер на фото не прочитан точно (видно: ${seen})`, tone: "muted" };
  if (order.category === "watch") return { text: "⌚ Часы — фото сохранено, проверка не нужна", tone: "muted" };
  if (check.error) return { text: `Проверка не выполнена: ${check.error}`, tone: "muted" };
  return { text: "Размер не проверялся", tone: "muted" };
}

/** Small «Отзыв» block: the Korean review and a copy button (owner, 16.10). */
export function ReviewBlock({ text }: { text: string }) {
  const toast = useToast();
  return (
    <div className="review-block">
      <div className="tiny faint">Отзыв для магазина</div>
      <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
        <div className="grow review-text" lang="ko">
          {text}
        </div>
        <button
          type="button"
          className="btn small icon-only"
          aria-label="Скопировать отзыв"
          onClick={() =>
            navigator.clipboard?.writeText(text).then(
              () => toast("Отзыв скопирован"),
              () => toast("Не удалось скопировать", "error"),
            )
          }
        >
          <Copy size={15} />
        </button>
      </div>
    </div>
  );
}

export function hasArrival(order: Order): boolean {
  return Boolean(order.arrival_check || order.review_ko || order.arrival_photo_url || order.status === "warehouse");
}

/** «Склад» in the admin panel: the warehouse photo, the check, the review, a new photo. */
export function ArrivalPanel({ order, hideButton }: { order: Order; hideButton?: boolean }) {
  const [open, setOpen] = useState(false);
  const canSend = order.status === "bought" || order.status === "warehouse";
  const check = order.arrival_check;
  if (!hasArrival(order) && (hideButton || !canSend)) return null;
  const line = check ? arrivalLine(check, order) : null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {check && (
        <div className={`small arrival-${line?.tone}`}>
          {line?.text}
          {check.note && <div className="tiny faint">📝 {check.note}</div>}
        </div>
      )}
      <ArrivalPhotos order={order} />
      {order.review_ko && <ReviewBlock text={order.review_ko} />}
      {canSend && !hideButton && (
        <button className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>
          <Camera size={14} /> {check ? "Новое фото со склада" : "Пришло на склад: фото"}
        </button>
      )}
      {open && <ArrivalSheet order={order} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function ArrivalSheet({
  order,
  onClose,
  onNoPhoto,
}: {
  order: Order;
  onClose: () => void;
  /** «Без фото»: only the status, nothing is checked. */
  onNoPhoto?: () => void;
}) {
  const toast = useToast();
  const arrival = useArrival(order.id);
  // The first photo is the one with the size (Gemini), the others are for the client.
  const [photos, setPhotos] = useState<PhotoValue[]>([]);
  const [uploading, setUploading] = useState(false);
  const done = arrival.data;
  return (
    <Sheet
      title={`Пришло на склад · ${order.id}`}
      onClose={onClose}
      footer={
        done ? (
          <button className="btn primary" onClick={onClose}>
            Готово
          </button>
        ) : (
          <>
            {onNoPhoto && !photos.length && !uploading ? (
              <button className="btn" onClick={onNoPhoto}>
                Без фото
              </button>
            ) : (
              <button className="btn ghost" onClick={onClose}>
                Отмена
              </button>
            )}
            <button
              className="btn primary"
              disabled={!photos.length || uploading || arrival.isPending}
              onClick={() => {
                const [first, ...extra] = photoList(photos);
                arrival.mutate({ ...first, extra }, { onError: (e) => toast(errorText(e), "error") });
              }}
            >
              {arrival.isPending ? (
                <>
                  <Loader2 className="spin" size={14} /> Проверяем…
                </>
              ) : uploading ? (
                "Загружаем фото…"
              ) : (
                "Проверить и на склад"
              )}
            </button>
          </>
        )
      }
    >
      {done ? (
        <div className="stack">
          {done.moved_to_warehouse && <div className="small">🏠 Статус: «На складе»</div>}
          {done.order.arrival_check && (
            <div className={`small arrival-${arrivalLine(done.order.arrival_check, done.order).tone}`}>
              {arrivalLine(done.order.arrival_check, done.order).text}
            </div>
          )}
          {done.note && <div className="small muted">📝 {done.note}</div>}
          {done.review_ko && <ReviewBlock text={done.review_ko} />}
        </div>
      ) : (
        <div className="stack">
          <div className="small muted">
            {order.category === "watch"
              ? "Часы: фото просто сохранятся, заказ станет «На складе». Проверки и отзыва нет."
              : `Первое фото — этикетка с размером${
                  order.size || order.size_kr ? ` (${[order.size, order.size_kr].filter(Boolean).join(" / ")})` : ""
                }: его проверит Gemini. Остальные — просто для клиента.`}
          </div>
          <PhotosInput
            value={photos}
            onChange={setPhotos}
            onBusy={setUploading}
            mainLabel={order.category === "watch" ? undefined : "Размер"}
          />
          {photos.length > 1 && order.category !== "watch" && (
            <div className="tiny faint">Размер на другом фото? Нажмите на него — оно станет первым.</div>
          )}
        </div>
      )}
    </Sheet>
  );
}

/** The warehouse photos: × deletes a photo of another item sent by mistake,
 * «+» adds more (the owner, 06.12.2026). The first is the main one; deleting
 * it also drops the size check and the review made from it. × deletes at once,
 * without a question (11.12.2026). */
function ArrivalPhotos({ order }: { order: Order }) {
  const toast = useToast();
  const save = useArrivalPhotos(order.id);
  const [uploading, setUploading] = useState(false);
  const photos: PhotoValue[] = [
    ...(order.arrival_photo_url
      ? [{ photo_url: order.arrival_photo_url, thumbnail_url: order.arrival_thumbnail_url ?? null }]
      : []),
    ...(order.arrival_photos ?? []),
  ];
  if (!photos.length && order.status !== "warehouse") return null;
  const put = (next: PhotoValue[], done: string) =>
    save.mutate(
      next.filter((p) => p.photo_url).map((p) => ({ photo_url: p.photo_url!, thumbnail_url: p.thumbnail_url })),
      { onSuccess: () => toast(done), onError: (e) => toast(errorText(e), "error") },
    );
  const busy = save.isPending || uploading;

  return (
    <div className="arrival-photos">
      {photos.map((p, i) => (
        <div key={`${i}-${p.photo_url}`} className="arrival-photo">
          <a href={p.photo_url ?? undefined} target="_blank" rel="noopener noreferrer">
            <img src={p.thumbnail_url ?? p.photo_url ?? ""} alt={i === 0 ? "Фото со склада" : "Ещё фото"} />
          </a>
          <button
            type="button"
            className="arrival-photo-x"
            aria-label="Удалить фото"
            disabled={busy}
            // At once, no question (the owner, 11.12.2026). Not window.confirm():
            // Telegram on a phone does not show it and the Mini App froze.
            onClick={() => put(photos.filter((_, j) => j !== i), "Фото удалено")}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <PhotoPick
        className="arrival-photo-add"
        label="Добавить фото"
        multiple
        disabled={busy}
        onFiles={async (files) => {
          setUploading(true);
          try {
            const added: PhotoValue[] = [];
            for (const file of files) added.push(await uploadImage(file));
            put([...photos, ...added], added.length > 1 ? `Добавлено фото: ${added.length}` : "Фото добавлено");
          } catch (error) {
            toast(errorText(error), "error");
          } finally {
            setUploading(false);
          }
        }}
      >
        {busy ? <Loader2 className="spin" size={18} /> : <Plus size={18} />}
      </PhotoPick>
    </div>
  );
}
