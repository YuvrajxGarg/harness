import type { DesktopMenuBarAction } from "@t3tools/contracts";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { useEffect, useState } from "react";

import { MenuBarPanel } from "../components/vzn/host/MenuBarPanel";
import type { MenuBarState } from "../components/vzn/host/menuBarState";
import { useTheme } from "../hooks/useTheme";
import { DEFAULT_LOCALE } from "../i18n/locales";
import { observeResize } from "../lib/observeResize";

/** What the popover's preload puts on the window. */
export interface MenuBarWindowApi {
  readonly onState: (listener: (state: MenuBarState) => void) => void;
  readonly act: (action: DesktopMenuBarAction) => void;
  readonly resize: (height: number) => void;
}

type Translations = Awaited<ReturnType<typeof getTranslationsSnapshot>>;

export function MenuBarApp({ api }: { readonly api: MenuBarWindowApi }) {
  // Follows the app's theme as it changes in the main window.
  useTheme();
  const [state, setState] = useState<MenuBarState | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- receives the desktop shell's state over IPC
  useEffect(() => api.onState(setState), [api]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape closes the popover wherever focus is
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") api.act({ type: "close" });
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [api]);

  const locale = state?.locale ?? DEFAULT_LOCALE;
  const [translations, setTranslations] = useState<Translations>({ [DEFAULT_LOCALE]: {} });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the catalog of the language the app is in
  useEffect(() => {
    let wanted = true;
    void getTranslationsSnapshot(locale).then((loaded) => {
      if (wanted) setTranslations(loaded);
    });
    return () => {
      wanted = false;
    };
  }, [locale]);

  // The window is as tall as what it shows.
  const watch = (box: HTMLElement | null) => {
    if (!box) return;
    const measure = () => api.resize(box.offsetHeight);
    measure();
    return observeResize(box, measure);
  };

  return (
    <GTProvider locale={locale} translations={translations}>
      <main ref={watch} className="bg-background text-foreground">
        <MenuBarPanel state={state} act={api.act} />
      </main>
    </GTProvider>
  );
}
