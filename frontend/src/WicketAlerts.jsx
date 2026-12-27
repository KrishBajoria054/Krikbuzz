import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, BellRing } from "lucide-react";
import { Dialog } from "./Fans";
import { request, room } from "./useMatch";

const path = room + "/push";
const supported = window.isSecureContext && "serviceWorker" in navigator &&
  "PushManager" in window && "Notification" in window;

export function WicketAlerts({ connected, last }) {
  const [open, setOpen] = useState(false);
  const [device, setDevice] = useState(null);
  const [settings, setSettings] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [wicket, setWicket] = useState(null);
  const previous = useRef(last?.seq);

  // Give opted-in fans a visible alert even if the OS silences banners.
  // Skip the initial snapshot, commentary updates and stale replay frames.
  useEffect(() => {
    const prior = previous.current;
    previous.current = last?.seq;
    if (!device || !connected || !last?.isWicket || prior === last.seq ||
        (prior !== undefined && last.seq !== prior + 1) ||
        document.visibilityState !== "visible" || Date.now() - Date.parse(last.createdAt) > 10000) return;
    setWicket(last);
  }, [device, connected, last]);

  useEffect(() => {
    if (!wicket) return;
    const timer = setTimeout(() => setWicket(null), 6000);
    return () => clearTimeout(timer);
  }, [wicket]);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    async function check() {
      const registration = await navigator.serviceWorker.ready;
      const current = await registration.pushManager.getSubscription();
      if (!cancelled) setDevice(current);
      if (!open || !connected || cancelled) return;
      const { publicKey } = await request(path);
      if (!cancelled) setSettings({ registration, publicKey });
    }
    check().catch(() => {
      if (!cancelled) setError("Couldn’t load alert settings. Reopen this panel to retry.");
    });
    return () => { cancelled = true; };
  }, [open, connected]);

  async function testAlert() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      // Restore a missing server registration using this browser's own keys.
      // This is idempotent and cannot rewind the last delivered wicket.
      await request(path, { body: device.toJSON() });
      await settings.registration.showNotification("Krikbuzz Live · Test alert", {
        body: "Your browser can display wicket alerts.", icon: "/icon-192.png",
        tag: "krikbuzz-wicket-test",
      });
      setNotice("Browser test sent. If no banner appeared, allow notifications for your browser in system settings and check Do Not Disturb.");
    } catch (e) {
      setError(e.status === 409 ? "Turn alerts off and on again to refresh this subscription."
        : "Couldn’t test alerts. Check notification permissions and reconnect.");
    } finally {
      setBusy(false);
    }
  }

  async function toggle() {
    if (busy || !connected) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (device) {
        await request(path, { method: "DELETE", body: device.toJSON() });
        await device.unsubscribe();
        setWicket(null);
        setDevice(null);
        setNotice("Wicket alerts are off on this device.");
      } else {
        // Subscribe directly from the fan's click so the browser can ask permission.
        const sub = await settings.registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: settings.publicKey,
        });
        try {
          await request(path, { body: sub.toJSON() });
        } catch (error) {
          await sub.unsubscribe();
          throw error;
        }
        setDevice(sub);
        setNotice("Wicket alerts are on for this device.");
      }
    } catch (error) {
      setError(error.name === "NotAllowedError"
        ? "Notifications weren’t allowed. Check this site’s notification settings."
        : "Couldn’t update alerts. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const blocked = supported && Notification.permission === "denied";
  const unavailable = !supported ? "This browser doesn’t support push here. On iPhone, add Krikbuzz to your Home Screen and open it there."
    : !connected ? "Reconnect to manage alerts."
    : blocked ? "Notifications are blocked. Allow them in your browser’s site settings."
    : settings && !settings.publicKey ? "Wicket alerts aren’t configured on this server."
    : "";
  const label = device ? "Turn off alerts" : "Turn on alerts";
  return (
    <>
      <button
        className="share wicket-bell"
        aria-label="Wicket alerts"
        aria-pressed={!!device}
        aria-haspopup="dialog"
        title="Wicket alerts"
        onClick={() => {
          setError("");
          setNotice("");
          setSettings(null);
          setOpen(true);
        }}
      >
        {device ? <BellRing size={17} /> : <Bell size={17} />}
        <span>Wicket alerts</span>
      </button>
      {device && wicket && createPortal(
        <div className="wicket-toast" role="status">
          <BellRing size={19} aria-hidden="true" />
          <span><strong>Wicket!</strong> {wicket.batsman} is out · {wicket.totalRuns}/{wicket.totalWickets}</span>
          <button aria-label="Dismiss wicket alert" onClick={() => setWicket(null)}>×</button>
        </div>, document.body,
      )}
      {open && (
        <Dialog title="Wicket alerts" close={() => setOpen(false)}>
          <div className="wicket-settings">
            <p>Get the dismissed batter and updated score on this device, even with the match tab closed.</p>
            <p>This demo runs continuously. Alerts can be frequent and continue into the next game until you turn them off.</p>
            {!unavailable && settings && !notice && !error && (
              <p role="status">{device
                ? "Alerts are on for this browser. Test a notification below."
                : "Alerts are off here. Turn them on and select Allow when prompted."}</p>
            )}
            {unavailable && <p role="status">{unavailable}</p>}
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            {device && !unavailable && (
              <button className="primary" disabled={busy || !settings} onClick={testAlert}>
                Test notification
              </button>
            )}
            {(!unavailable || (device && connected)) && (
              <button className={device ? "text-btn" : "primary"} disabled={busy || (!settings && !device)} onClick={toggle}>
                {busy ? "Updating…" : !settings && !device ? "Checking alerts…" : label}
              </button>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
