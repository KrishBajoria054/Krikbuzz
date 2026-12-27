import { useEffect, useState } from "react";
import { Clock3, Download, RotateCw, WifiOff } from "lucide-react";

export function Install() {
  const [offer, setOffer] = useState(null);
  useEffect(() => {
    function available(event) {
      event.preventDefault();
      setOffer(event);
    }
    const installed = () => setOffer(null);
    window.addEventListener("beforeinstallprompt", available);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", available);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  if (!offer) return null;
  return (
    <button className="icon install" title="Install Krikbuzz" aria-label="Install Krikbuzz"
      onClick={() => { offer.prompt(); setOffer(null); }}>
      <Download />
    </button>
  );
}

export function OfflineNotice({ score, retry, status }) {
  const last = score?.last?.createdAt;
  const delayed = status === "stale";
  const Icon = delayed ? Clock3 : WifiOff;
  const title = delayed ? "Score updates delayed" : status === "offline" ? "You’re offline" :
    status === "failed" ? "Offline scorecard" : "Reconnecting…";
  return (
    <div className="notice saved-score" role="status">
      <Icon size={20} aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        {score ? (
          <span>
            {last ? <>Last ball <time dateTime={last}>{new Date(last).toLocaleString(undefined, {
              day: "numeric", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit",
            })}</time></> : "Waiting for the first ball"}
            {" · "}Updates resume automatically
          </span>
        ) : <span>Connect once to save a scorecard on this device.</span>}
      </div>
      <button onClick={retry}><RotateCw size={15} />Retry</button>
    </div>
  );
}
