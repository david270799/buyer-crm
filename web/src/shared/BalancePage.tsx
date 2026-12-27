import { type ReactNode, useState } from "react";

import { type HistoryKind, useOverview, useTransactions } from "../api/hooks";
import { BalanceCard, BalanceStrip, History, HistoryTable } from "../components/money";
import { Empty, ErrorState, Loading, Seg } from "../components/ui";

const KINDS: { value: HistoryKind | "all"; label: string }[] = [
  { value: "all", label: "Всё" },
  { value: "deposit", label: "Пополнения" },
  { value: "order", label: "Заказы" },
  { value: "shipping", label: "Доставка" },
];

export function BalancePage({
  actions,
  toolbar,
  extra,
  filter,
}: {
  /** Buttons inside the balance card (phone). */
  actions?: ReactNode;
  /** The same actions as text buttons above the history (wide screen). */
  toolbar?: ReactNode;
  /** Shown between the balance card and the history (admin: own profit). */
  extra?: ReactNode;
  /** «Всё / Пополнения / Заказы / Доставка» above the history (the owner, 27.12.2026). */
  filter?: boolean;
}) {
  const [kind, setKind] = useState<HistoryKind | "all">("all");
  const overview = useOverview();
  const history = useTransactions();
  const filtered = useTransactions(kind === "all" ? undefined : kind);
  const shown = kind === "all" ? history : filtered;
  const picker = filter && <Seg label="Что показать" value={kind} options={KINDS} onChange={setKind} />;
  const historyState = shown.isLoading ? (
    <Loading rows={5} height={64} />
  ) : shown.error || !shown.data ? (
    <ErrorState error={shown.error} onRetry={shown.refetch} />
  ) : kind !== "all" && !shown.data.items.length ? (
    <Empty title="Таких операций нет" />
  ) : null;
  return (
    <>
      <div className="only-mobile">
        {overview.data ? <BalanceCard balance={overview.data.balance} actions={actions} /> : overview.isLoading ? <Loading rows={1} height={110} /> : null}
        {extra}
        <div className="section" style={filter ? { marginTop: 14 } : undefined}>
          {picker}
          {historyState ?? <History items={shown.data!.items} />}
        </div>
      </div>
      {/* Wide screen (variant 1, the owner, 27.10.2026): a strip with the month
          totals, then a statement-like table. */}
      <div className="only-desktop">
        {overview.data ? <BalanceStrip balance={overview.data.balance} items={history.data?.items ?? []} /> : <Loading rows={1} height={120} />}
        {extra}
        <div className="ledger-bar">
          {picker ? <div style={{ width: 420 }}>{picker}</div> : <div className="cap">История операций</div>}
          {toolbar && <div className="row" style={{ gap: 8 }}>{toolbar}</div>}
        </div>
        {historyState ?? <HistoryTable items={shown.data!.items} />}
      </div>
    </>
  );
}
