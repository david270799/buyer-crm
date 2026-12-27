import { Lock, Plus, TrendingUp } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { type ProfitLine, useAddProfit, useProfit, useProfitLines } from "../api/hooks";
import { Thumb } from "../components/orders";
import { Empty, ErrorState, Loading } from "../components/ui";
import { errorText, Field, MoneyInput, Sheet, useToast } from "../components/ui";
import { date, dayKey, krw, shortDate, todayKey } from "../lib/format";

const SHOWN = 5;

/** Admin-only block on the finance page: extra profit (cashback, rate gains...).
 * The client never sees it and the client's balance does not change. */
export function ProfitSection() {
  const profit = useProfit();
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const items = profit.data?.items ?? [];
  const total = items.reduce((sum, item) => sum + item.amount_krw, 0);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <div className="section">
      <div className="card pad stack" style={{ gap: 10 }}>
        <div className="row between">
          <div>
            <h3 className="row" style={{ gap: 6 }}>
              <Lock size={14} /> Моя прибыль
            </h3>
            <div className="tiny faint">Видите только вы · баланс клиента не меняется</div>
          </div>
          <button className="btn small primary" onClick={() => setAdding(true)}>
            <Plus size={14} /> Прибыль
          </button>
        </div>
        {items.length > 0 && (
          <div className="small">
            Всего добавлено: <b className="num">{krw(total, true)}</b>
          </div>
        )}
        {profit.error ? (
          <div className="small negative">{errorText(profit.error)}</div>
        ) : items.length === 0 && !profit.isLoading ? (
          <div className="small muted">Пока нет записей. Например: кэшбэк магазина, выгода на курсе.</div>
        ) : (
          <div className="list">
            {shown.map((item) => (
              <div key={item.id} className="list-item" style={{ cursor: "default" }}>
                <div className="grow">
                  <div className="title">{item.comment || "Прибыль"}</div>
                  <div className="tiny faint num">{date(item.created_at)}</div>
                </div>
                <div className={`amount ${item.amount_krw > 0 ? "positive" : ""}`}>{krw(item.amount_krw, true)}</div>
              </div>
            ))}
          </div>
        )}
        {items.length > SHOWN && (
          <button className="btn small ghost" onClick={() => setAll(!all)}>
            {all ? "Свернуть" : `Показать все (${items.length})`}
          </button>
        )}
      </div>
      {adding && <ProfitSheet onClose={() => setAdding(false)} />}
    </div>
  );
}

function ProfitSheet({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const add = useAddProfit();
  const [amount, setAmount] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  // One key per opened form: a double tap or a retry cannot add twice.
  const [key] = useState(() => crypto.getRandomValues(new Uint32Array(3)).join("-"));
  const valid = amount !== null && amount !== 0;
  return (
    <Sheet
      title="Добавить прибыль"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={!valid || add.isPending}
            onClick={() =>
              add.mutate(
                { amount_krw: amount!, comment: comment.trim() || null, idempotency_key: key },
                {
                  onSuccess: (r) => {
                    toast(r.already_done ? "Эта запись уже добавлена" : `Прибыль: ${krw(amount, true)}`);
                    onClose();
                  },
                  onError: (e) => toast(errorText(e), "error"),
                },
              )
            }
          >
            {add.isPending ? "Сохраняем…" : "Добавить"}
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="Сумма (минус — исправить ошибку)">
          <MoneyInput value={amount} onChange={setAmount} allowNegative autoFocus placeholder="напр. 50,000" />
        </Field>
        <Field label="Комментарий" hint="Видите только вы">
          <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="напр. Кэшбэк магазина" />
        </Field>
      </div>
    </Sheet>
  );
}

/** «Прибыль» (from the dashboard tiles): what the profit is made of, like the
 * balance history — each bought order's profit and the admin's extra profit. */
export function ProfitPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("period");
  const period = raw === "month" || raw === "range" ? raw : "all";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const { data, error, isLoading, refetch } = useProfitLines(period, from, to);
  const setRange = (next: { from?: string; to?: string }) =>
    setParams({ period: "range", from: next.from ?? from, to: next.to ?? to }, { replace: true });
  const title =
    period === "month"
      ? "Прибыль за месяц"
      : period === "range"
        ? `Прибыль ${from ? `с ${shortDate(from)}` : ""} ${to ? `по ${shortDate(to)}` : ""}`.trim()
        : "Прибыль за всё время";
  return (
    <>
      <div className="chips" style={{ marginBottom: 12 }}>
        <button className={`chip ${period === "month" ? "active" : ""}`} onClick={() => setParams({ period: "month" })}>
          За месяц
        </button>
        <button className={`chip ${period === "all" ? "active" : ""}`} onClick={() => setParams({ period: "all" })}>
          За всё время
        </button>
        <button className={`chip ${period === "range" ? "active" : ""}`} onClick={() => setRange({})}>
          Свой период
        </button>
      </div>
      {period === "range" && (
        <div className="row" style={{ gap: 8, marginBottom: 12 }}>
          <label className="field grow">
            <span>С</span>
            <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setRange({ from: e.target.value })} />
          </label>
          <label className="field grow">
            <span>По</span>
            <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setRange({ to: e.target.value })} />
          </label>
        </div>
      )}
      {isLoading ? (
        <Loading rows={4} height={64} />
      ) : error || !data ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : (
        <>
          <div className="card pad">
            <div className="small muted">{title}</div>
            <div className="num" style={{ fontSize: 30, fontWeight: 700, color: "var(--positive)" }}>
              {krw(data.total_krw, true)}
            </div>
            <div className="small muted">
              Заказов: {data.items.filter((i) => i.order).length} · доп. прибыль:{" "}
              {krw(data.items.filter((i) => !i.order).reduce((s, i) => s + i.amount_krw, 0))}
            </div>
          </div>
          {period !== "range" && <MonthCompare />}
          <ProfitSection />
          <ProfitLines items={data.items} />
        </>
      )}
    </>
  );
}

function DaySum({ value }: { value: number }) {
  const tone = value > 0 ? "positive" : value < 0 ? "negative" : "";
  return <span className={`num day-sum ${tone}`}>{krw(value, true)}</span>;
}

function ProfitLines({ items }: { items: ProfitLine[] }) {
  if (!items.length) return <Empty title="Прибыли за этот период нет" icon={<TrendingUp size={22} />} />;
  const groups: { label: string; items: ProfitLine[] }[] = [];
  for (const item of items) {
    const label = item.at ? date(item.at) : "Без даты";
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return (
    <div className="section">
      {groups.map((group) => (
        <div key={group.label}>
          {/* The day's total on the right (the owner, 27.12.2026). */}
          <div className="day-label with-sum">
            <span>{group.label}</span>
            <DaySum value={group.items.reduce((sum, item) => sum + item.amount_krw, 0)} />
          </div>
          <div className="card list">
            {group.items.map((item, i) => {
              const o = item.order;
              const amount = (
                <div className={`amount ${item.amount_krw > 0 ? "positive" : ""}`}>{krw(item.amount_krw, true)}</div>
              );
              return o ? (
                <Link key={o.id} to={`/orders/${o.id}`} className="list-item">
                  <Thumb src={o.thumbnail_url ?? o.photo_url} alt={o.id} />
                  <div className="grow">
                    <div className="title">
                      {o.id} · {[o.brand, o.model].filter(Boolean).join(" ") || "Без названия"}
                    </div>
                    <div className="tiny faint num">
                      закупка {krw(o.purchase_price)} → клиенту {krw(o.client_price)}
                    </div>
                  </div>
                  {amount}
                </Link>
              ) : (
                <div key={`extra-${i}`} className="list-item" style={{ cursor: "default" }}>
                  <div className="thumb icon">
                    <Lock size={16} />
                  </div>
                  <div className="grow">
                    <div className="title">{item.comment || "Доп. прибыль"}</div>
                    <div className="tiny faint">Моя прибыль · клиент не видит</div>
                  </div>
                  {amount}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

const MONTHS_SHOWN = 6;
const monthName = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });

function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return monthName.format(new Date(Date.UTC(y, m - 1, 1))).replace(" г.", "");
}

function shiftMonth(key: string, by: number): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function Change({ now, before }: { now: number; before: number }) {
  if (!before) return null;
  const pct = Math.round(((now - before) / Math.abs(before)) * 100);
  return <span className={`month-change ${pct >= 0 ? "up" : "down"}`}>{pct >= 0 ? `+${pct}` : pct}%</span>;
}

/** «По месяцам» (owner, 16.10): this month next to the previous ones, without a chart. */
function MonthCompare() {
  const { data } = useProfitLines("all");
  if (!data) return null;
  const totals = new Map<string, number>();
  for (const item of data.items) {
    if (!item.at) continue;
    const key = dayKey(item.at).slice(0, 7);
    totals.set(key, (totals.get(key) ?? 0) + item.amount_krw);
  }
  const current = todayKey().slice(0, 7);
  const months = Array.from({ length: MONTHS_SHOWN }, (_, i) => shiftMonth(current, -i));
  const max = Math.max(1, ...months.map((m) => Math.abs(totals.get(m) ?? 0)));
  const now = totals.get(current) ?? 0;
  const prev = totals.get(shiftMonth(current, -1)) ?? 0;
  return (
    <div className="section">
      <div className="card pad stack" style={{ gap: 10 }}>
        <div className="row between">
          <h3>По месяцам</h3>
          <div className="small muted">
            к прошлому месяцу <Change now={now} before={prev} />
            {!prev && "—"}
          </div>
        </div>
        <div className="month-rows">
          {months.map((m, i) => {
            const value = totals.get(m) ?? 0;
            return (
              <div key={m} className={`month-row ${i === 0 ? "current" : ""}`}>
                <span className="month-name">{monthLabel(m)}</span>
                <span className="month-bar">
                  <i style={{ width: value ? `${Math.max(2, (Math.abs(value) / max) * 100)}%` : 0 }} />
                </span>
                <span className="num month-sum">{krw(value)}</span>
                <span className="month-delta">
                  <Change now={value} before={totals.get(shiftMonth(m, -1)) ?? 0} />
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
