import { Send, SlidersHorizontal, BarChart3, ClipboardCheck, Eye, LayoutGrid, Package, Plus, Settings, ShoppingBag, Truck, Wallet } from "lucide-react";
import {
  PrepItemPage,
  PrepPage,
  ShowcaseCartPage,
  ShowcaseItemPage,
  ShowcasePage,
  ShowcaseStatsPage,
} from "./Showcase";
import { CategoryPicker } from "../shared/CategoryPicker";
import { ShopPicker } from "./ShopPicker";
import { useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";

import { setClientPreview } from "../api/client";
import { ShareButton, useShare } from "../components/ShareButton";
import { balancePicture, shipmentPicture, sinceLastDeposit } from "../lib/shareCard";
import { AppearanceSettings } from "../shared/AppearanceSettings";
import { HomeScreenCard } from "../shared/HomeScreenCard";
import { useCreateOrder, useTransactions, useOverview, useSetNotifications, useSetRate, useSettings } from "../api/hooks";
import type { Category, NotificationSettings, NotifyLevel, NotifyRecipient, Shipment } from "../api/types";
import { type NavItem, PageHead, Shell, useWide } from "../components/Layout";
import { BalanceCard } from "../components/money";
import { OrderCard } from "../components/orders";
import { MoreMenu, CountUp, Empty, ErrorState, errorText, Field, Loading, MoneyInput, Switch, useClosingGuard, useToast } from "../components/ui";
import { dateTime, krw } from "../lib/format";
import { BalancePage } from "../shared/BalancePage";
import { StatusPipeline } from "../shared/filters";
import { NotificationsPage } from "../shared/NotificationsPage";
import { OrderDetailsPage } from "../shared/OrderDetailsPage";
import { EditButton, ShipmentDetailsPage, ShipmentRoute, ShipmentsPage } from "../shared/ShipmentsPages";
import { OrderAdminPanel } from "./OrderAdminPanel";
import { DeskDashboard } from "./DeskDashboard";
import { AdminOrdersPage, ProblemBanner } from "./OrdersPage";
import { PinSettings } from "./pin";
import { UpdateCard } from "./UpdateCard";
import { ProfitPage } from "./profit";
import { AiFillButton, MoneySheet, NewShipmentFlow, ShipmentDeliveredButton, ShipmentSplitButton, PhotoInput, type PhotoValue, recognizedFields, ShipmentEditSheet, useBalance } from "./sheets";

const NAV: NavItem[] = [
  { to: "/", label: "Сводка", icon: LayoutGrid },
  { to: "/orders", label: "Заказы", icon: Package },
  { to: "/shipments", label: "Отправки", icon: Truck },
  { to: "/finance", label: "Финансы", icon: Wallet },
  { to: "/settings", label: "Настройки", icon: Settings },
];

// «Витрина» is a separate mode with its own menu (the owner, 20.10.2026): the
// switch on top of «Сводка» / «Витрина» flips between the two.
const SHOWCASE_NAV: NavItem[] = [
  { to: "/showcase", label: "Витрина", icon: ShoppingBag },
  { to: "/prep", label: "Одобрение", icon: ClipboardCheck },
  { to: "/stats", label: "Статистика", icon: BarChart3 },
];

function isShowcasePath(pathname: string): boolean {
  return ["/showcase", "/prep", "/stats"].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function ModeSwitch({ showcase }: { showcase: boolean }) {
  const navigate = useNavigate();
  return (
    <div className="mode-switch" role="tablist" aria-label="Режим">
      <button role="tab" aria-selected={!showcase} className={showcase ? "" : "active"} onClick={() => navigate("/")}>
        <LayoutGrid size={15} /> CRM
      </button>
      <button role="tab" aria-selected={showcase} className={showcase ? "active" : ""} onClick={() => navigate("/showcase")}>
        <ShoppingBag size={15} /> Витрина
      </button>
    </div>
  );
}

function Dashboard() {
  const { data, error, isLoading, refetch } = useOverview();
  if (isLoading) return <Loading rows={3} height={110} />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  const o = data.orders;
  return (
    <>
      <div className="only-desktop">
        <DeskDashboard data={data} />
      </div>
      <div className="only-mobile">
      {/* No heading and no «+ Заказ» here (the owner, 22.10.2026): the menu
          already says «Сводка», and orders are added in «Заказы». */}
      <div className="stack" style={{ gap: 12 }}>
        <BalanceCard balance={data.balance} to="/finance" label="Баланс клиента" />
        <div className="kpis">
          <Link to="/profit?period=month" className="card kpi profit">
            <div className="small muted">Прибыль за месяц →</div>
            <div className="value">
              <CountUp id="profit-month" value={o.profit_month_krw ?? 0} format={krw} />
            </div>
          </Link>
          <Link to="/profit?period=all" className="card kpi profit">
            <div className="small muted">Прибыль всего →</div>
            <div className="value">
              <CountUp id="profit-total" value={o.profit_total_krw ?? 0} format={krw} />
            </div>
          </Link>
        </div>
        <ProblemBanner />
        <StatusPipeline counts={o.status_counts} />
      </div>
      <div className="section">
        <div className="section-head">
          <h2>Последние заказы</h2>
          <Link to="/orders">Все {o.total} →</Link>
        </div>
        {data.recent.length ? (
          <div className="order-grid">
            {data.recent.map((order) => (
              <OrderCard key={order.id} order={order} showCost />
            ))}
          </div>
        ) : (
          <Empty title="Заказов пока нет" />
        )}
      </div>
      </div>
    </>
  );
}

function NewOrderPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const create = useCreateOrder();
  const balance = useBalance();
  const [photo, setPhoto] = useState<PhotoValue>({ photo_url: null, thumbnail_url: null });
  const [form, setForm] = useState({
    brand: "",
    model: "",
    size: "",
    size_kr: "",
    source_url: "",
    client_comment: "",
    internal_comment: "",
  });
  const [purchase, setPurchase] = useState<number | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [buyNow, setBuyNow] = useState(false);
  const [category, setCategory] = useState<Category | null>(null);
  const [shop, setShop] = useState<string | null>(null);
  const set = (key: keyof typeof form, value: string) => setForm({ ...form, [key]: value });
  const text = (v: string) => v.trim() || null;
  const canBuy = purchase !== null && price !== null && price > 0;
  const dirty =
    Object.values(form).some((v) => v.trim() !== "") || photo.photo_url !== null || purchase !== null || price !== null;
  useClosingGuard(dirty && !create.isSuccess);
  const submit = () =>
    create.mutate(
      {
        brand: text(form.brand),
        model: text(form.model),
        size: text(form.size),
        size_kr: text(form.size_kr),
        source_url: text(form.source_url),
        category,
        shop,
        client_comment: text(form.client_comment),
        internal_comment: text(form.internal_comment),
        purchase_price: purchase,
        client_price: price,
        photo_url: photo.photo_url,
        thumbnail_url: photo.thumbnail_url,
        buy_now: buyNow,
      },
      {
        onSuccess: (r) => {
          toast(r.change ? `Заказ ${r.order.id} создан и выкуплен: ${krw(r.change.amount_krw, true)}` : `Заказ ${r.order.id} создан`);
          navigate(`/orders/${r.order.id}`, { replace: true });
        },
        onError: (e) => toast(errorText(e), "error"),
      },
    );
  return (
    <>
      <PageHead title="Новый заказ" sub="Номер присвоится автоматически" />
      <div className="card pad">
        <div className="form-grid two">
          <div className="full field">
            <span>Фото</span>
            <PhotoInput value={photo} onChange={setPhoto} />
          </div>
          <div className="field">
            <span className="field-head">
              Бренд
              <AiFillButton
                photoUrl={photo.photo_url}
                onRecognized={(r) => {
                  const { category: found, ...fields } = recognizedFields(r);
                  setForm((f) => ({ ...f, ...fields }));
                  if (found) setCategory(found);
                }}
              />
            </span>
            <input
              className="input"
              aria-label="Бренд"
              value={form.brand}
              onChange={(e) => set("brand", e.target.value)}
              placeholder="напр. Nike"
            />
          </div>
          <Field label="Модель">
            <input className="input" value={form.model} onChange={(e) => set("model", e.target.value)} placeholder="напр. Air Max 95" />
          </Field>
          <Field label="Размер">
            <input className="input" value={form.size} onChange={(e) => set("size", e.target.value)} placeholder="напр. 42 или L" />
          </Field>
          <Field label="Корейский размер" hint="Если есть: 265, 95, 100">
            <input className="input" value={form.size_kr} onChange={(e) => set("size_kr", e.target.value)} placeholder="напр. 265" />
          </Field>
          <Field label="Ссылка" hint="Видите только вы">
            <input className="input" value={form.source_url} onChange={(e) => set("source_url", e.target.value)} placeholder="https://" />
          </Field>
          <div className="full">
            <Field label="Категория" group>
              <CategoryPicker value={category} onChange={setCategory} />
            </Field>
          </div>
          <Field label="Закупка">
            <MoneyInput value={purchase} onChange={setPurchase} />
          </Field>
          <Field label="Цена для клиента">
            <MoneyInput value={price} onChange={setPrice} />
          </Field>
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
          <div className="full">
            <Field label="Магазин" hint="Видите только вы" group>
              <ShopPicker value={shop} onChange={setShop} />
            </Field>
          </div>
          <div className="full card pad">
            <Switch
              checked={buyNow}
              onChange={setBuyNow}
              label="Сразу выкупить"
              hint={buyNow && canBuy ? `Спишется ${krw(price)}${balance !== null ? ` · баланс станет ${krw(balance - (price ?? 0))}` : ""}` : "Статус «Выкуплен», цена клиенту спишется с баланса"}
            />
          </div>
        </div>
        <div className="actions" style={{ display: "flex", gap: 8, marginTop: 18 }}>
          <button className="btn ghost" onClick={() => navigate(-1)}>
            Отмена
          </button>
          <button className="btn primary grow" disabled={create.isPending || (buyNow && !canBuy)} onClick={submit}>
            {create.isPending ? "Сохраняем…" : buyNow ? "Создать и выкупить" : "Создать заказ"}
          </button>
        </div>
      </div>
    </>
  );
}

const adminShipment = (id: string) => <AdminShipmentDetails id={id} />;

/** «Отправки» list (or, on a wide screen, the list beside a shipment). */
function AdminShipmentsPage({ route }: { route?: boolean }) {
  const wide = useWide();
  const [creating, setCreating] = useState(false);
  const newButton = (
    <button className="btn small primary" onClick={() => setCreating(true)}>
      <Plus size={15} /> Новая
    </button>
  );
  return (
    <>
      {route ? (
        <ShipmentRoute detail={adminShipment} newButton={newButton} />
      ) : (
        <ShipmentsPage detail={adminShipment} newButton={newButton} />
      )}
      {/* A round «+» above the menu (the owner, 23.10.2026); on a wide screen «Новая» sits over the list. */}
      {!wide && !route && (
        <button className="fab" onClick={() => setCreating(true)} aria-label="Новая отправка" title="Новая отправка">
          <Plus size={22} />
        </button>
      )}
      {creating && <NewShipmentFlow onClose={() => setCreating(false)} />}
    </>
  );
}

/** «⋯» in the balance card (the owner, 23.10.2026): send the balance picture
 * (operations since the last top-up) or make an adjustment. */
function useBalanceShare() {
  const overview = useOverview();
  const history = useTransactions();
  return useShare(async () => {
    if (!overview.data || !history.data) throw new Error("Баланс ещё загружается");
    return balancePicture(overview.data.balance, sinceLastDeposit(history.data.items));
  }, "balance.png");
}

function BalanceMore({ onAdjust }: { onAdjust: () => void }) {
  const { start, ui } = useBalanceShare();
  return (
    <>
      <MoreMenu
        label="Ещё"
        buttonClassName="balance-btn"
        items={[
          { label: "Отправить баланс", icon: Send, onClick: start },
          { label: "Корректировка", icon: SlidersHorizontal, onClick: onAdjust },
        ]}
      />
      {ui}
    </>
  );
}

/** Wide screen: the same actions as text buttons above the history (the owner, 27.10.2026). */
function FinanceToolbar({ onSheet }: { onSheet: (kind: "deposit" | "adjust") => void }) {
  const { start, busy, ui } = useBalanceShare();
  return (
    <>
      <button className="btn" onClick={start} disabled={busy}>
        <Send size={16} /> Отправить баланс
      </button>
      <button className="btn" onClick={() => onSheet("adjust")}>
        <SlidersHorizontal size={16} /> Корректировка
      </button>
      <button className="btn primary" onClick={() => onSheet("deposit")}>
        <Plus size={16} /> Пополнить
      </button>
      {ui}
    </>
  );
}

function FinancePage() {
  const [sheet, setSheet] = useState<"deposit" | "adjust" | null>(null);
  return (
    <>
      {/* Two round buttons in the balance card (the owner, 23.10.2026). */}
      <BalancePage
        actions={
          <>
            <button className="balance-btn primary" onClick={() => setSheet("deposit")} aria-label="Пополнить" title="Пополнить">
              <Plus size={18} />
            </button>
            <BalanceMore onAdjust={() => setSheet("adjust")} />
          </>
        }
        toolbar={<FinanceToolbar onSheet={setSheet} />}
      />
      {sheet && <MoneySheet kind={sheet} onClose={() => setSheet(null)} />}
    </>
  );
}

const RECIPIENTS: { value: NotifyRecipient; label: string }[] = [
  { value: "off", label: "Выключены" },
  { value: "admins", label: "Только мне" },
  { value: "client", label: "Клиенту" },
  { value: "both", label: "Мне и клиенту" },
];

const LEVELS: { value: NotifyLevel; label: string }[] = [
  { value: "important", label: "Только важные" },
  { value: "all", label: "Все" },
];

function NotificationsCard({ settings }: { settings: NotificationSettings }) {
  const toast = useToast();
  const save = useSetNotifications();
  const change = (body: { recipient?: NotifyRecipient; level?: NotifyLevel }) =>
    save.mutate(body, {
      onSuccess: () => toast("Сохранено"),
      onError: (e) => toast(errorText(e), "error"),
    });
  const on = settings.recipient !== "off";
  return (
    <div className="card pad stack">
      <h3>Уведомления в Telegram</h3>
      <div className="small muted">
        Бот пишет в личку о том же, что появляется в колокольчике: без закупочных цен и внутренних
        комментариев. «Только мне» — чтобы проверить, как это выглядит, до того как включить клиенту.
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <div className="small muted">Кому</div>
        <div className="chips" style={{ flexWrap: "wrap" }}>
          {RECIPIENTS.map((r) => (
            <button
              key={r.value}
              className={`chip${settings.recipient === r.value ? " active" : ""}`}
              disabled={save.isPending}
              onClick={() => settings.recipient !== r.value && change({ recipient: r.value })}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {on && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="small muted">Что отправлять</div>
          <div className="chips">
            {LEVELS.map((l) => (
              <button
                key={l.value}
                className={`chip${settings.level === l.value ? " active" : ""}`}
                disabled={save.isPending}
                onClick={() => settings.level !== l.value && change({ level: l.value })}
              >
                {l.label}
              </button>
            ))}
          </div>
          <div className="tiny faint">
            Важные: отмена, перезаказ, отправка, стоимость доставки, корректировка баланса, «требует внимания».
          </div>
        </div>
      )}
      {(settings.recipient === "client" || settings.recipient === "both") && !settings.client_has_telegram && (
        <div className="banner warning small">У клиента не указан Telegram ID — отправлять некому.</div>
      )}
      {on && !settings.bot_running && (
        <div className="banner warning small">
          Бот сейчас не запущен на сервере — уведомления уйдут, когда он заработает (если прошло меньше суток).
        </div>
      )}
      {on && settings.last_error && (
        <div className="banner negative small">
          Последняя отправка не удалась: {settings.last_error}
          {settings.last_error_at ? ` · ${dateTime(settings.last_error_at)}` : ""}
        </div>
      )}
      {on && settings.last_sent_at && !settings.last_error && (
        <div className="tiny faint">Последнее уведомление отправлено {dateTime(settings.last_sent_at)}</div>
      )}
      {on && (
        <div className="tiny faint">
          Получатель должен хотя бы раз открыть бота в личке и нажать «Start» — иначе Telegram не даёт боту
          написать первым.
        </div>
      )}
    </div>
  );
}

function SettingsPage({ onLeaveDemo }: { onLeaveDemo?: () => void }) {
  const toast = useToast();
  const settings = useSettings();
  const setRate = useSetRate();
  const [rate, setRateValue] = useState<number | null>(null);
  const current = settings.data?.krw_per_usd ?? null;
  return (
    <>
      <div className="stack settings-grid">
        <AppearanceSettings />
        <HomeScreenCard />
        <div className="card pad stack">
          <h3>Как видит клиент</h3>
          <button className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setClientPreview(true)}>
            <Eye size={16} /> Посмотреть как клиент
          </button>
        </div>
        <PinSettings />
        <UpdateCard />
        <div className="card pad stack">
          <h3>Курс KRW / USD</h3>
          <div className="small muted">
            Баланс в долларах = баланс в вонах ÷ курс. Сейчас:{" "}
            <b className="num">{current ? `1 $ = ${current.toLocaleString("en-US")} ₩` : "не задан"}</b>
            {settings.data?.updated_at ? ` · ${dateTime(settings.data.updated_at)}` : ""}
          </div>
          <div className="row">
            <div className="grow">
              <MoneyInput value={rate} onChange={setRateValue} placeholder={current ? String(current) : "1350"} />
            </div>
            <button
              className="btn primary"
              disabled={!rate || setRate.isPending}
              onClick={() =>
                setRate.mutate(rate!, {
                  onSuccess: () => {
                    toast("Курс обновлён");
                    setRateValue(null);
                  },
                  onError: (e) => toast(errorText(e), "error"),
                })
              }
            >
              Сохранить
            </button>
          </div>
        </div>
        {settings.data?.notifications && <NotificationsCard settings={settings.data.notifications} />}
        <div className="card pad stack">
          <h3>Фото</h3>
          <div className="small muted">
            {settings.data?.uploads_enabled
              ? "Загрузка фото включена: изображения сжимаются в WebP и хранятся отдельно от базы."
              : "Хранилище фото не настроено."}
          </div>
        </div>
        {onLeaveDemo && (
          <button className="btn ghost" onClick={onLeaveDemo}>
            Демо: сменить роль
          </button>
        )}
      </div>
    </>
  );
}

function AdminShipmentDetails({ id }: { id: string }) {
  const [editing, setEditing] = useState<Shipment | null>(null);
  return (
    <>
      <ShipmentDetailsPage
        id={id}
        onEdit={(shipment, orders) => (
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <ShipmentSplitButton shipment={shipment} orders={orders} />
            <ShipmentDeliveredButton orders={orders} />
            <EditButton onClick={() => setEditing(shipment)} />
            <ShareButton make={() => shipmentPicture(shipment, orders)} name={`${shipment.tracking_code ?? shipment.id}.png`} />
          </div>
        )}
      />
      {editing && <ShipmentEditSheet shipment={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function AdminApp({ onLeaveDemo }: { onLeaveDemo?: () => void }) {
  const showcase = isShowcasePath(useLocation().pathname);
  return (
    <Shell
      nav={showcase ? SHOWCASE_NAV : NAV}
      title="Buyer CRM"
      homes={["/", "/showcase"]}
      switcher={<ModeSwitch showcase={showcase} />}
    >
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/orders" element={<AdminOrdersPage />} />
        <Route path="/orders/new" element={<NewOrderPage />} />
        <Route path="/orders/:id" element={<OrderDetailsPage adminPanel={(order) => <OrderAdminPanel order={order} />} />} />
        <Route path="/shipments" element={<AdminShipmentsPage />} />
        <Route path="/shipments/:id" element={<AdminShipmentsPage route />} />
        <Route path="/finance" element={<FinancePage />} />
        <Route path="/showcase" element={<ShowcasePage />} />
        <Route path="/showcase/cart" element={<ShowcaseCartPage />} />
        <Route path="/showcase/:id" element={<ShowcaseItemPage />} />
        <Route path="/prep" element={<PrepPage />} />
        <Route path="/prep/:id" element={<PrepItemPage />} />
        <Route path="/stats" element={<ShowcaseStatsPage />} />
        <Route path="/profit" element={<ProfitPage />} />
        <Route path="/balance" element={<Navigate to="/finance" replace />} />
        <Route path="/settings" element={<SettingsPage onLeaveDemo={onLeaveDemo} />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
