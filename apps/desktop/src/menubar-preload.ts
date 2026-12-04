import { contextBridge, ipcRenderer } from "electron";

import {
  MENU_BAR_ACTION_CHANNEL,
  MENU_BAR_RESIZE_CHANNEL,
  MENU_BAR_STATE_CHANNEL,
} from "./ipc/channels.ts";

// The page subscribes after it renders, so the latest state is kept for it.
let latest: unknown = null;
let listener: ((state: unknown) => void) | null = null;
ipcRenderer.on(MENU_BAR_STATE_CHANNEL, (_event, state: unknown) => {
  latest = state;
  listener?.(state);
});

contextBridge.exposeInMainWorld("vznMenuBar", {
  onState: (next: (state: unknown) => void) => {
    listener = next;
    if (latest !== null) next(latest);
  },
  act: (action: unknown) => ipcRenderer.send(MENU_BAR_ACTION_CHANNEL, action),
  resize: (height: number) => ipcRenderer.send(MENU_BAR_RESIZE_CHANNEL, height),
});
