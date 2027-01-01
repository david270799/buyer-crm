import { AlertTriangle, MessageSquare } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { CrmEvent, Order, Shipment } from "../api/types";
import { EventRow } from "../components/events";
import { Lightbox } from "../components/PhotoCarousel";
import { Photo } from "../components/orders";
import { StatusBadge, Stepper } from "../components/status";
import { Fold, MoreMenu } from "../components/ui";
import { CATEGORY_LABEL, krw, sizeText } from "../lib/format";
import { motionAllowed } from "../lib/skin";
import { CopyText, orderSlides, ShipmentLink, Timestamps } from "../shared/OrderDetailsPage";
import { ArrivalPanel, hasArrival } from "./ArrivalPanel";
import { PurchaseList, RecognitionNote, ShopLink, useOrderActions } from "./OrderAdminPanel";

/** The admin's order page on a phone (the owner chose it on a mock-up, 27.12.2026):
 * a small photo beside the name, size, status and price; pulling down makes the
 * photo as wide as the screen. The next step is always at the bottom, under the thumb. */
export function OrderPhone({ order, shipment, history }: { order: Order; shipment: Shipment | null; history: CrmEvent[] }) {
  const act = useOrderActions(order);
  const main = act.buy ?? act.arrived ?? act.ship ?? act.delivered;
  const menu = [main === act.ship ? null : act.ship, act.newPhoto, act.rebuy, act.copy, act.cancel, act.remove].filter((a) => a !== null);
  const profit = order.profit ?? null;
  const charged = order.charged_amount_krw ?? 0;
  const purchases = order.purchases?.length ?? 0;
  return (
    <div className="order-phone">
      <OrderHero order={order} />
      {order.attention_required && (
        <div className="banner warning">
          <AlertTriangle size={18} />
          <div>{order.client_comment || "Требуется внимание"}</div>
        </div>
      )}
      <div className="card pad">
        <Stepper status={order.status} timestamps={order.timestamps} />
      </div>
      <div className="card pad">
        <dl className="kv">
          {!order.client_price && (
            <>
              <dt>Цена клиенту</dt>
              <dd>—</dd>
            </>
          )}
          <dt>Закупка</dt>
          <dd>{krw(order.purchase_price)}</dd>
          <dt>Прибыль</dt>
          <dd className={profit === null || profit === 0 ? "" : profit < 0 ? "negative" : "positive"}>{krw(profit, profit !== null)}</dd>
          <dt>Магазин</dt>
          <dd>{order.shop ?? "—"}</dd>
          {order.source_url && (
            <>
              <dt>Ссылка</dt>
              <dd className="cut">
                <ShopLink url={order.source_url} />
              </dd>
            </>
          )}
          {/* Only when it is not simply the price (a discount, a refund). */}
          {charged !== (order.client_price ?? 0) && order.status !== "new" && (
            <>
              <dt>Списано с баланса</dt>
              <dd>{krw(charged)}</dd>
            </>
          )}
          {order.cargo_code && (
            <>
              <dt>Трек-номер</dt>
              <dd>
                <CopyText text={order.cargo_code} />
              </dd>
            </>
          )}
        </dl>
      </div>
      {order.internal_comment && <div className="banner info">🔒 {order.internal_comment}</div>}
      {order.client_comment && !order.attention_required && (
        <div className="card pad row" style={{ alignItems: "flex-start" }}>
          <MessageSquare size={18} className="muted" />
          <div>{order.client_comment}</div>
        </div>
      )}
      {hasArrival(order) && (
        <div className="card pad stack" style={{ gap: 10 }}>
          <div className="small muted">Фото со склада</div>
          <ArrivalPanel order={order} hideButton />
        </div>
      )}
      {shipment && <ShipmentLink shipment={shipment} />}
      {(order.category || order.recognition || purchases > 1) && (
        <Fold title="Подробнее" note={purchases > 1 ? `закупок: ${purchases}` : order.category ? CATEGORY_LABEL[order.category] : undefined}>
          <div className="stack" style={{ gap: 12 }}>
            {order.category && <div className="small">Категория: {CATEGORY_LABEL[order.category]}</div>}
            <PurchaseList order={order} />
            <RecognitionNote order={order} />
          </div>
        </Fold>
      )}
      {history.length > 0 && (
        <Fold title="История" note={history.length}>
          <div className="list">
            {history.map((event) => (
              <EventRow key={event.id} event={event} compact />
            ))}
          </div>
        </Fold>
      )}
      {order.status === "cancelled" && (
        <div className="card pad">
          <Timestamps order={order} />
        </div>
      )}
      <div className="action-space" />
      {/* In the body: the page's entrance animation would carry a fixed bar along. */}
      {createPortal(
        <div className="action-bar">
          {main && (
            <button className="btn primary grow" onClick={main.onClick} disabled={act.busy}>
              <main.icon size={18} /> {main.label}
            </button>
          )}
          <button className={`btn ${main ? "" : "grow"}`} onClick={act.edit.onClick}>
            {act.edit.label}
          </button>
          <MoreMenu up label="Ещё действия с заказом" buttonClassName="btn icon-only" items={menu} />
        </div>,
        document.body,
      )}
      {act.dialogs}
    </div>
  );
}

const SMALL = 132;
const PULL = 220; // px of finger travel from the small photo to the big one

function OrderHero({ order }: { order: Order }) {
  const box = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const t = useRef(0); // 0 — small photo, 1 — full width
  const run = useRef<{ layout: () => void; go: (to: number) => void }>({ layout: () => {}, go: () => {} });
  const [big, setBig] = useState(false);
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const slides = orderSlides(order);
  const size = sizeText(order);

  // Drawn directly, not through React: it follows the finger.
  useLayoutEffect(() => {
    const el = box.current!;
    const pic = photo.current!;
    const words = text.current!;
    const strip = pic.firstElementChild as HTMLElement;
    let raf = 0;
    let beside = 0;
    let below = 0;
    let drawn = 0; // the photo's side as last drawn
    const layout = () => {
      const k = t.current;
      const width = el.clientWidth;
      const side = SMALL + (width - SMALL) * k;
      const under = k > 0.35;
      const at = Math.round(strip.scrollLeft / Math.max(1, strip.clientWidth));
      pic.style.width = pic.style.height = `${side}px`;
      // Only when the size changes: otherwise it would stop a swipe between photos.
      if (side !== drawn) strip.scrollLeft = at * side;
      drawn = side;
      words.classList.toggle("under", under);
      words.style.left = under ? "0" : `${SMALL + 14}px`;
      words.style.top = under ? `${side + 12}px` : `${Math.max(0, (SMALL - beside) / 2)}px`;
      words.style.opacity = String(under ? Math.max(0, (k - 0.35) / 0.65) : 1 - k / 0.35);
      const from = Math.max(SMALL, beside);
      el.style.height = `${from + (width + 12 + below - from) * k}px`;
    };
    const measure = () => {
      words.style.left = `${SMALL + 14}px`;
      words.classList.remove("under");
      beside = words.offsetHeight;
      words.style.left = "0";
      words.classList.add("under");
      below = words.offsetHeight;
      layout();
    };
    const go = (to: number) => {
      cancelAnimationFrame(raf);
      setBig(to === 1);
      const start = t.current;
      if (!motionAllowed()) {
        t.current = to;
        layout();
        return;
      }
      const began = performance.now();
      const step = (now: number) => {
        const p = Math.min(1, (now - began) / 260);
        t.current = start + (to - start) * (1 - (1 - p) ** 3);
        layout();
        if (p < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    };
    run.current = { layout, go };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el.parentElement!);
    document.fonts?.ready.then(measure);

    // Pull down at the top of the page: bigger; push up: small again, then the
    // page scrolls as usual. Sideways stays with the photos.
    let from: { x: number; y: number; t: number } | null = null;
    let mine: boolean | null = null;
    const start = (e: TouchEvent) => {
      from = null;
      mine = null;
      const target = e.target as Element;
      if (e.touches.length !== 1 || window.scrollY > 0) return;
      if (target.closest(".overlay, .lightbox, .action-bar, .tabbar, .toast")) return;
      cancelAnimationFrame(raf);
      from = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: t.current };
    };
    const moveTo = (e: TouchEvent) => {
      if (!from || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - from.x;
      const dy = e.touches[0].clientY - from.y;
      if (mine === null) {
        if (!dx && !dy) return;
        const vertical = Math.abs(dy) > Math.abs(dx);
        mine = vertical && window.scrollY <= 0 && (dy > 0 ? from.t < 1 : from.t > 0);
      }
      if (!mine) return;
      if (e.cancelable) e.preventDefault();
      t.current = Math.min(1, Math.max(0, from.t + dy / PULL));
      layout();
    };
    const end = () => {
      const k = t.current;
      // Not after a sideways swipe or a tap (01.01.2027: the photo jumped back),
      // unless the touch stopped the photo half-way.
      if (from && (mine || (k > 0 && k < 1))) {
        // A quarter of the way is enough to finish the movement.
        go(from.t < 0.5 ? (k > 0.25 ? 1 : 0) : k < 0.75 ? 0 : 1);
      }
      from = null;
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", moveTo, { passive: false });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => {
      cancelAnimationFrame(raf);
      resized.disconnect();
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", moveTo);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  }, [order.id, order.brand, order.model, order.status, order.client_price, size]);

  // Another order opened in place: from the small photo again.
  useEffect(() => {
    t.current = 0;
    setBig(false);
    setIndex(0);
    run.current.layout();
  }, [order.id]);

  return (
    <div className="hero" ref={box}>
      <div className={`hero-photo ${big ? "big" : ""}`} ref={photo}>
        <div className="hero-strip" onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}>
          {(slides.length ? slides : [null]).map((slide, i) => (
            <button
              key={`${i}-${slide?.photo_url}`}
              type="button"
              className="photo-button"
              aria-label={big ? "Открыть фото на весь экран" : "Увеличить фото"}
              onClick={() => (big ? slide && setOpen(i) : run.current.go(1))}
            >
              <Photo src={slide?.photo_url} alt={slide?.label ?? "Нет фото"} className="contain" />
              {big && slides.length > 1 && <span className="photo-swipe-label">{slide?.label}</span>}
            </button>
          ))}
        </div>
        {slides.length > 1 && (
          <div className="photo-dots" aria-hidden>
            {slides.map((slide, i) => (
              <i key={`${i}-${slide.photo_url}`} className={i === index ? "active" : ""} />
            ))}
          </div>
        )}
      </div>
      <div className="hero-text" ref={text}>
        <span className="hero-id">{[order.id, order.brand].filter(Boolean).join(" · ")}</span>
        <h1>{order.model || order.brand || "Без названия"}</h1>
        <span className="hero-size">{size ? `Размер ${size}` : "Без размера"}</span>
        <span className="hero-status">
          <StatusBadge status={order.status} />
        </span>
        {order.client_price ? <b className="hero-price num">{krw(order.client_price)}</b> : null}
      </div>
      {open !== null && <Lightbox photos={slides} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
