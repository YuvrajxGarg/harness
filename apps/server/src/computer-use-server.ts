import packageJson from "../package.json" with { type: "json" };
import { makeComputerTools } from "./computerUse/computerTools.ts";
import { makeControlFiles } from "./computerUse/controlFiles.ts";
import { MAC_CONTROLS_ENV, makeMacControls } from "./computerUse/macControls.ts";
import { serveMcpStdio } from "./computerUse/mcpStdio.ts";
import { makeNutDriver } from "./computerUse/nutDriver.ts";

const macControls = process.env[MAC_CONTROLS_ENV];
const tools = makeComputerTools(
  // oxlint-disable-next-line t3code/no-global-process-runtime -- A plain Node process with no Effect runtime to inject it.
  makeNutDriver(process.platform),
  makeControlFiles(),
  macControls ? makeMacControls(macControls) : undefined,
);

serveMcpStdio({
  name: "vzn-computer",
  version: packageJson.version,
  tools: tools.tools,
  call: tools.call,
});
