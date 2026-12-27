import { Send, SlidersHorizontal, BarChart3, ClipboardCheck, Eye, LayoutGrid, Package, Plus, Settings, ShoppingBag, Truck, Wallet } from "lucide-react";
import {
  PrepItemPage,
  PrepPage,
  ShowcaseCartPage,
  ShowcaseItemPage,
  ShowcasePage,
  ShowcaseStatsPage,
} from "./Showcase";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";

import { setClientPreview } from "../api/client";
import { useShare } from "../components/ShareButton";
import { balancePicture, sinceLastDeposit } from "../lib/shareCard";
import { AppearanceSettings } from "../shared/AppearanceSettings";
import { HomeScreenTile } from "../shared/HomeScreenTile";
import { useCreateOrder, useTransactions, useOverview, useSetNotifications, useSetRate, useSettings } from "../api/hooks";
import type { NotificationSettings, NotifyLevel, NotifyRecipient, Shipment } from "../api/types";
import { type NavItem, PageHead, Shell, useWide } from "../components/Layout";
import { BalanceCard } from "../components/money";
import { OrderCard } from "../components/orders";
import { MoreMenu, CountUp, Empty, ErrorState, errorText, Loading, MoneyInput, Seg, useClosingGuard, useKeyboardOpen, useToast } from "../components/ui";
import { dateTime, krw, shortDate } from "../lib/format";
import { BalancePage } from "../shared/BalancePage";
import { StatusPipeline } from "../shared/filters";
import { NotificationsPage } from "../shared/NotificationsPage";
import { OrderDetailsPage } from "../shared/OrderDetailsPage";
import { EditButton, ShipmentDetailsPage, ShipmentRoute, ShipmentsPage } from "../shared/ShipmentsPages";
import { OrderAdminPanel } from "./OrderAdminPanel";
import { OrderPhone } from "./OrderPhone";
import { DeskDashboard } from "./DeskDashboard";
import { AdminOrdersPage, ProblemBanner } from "./OrdersPage";
import { CargoDebtBar, ShipmentShareButton } from "./CargoDebt";
import { OrderFields, type OrderFormValue } from "./OrderFields";
import { PinSettings } from "./pin";
import { UpdateTile } from "./UpdateTile";
import { AppLogoutTile } from "./AppLogoutTile";
import { ProfitPage } from "./profit";
import { MoneySheet, NewShipmentFlow, ShipmentDeliveredButton, ShipmentSplitButton, ShipmentEditSheet, useBalance } from "./sheets";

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

const EMPTY_ORDER: OrderFormValue = {
  brand: "",
  model: "",
  size: "",
  size_kr: "",
  source_url: "",
  shop: null,
  category: null,
  client_comment: "",
  internal_comment: "",
  purchase_price: null,
  client_price: null,
  photo: { photo_url: null, thumbnail_url: null },
};

function NewOrderPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const create = useCreateOrder();
  const balance = useBalance();
  const [form, setForm] = useState(EMPTY_ORDER);
  const text = (v: string) => v.trim() || null;
  const price = form.client_price;
  const canBuy = form.purchase_price !== null && price !== null && price > 0;
  const { photo, ...typed } = form;
  const dirty = photo.photo_url !== null || Object.values(typed).some((v) => (typeof v === "string" ? v.trim() !== "" : v !== null));
  useClosingGuard(dirty && !create.isSuccess);
  useKeyboardOpen();
  const submit = (buyNow: boolean) =>
    create.mutate(
      {
        brand: text(form.brand),
        model: text(form.model),
        size: text(form.size),
        size_kr: text(form.size_kr),
        source_url: text(form.source_url),
        category: form.category,
        shop: form.shop,
        client_comment: text(form.client_comment),
        internal_comment: text(form.internal_comment),
        purchase_price: form.purchase_price,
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
    <div className="new-order">
      <PageHead title="Новый заказ" />
      <OrderFields value={form} onPatch={(patch) => setForm((f) => ({ ...f, ...patch }))} prices />
      <div className="action-space" />
      {createPortal(
        <div className="action-bar with-note">
          <div className="small muted num">
            {canBuy
              ? `Выкуп спишет ${krw(price)}${balance !== null ? ` · баланс станет ${krw(balance - (price ?? 0))}` : ""}`
              : "Для выкупа впишите обе цены"}
          </div>
          <button className="btn" disabled={create.isPending} onClick={() => submit(false)}>
            Создать
          </button>
          <button className="btn primary grow" disabled={create.isPending || !canBuy} onClick={() => submit(true)}>
            {create.isPending ? "Сохраняем…" : "Создать и выкупить"}
          </button>
        </div>,
        document.body,
      )}
    </div>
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
      {(wide || !route) && <CargoDebtBar />}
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
        filter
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
  { value: "off", label: "Выкл" },
  { value: "admins", label: "Мне" },
  { value: "client", label: "Клиенту" },
  { value: "both", label: "Обоим" },
];

const LEVELS: { value: NotifyLevel; label: string }[] = [
  { value: "important", label: "Важные" },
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
      <h3>Уведомления в личку</h3>
      <Seg
        label="Кому"
        value={settings.recipient}
        options={RECIPIENTS}
        disabled={save.isPending}
        onChange={(recipient) => change({ recipient })}
      />
      {on && (
        <Seg
          label="Что отправлять"
          value={settings.level}
          options={LEVELS}
          disabled={save.isPending}
          onChange={(level) => change({ level })}
        />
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
        <div className="card pad stack">
          <div className="set-head">
            <h3>Курс $</h3>
            {settings.data?.updated_at && <span className="small muted">обновлён {shortDate(settings.data.updated_at)}</span>}
          </div>
          <div className="row">
            <div className="grow">
              <MoneyInput value={rate} onChange={setRateValue} placeholder={current ? `1 $ = ${current.toLocaleString("en-US")} ₩` : "1350"} />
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
        <PinSettings />
        <div className="set-tiles">
          <HomeScreenTile />
          <button type="button" className="set-tile" onClick={() => setClientPreview(true)}>
            <Eye size={20} />
            <span>
              Как видит
              <br />
              клиент
            </span>
          </button>
          <UpdateTile />
          <AppLogoutTile />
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
            <ShipmentShareButton shipment={shipment} orders={orders} />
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
        <Route path="/orders/:id" element={<OrderDetailsPage adminPanel={(order) => <OrderAdminPanel order={order} />} phone={(...data) => <OrderPhone {...{ order: data[0], shipment: data[1], history: data[2] }} />} />} />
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
