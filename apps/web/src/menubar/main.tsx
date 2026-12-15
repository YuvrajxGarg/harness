import "@fontsource-variable/inter";
import "../index.css";
import "./menubar.css";

import ReactDOM from "react-dom/client";

import { initializeI18n } from "../i18n/initializeI18n";
import { MenuBarApp, type MenuBarWindowApi } from "./MenuBarApp";

declare global {
  interface Window {
    vznMenuBar?: MenuBarWindowApi;
  }
}

// The language is the main window's to change; the popover only follows what it is sent.
initializeI18n(() => {});

const api = window.vznMenuBar;
if (api) {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <MenuBarApp api={api} />,
  );
}
