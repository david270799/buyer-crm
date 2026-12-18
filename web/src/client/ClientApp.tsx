import { AlertTriangle, Home, Package, Settings, ShoppingBag, Truck, Wallet } from "lucide-react";
import { Link, Navigate, Route, Routes } from "react-router-dom";

import { useOrders, useOverview } from "../api/hooks";
import type { OrderFilters } from "../api/types";
import { type NavItem, Shell } from "../components/Layout";
import { BalanceCard } from "../components/money";
import { OrderCard } from "../components/orders";
import { Empty, ErrorState, Loading, useDebounced } from "../components/ui";
import { plural } from "../lib/format";
import { AppearanceSettings } from "../shared/AppearanceSettings";
import { HomeScreenTile } from "../shared/HomeScreenTile";
import { BalancePage } from "../shared/BalancePage";
import {
  AttentionButton,
  SearchButton,
  SearchField,
  SortSelect,
  StatusChips,
  StatusPipeline,
  useOrderFilters,
  useOrderSort,
  useOrdersView,
  useSearchToggle,
  ViewToggle,
} from "../shared/filters";
import { NotificationsPage } from "../shared/NotificationsPage";
import { OrderDetailsPage } from "../shared/OrderDetailsPage";
import { ShipmentRoute, ShipmentsPage } from "../shared/ShipmentsPages";
import { ShowcaseCartPage, ShowcaseClientMode, ShowcaseItemPage, ShowcasePage } from "../admin/Showcase";
import { hasSettingsButton } from "../telegram";

const NAV: NavItem[] = [
  { to: "/", label: "Главная", icon: Home },
  { to: "/orders", label: "Заказы", icon: Package },
  // «Витрина» for the client (the owner, 20.10.2026: out of test mode).
  { to: "/showcase", label: "Витрина", icon: ShoppingBag },
  { to: "/shipments", label: "Отправки", icon: Truck },
  { to: "/balance", label: "Баланс", icon: Wallet },
];

// Settings hold only the look, so they sit behind a gear in the top bar: the
// bottom bar keeps five tabs (more do not fit an iPhone width comfortably).
const settingsGear = (
  <Link to="/settings" className="bell" aria-label="Настройки">
    <Settings size={20} strokeWidth={1.8} />
  </Link>
);

function ClientSettings() {
  return (
    <div className="stack">
      <AppearanceSettings />
      <div className="set-tiles">
        <HomeScreenTile />
      </div>
    </div>
  );
}

function ClientHome() {
  const { data, error, isLoading, refetch } = useOverview();
  if (isLoading) return <Loading rows={3} height={110} />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  const attention = data.orders.attention_count;
  return (
    <div className="stack home-grid client" style={{ gap: 16 }}>
      <BalanceCard balance={data.balance} to="/balance" />
      {attention > 0 && (
        <Link to="/orders?attention=1" className="banner warning">
          <AlertTriangle size={18} />
          <div>
            {attention} {plural(attention, "заказ требует", "заказа требуют", "заказов требуют")} внимания
          </div>
        </Link>
      )}
      <StatusPipeline counts={data.orders.status_counts} />
      <div className="section" style={{ marginTop: 8 }}>
        <div className="section-head">
          <h2>Заказы</h2>
          <Link to="/orders">Все {data.orders.total} →</Link>
        </div>
        {data.recent.length ? (
          <div className="order-grid">
            {data.recent.map((order) => (
              <OrderCard key={order.id} order={order} />
            ))}
          </div>
        ) : (
          <Empty title="Заказов пока нет" />
        )}
      </div>
    </div>
  );
}

function ClientOrders() {
  const filters = useOrderFilters();
  const [sort, setSort] = useOrderSort(filters);
  const [view, setView] = useOrdersView();
  const [searching, setSearching] = useSearchToggle(filters.q);
  const q = useDebounced(filters.q);
  const request: OrderFilters = { status: filters.status, q, attention: filters.attention || undefined, sort, limit: 200 };
  const { data, error, isLoading, refetch } = useOrders(request);
  return (
    <>
      <div className="stack">
        <div className="filters">
          <SortSelect value={sort} onChange={setSort} />
          <ViewToggle value={view} onChange={setView} />
          <SearchButton open={searching} onToggle={() => setSearching(!searching)} />
          <AttentionButton
            active={filters.attention}
            onToggle={() => filters.update({ attention: filters.attention ? null : "1" })}
          />
        </div>
        {searching && (
          <SearchField
            value={filters.q}
            onChange={(q) => filters.update({ q })}
            onClose={() => setSearching(false)}
            placeholder="Поиск: бренд, модель, номер, трек"
          />
        )}
        <StatusChips value={filters.status} onChange={(s) => filters.update({ status: s || null, attention: null })} />
      </div>
      <div className="section">
        {isLoading ? (
          <Loading rows={4} height={200} />
        ) : error || !data ? (
          <ErrorState error={error} onRetry={refetch} />
        ) : !data.items.length ? (
          <Empty title="Ничего не найдено" hint="Попробуйте изменить фильтр или поиск." />
        ) : (
          <div className={view === "list" ? "order-rows card" : "order-grid"}>
            {data.items.map((order) => (
              <OrderCard key={order.id} order={order} compact={view === "list"} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export function ClientApp() {
  return (
    <Shell nav={NAV} title="Мои заказы" topActions={hasSettingsButton() ? undefined : settingsGear}>
      <ShowcaseClientMode value={true}>
      <Routes>
        <Route path="/" element={<ClientHome />} />
        <Route path="/orders" element={<ClientOrders />} />
        <Route path="/settings" element={<ClientSettings />} />
        <Route path="/orders/:id" element={<OrderDetailsPage />} />
        <Route path="/shipments" element={<ShipmentsPage />} />
        <Route path="/shipments/:id" element={<ShipmentRoute />} />
        <Route path="/balance" element={<BalancePage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/showcase" element={<ShowcasePage />} />
        <Route path="/showcase/cart" element={<ShowcaseCartPage />} />
        <Route path="/showcase/:id" element={<ShowcaseItemPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </ShowcaseClientMode>
    </Shell>
  );
}
