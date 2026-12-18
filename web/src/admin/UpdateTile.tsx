import { Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { useRequestUpdate, useUpdateStatus } from "../api/hooks";
import { Confirm, errorText, Sheet, useToast } from "../components/ui";
import { dateTime, shortDate } from "../lib/format";

const COMMAND = "cd /opt/buyer-crm && git pull && bash deploy/install-updater.sh";

/** «Обновить CRM» (the owner, 21.10.2026): the same as
 * `git pull && docker compose up -d --build`, done by the server's updater
 * (deploy/install-updater.sh). The CRM goes off for a few minutes and comes back.
 * A small tile on «Настройки» since 18.12.2026; details only when something is wrong. */
export function UpdateTile() {
  const toast = useToast();
  const [waiting, setWaiting] = useState(false);
  const [asking, setAsking] = useState(false);
  const [details, setDetails] = useState(false);
  const status = useUpdateStatus(waiting);
  const request = useRequestUpdate();
  const data = status.data;
  const busy = Boolean(waiting || data?.requested || data?.state === "running");
  const missing = !status.isLoading && !data?.installed && !busy;
  const failed = !busy && data?.state === "failed";

  useEffect(() => {
    if (waiting && data && !data.requested && (data.state === "done" || data.state === "failed")) {
      setWaiting(false);
      toast(data.state === "done" ? "CRM обновлена" : "Обновление не удалось", data.state === "done" ? undefined : "error");
    }
  }, [waiting, data, toast]);

  const note = busy
    ? "обновляется…"
    : missing
      ? "не настроено"
      : failed
        ? "ошибка"
        : data?.state === "done" && data.finished_at
          ? shortDate(data.finished_at)
          : null;
  const Icon = busy ? Loader2 : failed || missing ? TriangleAlert : RefreshCw;

  return (
    <>
      <button
        type="button"
        className={`set-tile${failed ? " bad" : ""}`}
        disabled={busy || status.isLoading}
        onClick={() => (missing || failed ? setDetails(true) : setAsking(true))}
      >
        <Icon size={20} className={busy ? "spin" : undefined} />
        <span>
          Обновить
          <br />
          {note ? <span className="tiny faint">{note}</span> : "CRM"}
        </span>
      </button>
      {asking && (
        <Confirm
          title="Обновить CRM?"
          text="Бот и Mini App выключатся на 3–10 минут, потом страница сама обновится."
          confirmLabel="Обновить"
          busy={request.isPending}
          onClose={() => setAsking(false)}
          onConfirm={() =>
            request.mutate(undefined, {
              onSuccess: () => {
                setAsking(false);
                setWaiting(true);
              },
              onError: (e) => {
                setAsking(false);
                toast(errorText(e), "error");
              },
            })
          }
        />
      )}
      {details && (
        <Sheet title="Обновление CRM" onClose={() => setDetails(false)}>
          {missing ? (
            <div className="small">
              Кнопка заработает после одной команды на сервере:
              <pre className="update-log">{COMMAND}</pre>
            </div>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              <div className="small negative">
                Не удалось {dateTime(data?.finished_at)} — CRM работает на прежней версии.
              </div>
              {data?.log && <pre className="update-log">{data.log}</pre>}
              {data?.installed && (
                <button
                  className="btn primary"
                  onClick={() => {
                    setDetails(false);
                    setAsking(true);
                  }}
                >
                  <RefreshCw size={16} /> Попробовать ещё раз
                </button>
              )}
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}
