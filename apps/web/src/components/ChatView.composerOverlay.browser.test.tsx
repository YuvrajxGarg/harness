import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

/** Paints every timeline row solid red, so any red pixel is timeline content. */
function installStyles(): Disposable {
  const style = document.createElement("style");
  style.textContent = `${stylesheet}\n.messages-timeline-row-frame { background: rgb(255 0 0) !important; }`;
  document.head.append(style);
  return { [Symbol.dispose]: () => style.remove() };
}

/** Counts red (timeline) pixels a screenshot shows inside `rect`. */
async function redPixelsIn(rect: DOMRect): Promise<number> {
  // Without saving, the screenshot comes back as base64 PNG.
  const base64 = await page.screenshot({ save: false });
  const bitmap = await createImageBitmap(
    await (await fetch(`data:image/png;base64,${base64}`)).blob(),
  );
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const scale = bitmap.width / window.innerWidth;
  const left = Math.max(0, Math.ceil(rect.left * scale));
  // Round inward: a half-pixel edge blends with what lies outside the rect.
  const top = Math.max(0, Math.ceil(rect.top * scale));
  const width = Math.min(bitmap.width - left, Math.floor(rect.width * scale));
  const height = Math.min(bitmap.height - top, Math.floor(rect.height * scale));
  const { data } = context.getImageData(left, top, width, height);
  let red = 0;
  for (let index = 0; index < data.length; index += 4) {
    const [r, g, b] = [data[index]!, data[index + 1]!, data[index + 2]!];
    // Glass over red still reads as clearly red; text antialiasing never does.
    if (r > 90 && r > g * 2 && r > b * 2) red++;
  }
  return red;
}

it.each([
  ["desktop", 1280, 800],
  ["phone", 390, 844],
] as const)(
  "the timeline never shows through or below the composer (%s)",
  async (label, width, height) => {
    using _styles = installStyles();
    const thread = threadWithHistory(`composer-overlay-${label}`, 12);
    using _environment = installFakeEnvironment([thread]);
    await page.viewport(width, height);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
    );
    await router.load();
    await using _app = await render(<AppRoot router={router} />, { router: false });
    await expect.element(page.getByText(`Answer 11 for ${thread.id}.`)).toBeVisible();

    const overlay = document.querySelector<HTMLElement>('[data-chat-composer-overlay="true"]')!;
    const scroller = document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
    expect(overlay).not.toBeNull();
    expect(scroller).not.toBeNull();

    // At the end, the last row sits above the composer.
    await vi.waitFor(() => {
      const rows = scroller.querySelectorAll<HTMLElement>(".messages-timeline-row-frame");
      const last = rows[rows.length - 1]!.getBoundingClientRect();
      expect(last.bottom).toBeLessThanOrEqual(overlay.getBoundingClientRect().top + 1);
    });

    // Scrolled back, rows pass under the composer: none of them may show through it or below it.
    const atEnd = scroller.scrollTop;
    const box = scroller.getBoundingClientRect();
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: box.left + box.width / 2,
      y: box.top + box.height / 2,
      deltaX: 0,
      deltaY: -box.height / 3,
    });
    await vi.waitFor(() => expect(scroller.scrollTop).toBeLessThan(atEnd - 50));
    const overlayRect = overlay.getBoundingClientRect();
    expect(overlayRect.bottom).toBeGreaterThanOrEqual(scroller.getBoundingClientRect().bottom - 1);
    // Rows really are behind the composer now, so a bleed would be red there.
    expect(
      Array.from(scroller.querySelectorAll(".messages-timeline-row-frame")).some(
        (row) => row.getBoundingClientRect().bottom > overlayRect.top + 8,
      ),
    ).toBe(true);
    // One screenshot alone can outlast the default 1s wait on a busy machine.
    await vi.waitFor(async () => expect(await redPixelsIn(overlayRect)).toBe(0), {
      timeout: 8_000,
    });
  },
);
