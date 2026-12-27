import { useEffect, useRef, useState } from "react";

const language = "en-IN";
const errors = {
  "not-allowed": "Allow microphone access in your browser or type your question.",
  "service-not-allowed": "Voice recognition is disabled in this browser. Try typing.",
  "audio-capture": "Microphone unavailable. Check your device or type instead.",
  "no-speech": "No speech detected. Try again or type your question.",
  "language-not-supported": "Indian English recognition is unavailable. Try typing.",
  network: "Couldn’t reach the speech service. Try again or type instead.",
};
const unavailable = "Voice input is unavailable. Type your question instead.";

export function useVoice(onQuestion) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canListen = window.isSecureContext && typeof Recognition === "function";
  const canSpeak = !!window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function";
  const active = useRef(null);
  const [mode, setMode] = useState("idle");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState("");

  function cancel(reason = "") {
    const current = active.current;
    // Invalidate callbacks before aborting. Some browsers fire error and end after abort.
    active.current = null;
    try { current?.stop(); } catch { /* Already closed by the browser. */ }
    setMode("idle");
    setPreview("");
    setMessage(reason);
  }

  useEffect(() => {
    const stop = () => { if (active.current) cancel(); };
    const hide = () => { if (document.hidden) stop(); };
    const escape = event => { if (event.key === "Escape") stop(); };
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", escape);
    window.addEventListener("pagehide", stop);
    window.addEventListener("offline", stop);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("offline", stop);
      stop();
    };
  }, []);

  function listen() {
    if (mode === "starting" || mode === "listening") return cancel("Voice input cancelled.");
    cancel();
    try {
      const mic = new Recognition();
      mic.lang = language;
      mic.continuous = false;
      mic.interimResults = true;
      mic.maxAlternatives = 1;
      const session = {
        stop() {
          clearTimeout(timer);
          mic.abort();
        },
      };
      const timer = setTimeout(() => cancel("Voice input timed out. Try again."), 20000);
      active.current = session;
      setMode("starting");
      mic.onstart = () => {
        if (active.current === session) setMode("listening");
      };
      mic.onresult = event => {
        if (active.current !== session) return;
        if (!navigator.onLine || document.hidden) return cancel();
        const results = Array.from(event.results);
        const text = results.map(result => result[0].transcript).join(" ").trim();
        if (results.some(result => !result.isFinal)) return setPreview(text);
        if (!text) return cancel(errors["no-speech"]);
        if (text.length > 300) return cancel("Please ask a shorter question (300 characters maximum).");
        cancel();
        onQuestion(text);
      };
      mic.onerror = event => {
        if (active.current === session) cancel(errors[event.error] ?? unavailable);
      };
      mic.onend = () => {
        if (active.current === session) cancel(errors["no-speech"]);
      };
      mic.start();
    } catch (error) {
      cancel(error.name === "NotAllowedError" ? errors["not-allowed"] : unavailable);
    }
  }

  function read(text) {
    if (mode === "speaking") return cancel();
    cancel();
    try {
      const line = new SpeechSynthesisUtterance(text);
      line.lang = language;
      const session = { stop: () => window.speechSynthesis.cancel() };
      active.current = session;
      setMode("speaking");
      line.onend = line.onerror = event => {
        if (active.current !== session) return;
        active.current = null;
        setMode("idle");
        if (event.type === "error") setMessage("Audio playback unavailable. The answer is shown above.");
      };
      window.speechSynthesis.speak(line);
    } catch {
      cancel("Audio playback unavailable. The answer is shown above.");
    }
  }

  return { canListen, canSpeak, mode, preview, message, listen, read, cancel };
}
