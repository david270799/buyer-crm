import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { shrinkPhoto } from "../lib/shrink";
import { api, get, newIdempotencyKey, patch, post, put, query } from "./client";
import type {
  ArrivalResult,
  ShowcaseItem,
  Category,
  BalanceChange,
  CrmEvent,
  BulkResult,
  DeletePreview,
  DeleteResult,
  LinkImport,
  PhotoRecognition,
  LedgerItem,
  Me,
  NotificationSettings,
  NotifyLevel,
  NotifyRecipient,
  Order,
  OrderFilters,
  OrdersPage,
  OrderStatus,
  Overview,
  Shipment,
  ShipResult,
} from "./types";

export const keys = {
  me: ["me"] as const,
  overview: ["overview"] as const,
  orders: (filters: OrderFilters) => ["orders", filters] as const,
  order: (id: string) => ["order", id] as const,
  shipments: ["shipments"] as const,
  shipment: (id: string) => ["shipment", id] as const,
  transactions: ["transactions"] as const,
  settings: ["settings"] as const,
  unread: ["events", "unread"] as const,
  events: (important: boolean) => ["events", "feed", important] as const,
};

export const useConfig = () =>
  useQuery({ queryKey: ["config"], queryFn: () => get<{ demo: boolean }>("/api/config") });

export const useMe = (enabled: boolean) =>
  useQuery({ queryKey: keys.me, queryFn: () => get<Me>("/api/me"), enabled, retry: false });

export const useOverview = () =>
  useQuery({ queryKey: keys.overview, queryFn: () => get<Overview>("/api/overview") });

export const useOrders = (filters: OrderFilters) =>
  useQuery({
    queryKey: keys.orders(filters),
    queryFn: () =>
      get<OrdersPage>(
        `/api/orders${query({
          status: filters.status,
          q: filters.q,
          attention: filters.attention,
          stuck: filters.stuck,
          problem: filters.problem,
          sort: filters.sort,
          offset: filters.offset,
          limit: filters.limit,
        })}`,
      ),
    placeholderData: (previous) => previous,
  });

export const useOrder = (id: string) =>
  useQuery({
    queryKey: keys.order(id),
    queryFn: () =>
      get<{ order: Order; shipment: Shipment | null; history: CrmEvent[] }>(
        `/api/orders/${encodeURIComponent(id)}`,
      ),
  });

export const useShipments = () =>
  useQuery({
    queryKey: keys.shipments,
    queryFn: () => get<{ items: Shipment[] }>("/api/shipments?limit=100"),
  });

export const useShipment = (id: string) =>
  useQuery({
    queryKey: keys.shipment(id),
    queryFn: () =>
      get<{ shipment: Shipment; orders: Order[] }>(`/api/shipments/${encodeURIComponent(id)}`),
  });

export type HistoryKind = "deposit" | "order" | "shipping";

export const useTransactions = (kind?: HistoryKind) =>
  useQuery({
    queryKey: kind ? [...keys.transactions, kind] : keys.transactions,
    queryFn: () => get<{ items: LedgerItem[] }>(`/api/transactions${query({ limit: 100, kind })}`),
  });

export interface ProfitItem {
  id: string;
  amount_krw: number;
  comment: string | null;
  created_at: string | null;
}

/** The admin's extra profit: never shown to the client, never touches the balance. */
export const useProfit = () =>
  useQuery({
    queryKey: ["profit"] as const,
    queryFn: () => get<{ items: ProfitItem[] }>("/api/finance/profit"),
  });

export interface ProfitLine {
  amount_krw: number;
  at: string | null;
  comment: string | null;
  order: Order | null;
}

/** What the dashboard profit is made of: orders' profit + extra profit entries. */
export const useProfitLines = (period: "month" | "all" | "range", from = "", to = "") =>
  useQuery({
    queryKey: ["profit-lines", period, from, to] as const,
    queryFn: () => {
      const q = new URLSearchParams({ period });
      if (period === "range" && from) q.set("from", from);
      if (period === "range" && to) q.set("to", to);
      return get<{ total_krw: number; items: ProfitLine[] }>(`/api/finance/profit-lines?${q}`);
    },
  });

export const useAddProfit = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: { amount_krw: number; comment: string | null; idempotency_key: string }) =>
      post<{ entry: ProfitItem; already_done: boolean }>("/api/finance/profit", body),
    onSuccess: refresh,
  });
};

/** Admin PIN for the Mini App (0 = none). */
export const useSecurity = () =>
  useQuery({
    queryKey: ["security"] as const,
    queryFn: () => get<{ pin_set: boolean; pin_length: number }>("/api/security"),
    retry: false,
  });

export const useSettings = () =>
  useQuery({
    queryKey: keys.settings,
    queryFn: () =>
      get<{
        krw_per_usd: number | null;
        updated_at: string | null;
        uploads_enabled: boolean;
        recognition_enabled?: boolean;
        notifications: NotificationSettings;
      }>("/api/settings"),
  });

export const useUnread = () =>
  useQuery({
    queryKey: keys.unread,
    queryFn: () => get<{ important: number; total: number; seen_at: string | null }>("/api/events/unread"),
    refetchInterval: 30_000,
  });

const EVENTS_PAGE = 30;

export const useEvents = (important: boolean) =>
  useInfiniteQuery({
    queryKey: keys.events(important),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      get<{ items: CrmEvent[] }>(
        `/api/events${query({ important: important || undefined, before: pageParam, limit: EVENTS_PAGE })}`,
      ),
    getNextPageParam: (last) =>
      last.items.length === EVENTS_PAGE ? (last.items[last.items.length - 1]?.created_at ?? null) : null,
  });

export const useMarkRead = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => post<{ ok: boolean }>("/api/events/read"),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.unread }),
  });
};

// --- mutations ---------------------------------------------------------------

function useInvalidateAll() {
  const client = useQueryClient();
  // Every write can change the balance, counts and lists: refresh everything.
  return () => client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "config" && q.queryKey[0] !== "me" });
}

export interface NewOrderInput {
  brand?: string | null;
  model?: string | null;
  size?: string | null;
  size_kr?: string | null;
  source_url?: string | null;
  shop?: string | null;
  category?: Category | null;
  photo_url?: string | null;
  thumbnail_url?: string | null;
  purchase_price?: number | null;
  client_price?: number | null;
  client_comment?: string | null;
  internal_comment?: string | null;
  attention_required?: boolean;
  buy_now?: boolean;
}

export const useCreateOrder = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: NewOrderInput) =>
      post<{ order: Order; change: BalanceChange | null }>("/api/orders", body),
    onSuccess: refresh,
  });
};

export const useUpdateOrder = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: Partial<NewOrderInput>) => patch<{ order: Order }>(`/api/orders/${id}`, body),
    onSuccess: refresh,
  });
};

export const useBuy = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: { purchase_price: number; client_price: number; shop?: string | null }) =>
      post<{ order: Order; already_done: boolean; change: BalanceChange | null }>(
        `/api/orders/${id}/buy`,
        body,
      ),
    onSuccess: refresh,
  });
};

export const useRebuy = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: {
      purchase_price: number;
      client_price: number;
      source_url?: string | null;
      shop?: string | null;
      reason?: string | null;
    }) =>
      post<{ order: Order; already_done: boolean; change: BalanceChange | null }>(
        `/api/orders/${id}/rebuy`,
        body,
      ),
    onSuccess: refresh,
  });
};

export const useCancel = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: () =>
      post<{ order: Order; already_done: boolean; refunded_krw: number; change: BalanceChange | null }>(
        `/api/orders/${id}/cancel`,
      ),
    onSuccess: refresh,
  });
};

export const useBulkStatus = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: { order_ids: string[]; status: OrderStatus }) =>
      post<BulkResult>("/api/orders/bulk/status", body),
    onSuccess: refresh,
  });
};

export const useBulkUpdate = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: {
      order_ids: string[];
      client_comment?: string | null;
      internal_comment?: string | null;
      attention_required?: boolean;
    }) => post<BulkResult>("/api/orders/bulk/update", body),
    onSuccess: refresh,
  });
};

export const useBulkDiscount = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: { order_ids: string[]; percent: number; idempotency_key: string }) =>
      post<{
        updated: { order_id: string; old_price: number; new_price: number }[];
        unchanged: string[];
        not_found: string[];
        skipped: { order_id: string; reason: string }[];
        refunded_krw: number;
        change: BalanceChange | null;
      }>("/api/orders/bulk/discount", body),
    onSuccess: refresh,
  });
};

export const useDeletePreview = (ids: string[]) =>
  useQuery({
    queryKey: ["delete-preview", ids] as const,
    queryFn: () => post<DeletePreview>("/api/orders/bulk/delete/preview", { order_ids: ids }),
    gcTime: 0,
  });

export const useDeleteOrders = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (ids: string[]) => post<DeleteResult>("/api/orders/bulk/delete", { order_ids: ids }),
    onSuccess: refresh,
  });
};

export interface ShipmentInput {
  tracking_code?: string | null;
  box_number?: string | null;
  weight_kg?: number | null;
  shipping_cost_krw?: number | null;
  shipment_date?: string | null;
  comment?: string | null;
  photo_url?: string | null;
  thumbnail_url?: string | null;
  photos?: { photo_url: string; thumbnail_url: string | null }[];
  watch_count?: number;
  cargo_credit?: boolean;
  cargo_debt_krw?: number | null;
}

/** What the admin owes the cargo company (the owner, 27.12.2026). */
export const useCargoDebt = () =>
  useQuery({
    queryKey: ["cargo-debt"],
    queryFn: () => get<{ total_krw: number; items: Shipment[] }>("/api/cargo-debt"),
  });

export const usePayCargoDebt = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (shipment_ids: string[]) => post<{ paid: string[] }>("/api/cargo-debt/paid", { shipment_ids }),
    onSuccess: refresh,
  });
};

export const useCreateShipment = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: ShipmentInput & { order_ids: string[] }) => post<ShipResult>("/api/shipments", body),
    onSuccess: refresh,
  });
};

export const useUpdateShipment = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: ShipmentInput) =>
      patch<{ shipment: Shipment; change: BalanceChange | null; watch_change: BalanceChange | null }>(
        `/api/shipments/${id}`,
        body,
      ),
    onSuccess: refresh,
  });
};

export const useDuplicateOrder = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (count: number) => post<{ items: Order[] }>(`/api/orders/${id}/duplicate`, { count }),
    onSuccess: refresh,
  });
};

/** The client's only write: the parcel arrived («Доставлено»). */
export const useShipmentDelivered = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (id: string) => post<{ updated: string[] }>(`/api/shipments/${id}/delivered`, {}),
    onSuccess: refresh,
  });
};

export const useSplitShipment = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: { order_ids: string[]; tracking_code?: string | null }) =>
      post<{ shipment: Shipment }>(`/api/shipments/${id}/split`, body),
    onSuccess: refresh,
  });
};

export const useMoney = (kind: "deposit" | "adjust") => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: { amount_krw: number; comment?: string | null; idempotency_key?: string }) =>
      post<{ entry: LedgerItem; already_done: boolean }>(`/api/finance/${kind}`, {
        ...body,
        idempotency_key: body.idempotency_key ?? newIdempotencyKey(),
      }),
    onSuccess: refresh,
  });
};

export const useSetRate = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (krw_per_usd: number) => put<{ krw_per_usd: number }>("/api/settings/rate", { krw_per_usd }),
    onSuccess: refresh,
  });
};

interface ArrivalPhoto {
  photo_url: string;
  thumbnail_url: string | null;
}

/** «Пришло на склад»: the warehouse photo → size check, review, «На складе». */
export const useArrival = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (body: ArrivalPhoto & { extra: ArrivalPhoto[] }) =>
      post<ArrivalResult>(`/api/orders/${id}/arrival`, body),
    onSuccess: refresh,
  });
};

/** Warehouse photos deleted or added by hand (06.12.2026); the first is the main one. */
export const useArrivalPhotos = (id: string) => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (photos: { photo_url: string; thumbnail_url: string | null }[]) =>
      put<{ order: Order }>(`/api/orders/${id}/arrival-photos`, { photos }),
    onSuccess: refresh,
  });
};

/** The shop bubbles of the buy form (admin). */
export const useShops = () =>
  useQuery({ queryKey: ["shops"], queryFn: () => get<{ names: string[]; frequent: string[] }>("/api/settings/shops") });

export const useSetShops = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (names: string[]) => put<{ names: string[] }>("/api/settings/shops", { names }),
    onSuccess: (data) =>
      client.setQueryData<{ names: string[]; frequent: string[] }>(["shops"], (old) => ({ frequent: old?.frequent ?? [], ...data })),
  });
};

export const useSetNotifications = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { recipient?: NotifyRecipient; level?: NotifyLevel }) =>
      put<NotificationSettings>("/api/settings/notifications", body),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.settings }),
  });
};

/** Gemini reads an uploaded photo; the answer only fills the form, nothing is saved. */
export function recognizeLink(url: string): Promise<LinkImport> {
  return post<LinkImport>("/api/recognize-link", { url });
}

export function recognizePhoto(photo_url: string): Promise<PhotoRecognition> {
  return post<PhotoRecognition>("/api/recognize", { photo_url });
}

/** «Из прошлого заказа» (28.11.2026): earlier orders of the same brand with a photo. */
/** Without `orderId` (a new order) the brand typed in the form is used. */
export function useSimilarOrders(orderId: string | undefined, q: string, brand: string) {
  return useQuery({
    queryKey: ["orders", orderId ?? `new:${brand}`, "similar", q],
    queryFn: () =>
      get<{ items: Order[] }>(
        orderId
          ? `/api/orders/${orderId}/similar${query({ q: q.trim() })}`
          : `/api/similar-orders${query({ q: q.trim(), brand: brand.trim() })}`,
      ),
    staleTime: 30_000,
  });
}

const UPLOAD_TIMEOUT_MS = 90_000;

/** A photo to the server: made smaller on the phone first, and given up after
 * 90 s with a clear message instead of «Загружаем…» forever (11.12.2026). */
export async function uploadImage(file: File): Promise<{ photo_url: string; thumbnail_url: string }> {
  const photo = await shrinkPhoto(file);
  const form = new FormData();
  form.append("file", photo, photo === file ? file.name : "photo.jpg");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  try {
    return await api("/api/images", { method: "POST", body: form, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("Фото не загрузилось за 90 секунд — проверьте интернет и попробуйте ещё раз.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// --- «Витрина» (test mode: admin only) -----------------------------------------

const showcaseKey = ["showcase"] as const;

export const useShowcase = (status?: ShowcaseItem["status"]) =>
  useQuery({
    queryKey: [...showcaseKey, "list", status ?? "all"],
    queryFn: () => get<{ items: ShowcaseItem[] }>(`/api/showcase${query({ status })}`),
  });

export const useShowcaseItem = (id: string) =>
  useQuery({
    queryKey: [...showcaseKey, "item", id],
    queryFn: () => get<{ item: ShowcaseItem }>(`/api/showcase/${id}`),
  });

function useShowcaseRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: showcaseKey });
}

export const useShowcaseAdd = () => {
  const refresh = useShowcaseRefresh();
  return useMutation({
    mutationFn: (url: string) => post<{ item: ShowcaseItem }>("/api/showcase", { url }),
    onSuccess: refresh,
  });
};

export type ShowcasePatch = Partial<
  Pick<
    ShowcaseItem,
    | "shop_price_krw"
    | "official_price_krw"
    | "client_price_override"
    | "markup_type"
    | "markup_value"
    | "brand"
    | "model"
    | "shop"
    | "category"
  >
> & { sizes?: string[]; photos?: { photo_url: string; thumbnail_url: string | null }[] };

export const useShowcasePatch = (id: string) => {
  const refresh = useShowcaseRefresh();
  return useMutation({
    mutationFn: (body: ShowcasePatch) => patch<{ item: ShowcaseItem }>(`/api/showcase/${id}`, body),
    onSuccess: refresh,
  });
};

export const useShowcaseAction = (id: string) => {
  const refresh = useShowcaseRefresh();
  return useMutation({
    mutationFn: (
      action: "refresh" | "like" | "delete" | "official" | "photos/search" | "status/published" | "status/hidden" | "status/draft",
    ) =>
      post<{ item?: ShowcaseItem; liked?: boolean; ok?: boolean; found?: number }>(`/api/showcase/${id}/${action}`),
    onSuccess: refresh,
  });
};

/** «Отправить уведомление»: tell the client the showcase was updated (02.11.2026). */
export const useShowcaseAnnounce = () =>
  useMutation({
    mutationFn: () => post<{ new: number; client_has_telegram: boolean }>("/api/showcase/announce"),
  });

/** Delete the chosen cards, or all of them (the owner, 02.11.2026). */
export const useShowcaseDeleteMany = () => {
  const refresh = useShowcaseRefresh();
  return useMutation({
    mutationFn: (ids: string[]) => post<{ deleted: number }>("/api/showcase/delete-many", { ids }),
    onSuccess: refresh,
  });
};

export const useShowcaseOrder = () => {
  const refresh = useInvalidateAll();
  return useMutation({
    mutationFn: (items: { item_id: string; size: string | null; color?: string | null }[]) =>
      post<{ items: Order[] }>("/api/showcase/order", { items }),
    onSuccess: refresh,
  });
};

export type ShowcaseStatKind = "view" | "like" | "unlike" | "order";

/** «Статистика» витрины: raw rows, the page adds them up and filters. */
export interface ShowcaseStats {
  items: Record<string, { title: string; thumbnail_url: string | null }>;
  /** Per viewer and card: opens and ♥. */
  cards: { viewer: string; item_id: string; views: number; liked: boolean; last_at: string | null }[];
  /** Opens, ♥ and orders, newest first. */
  history: {
    kind: ShowcaseStatKind;
    viewer: string | null;
    item_id: string | null;
    at: string | null;
    order_id?: string;
    size?: string | null;
  }[];
  viewers: { viewer: string; label: string }[];
}

export const useShowcaseStats = () =>
  useQuery({
    queryKey: [...showcaseKey, "stats"],
    queryFn: () => get<ShowcaseStats>("/api/showcase-stats"),
  });

/** A card was opened (counted for «Статистика»). */
export function markShowcaseViewed(id: string): void {
  post(`/api/showcase/${id}/view`).catch(() => undefined);
}

/* «Обновить CRM» (21.10.2026): the server's updater runs git pull + rebuild. */
export interface UpdateStatus {
  installed: boolean;
  requested?: boolean;
  state?: "idle" | "running" | "done" | "failed";
  started_at?: string | null;
  finished_at?: string | null;
  before?: string | null;
  after?: string | null;
  log?: string;
}

/** Checked again every few seconds only while an update is under way. */
export const useUpdateStatus = (watching: boolean) =>
  useQuery({
    queryKey: ["system-update"],
    queryFn: () => get<UpdateStatus>("/api/system/update"),
    refetchInterval: watching ? 5000 : false,
    retry: watching ? true : 1,
  });

export const useRequestUpdate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<UpdateStatus>("/api/system/update"),
    onSuccess: (data) => qc.setQueryData(["system-update"], data),
  });
};
