import "./styles.css";
import { TeleprompterUI } from "./ui";

const app = new TeleprompterUI();
void app.init();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // Service worker registration is a progressive enhancement
    });
  });
}
