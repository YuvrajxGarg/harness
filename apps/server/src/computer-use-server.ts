import packageJson from "../package.json" with { type: "json" };
import { COMPUTER_TOOLS, makeComputerTools } from "./computerUse/computerTools.ts";
import { makeControlFiles } from "./computerUse/controlFiles.ts";
import { serveMcpStdio } from "./computerUse/mcpStdio.ts";
import { makeNutDriver } from "./computerUse/nutDriver.ts";

// oxlint-disable-next-line t3code/no-global-process-runtime -- A plain Node process with no Effect runtime to inject it.
const tools = makeComputerTools(makeNutDriver(process.platform), makeControlFiles());

serveMcpStdio({
  name: "vzn-computer",
  version: packageJson.version,
  tools: COMPUTER_TOOLS,
  call: tools.call,
});
