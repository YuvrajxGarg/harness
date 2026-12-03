import { createContext } from "react";

/** True inside a light-sweep copy of a row, which must not draw a second moving icon. */
export const PixelOverlayContext = createContext(false);
