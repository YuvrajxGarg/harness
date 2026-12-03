// Splits the package tests between CI jobs. The server and web tests have jobs of their own.
const { readWorkspace } = require("./ci-changes.cjs");

const OWN_JOB = new Set(["t3", "@t3tools/web", "@t3tools/monorepo"]);
// The groups take about the same time. "rest" is everything not named here, so a new package
// always lands in a group.
const NAMED_GROUPS = {
  mobile: ["@t3tools/mobile"],
  // The lint plugin's tests fill the second slot while the others wait for shared and
  // client-runtime.
  core: [
    "@t3tools/shared",
    "@t3tools/client-runtime",
    "@t3tools/desktop",
    "t3code-relay",
    "@t3tools/oxlint-plugin-t3code",
  ],
};
const GROUPS = [...Object.keys(NAMED_GROUPS), "rest"];

/** @param {string[]} selected names the change affects; empty means every package */
function packagesIn(group, selected, packages) {
  if (!GROUPS.includes(group)) throw new Error(`Unknown test group "${group}".`);
  const names =
    selected.length > 0
      ? selected
      : packages.filter((pkg) => pkg.hasTest && !OWN_JOB.has(pkg.name)).map((pkg) => pkg.name);
  const named = new Set(Object.values(NAMED_GROUPS).flat());
  return names.filter((name) =>
    group === "rest" ? !named.has(name) : NAMED_GROUPS[group].includes(name),
  );
}

module.exports = { GROUPS, OWN_JOB, packagesIn };

if (require.main === module) {
  const selected = (process.env.PACKAGES ?? "").split(/\s+/).filter(Boolean);
  console.log(packagesIn(process.argv[2], selected, readWorkspace()).join(" "));
}
