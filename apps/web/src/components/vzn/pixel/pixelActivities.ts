import type { PixelAnimationId } from "./pixelAnimations";

interface Activity {
  /** One is picked per run and kept; more than one adds variety. */
  readonly animations: readonly [PixelAnimationId, ...PixelAnimationId[]];
  /** Short labels that are true of the activity. The first one is the plain name. */
  readonly words: readonly [string, string, ...string[]];
}

/**
 * What an agent can be doing. Labels must stay true: an activity is only used when VZN knows the
 * agent is doing it, and everything else is `thinking`.
 */
export const PIXEL_ACTIVITIES = {
  thinking: {
    animations: [
      "bubble",
      "orbit",
      "ripple",
      "snake",
      "helix",
      "breathe",
      "diagonal",
      "figureEight",
      "spiral",
      "rain",
      "pendulum",
      "cradle",
      "pinwheel",
      "dominoes",
      "lavaLamp",
      "candle",
      "constellation",
      "kaleidoscope",
      "maze",
      "juggle",
      "snowflake",
      "hops",
      "teacup",
      "moon",
      "fish",
      "butterfly",
      "bulb",
      "scatter",
    ],
    words: [
      "Thinking",
      "Pondering",
      "Mulling it over",
      "Thinking it through",
      "Considering",
      "Reasoning",
      "Working it out",
      "Weighing it up",
      "Puzzling",
      "Reflecting",
      "Musing",
      "Figuring it out",
      "Chewing on it",
      "Connecting the dots",
      "Turning it over",
      "Contemplating",
      "Deliberating",
      "Noodling",
      "Ruminating",
      "Percolating",
      "Simmering",
      "Brewing a thought",
      "Untangling",
      "Sizing it up",
      "Getting my bearings",
      "Following the thread",
      "Piecing it together",
      "Looking at all sides",
      "Thinking hard",
      "Letting it settle",
      "Cogitating",
      "Thinking ahead",
      "Thinking again",
      "Thinking out loud",
      "Deep in thought",
      "Lost in thought",
      "Still thinking",
      "Thinking carefully",
      "Thinking slowly",
      "Thinking clearly",
      "Thinking in steps",
      "Thinking twice",
      "Thinking big",
      "Thinking sideways",
      "Taking a moment",
      "Pausing to think",
      "Giving it thought",
      "Head down",
      "In the zone",
      "Focusing",
      "Concentrating",
      "Zooming in",
      "Zooming out",
      "Stepping back",
      "Taking stock",
      "Making sense of it",
      "Finding the point",
      "Looking for a way in",
      "Looking for a pattern",
      "Looking deeper",
      "Seeing how it fits",
      "Seeing the shape of it",
      "Sorting thoughts",
      "Lining up thoughts",
      "Gathering thoughts",
      "Collecting thoughts",
      "Shaping an idea",
      "Forming a view",
      "Building a picture",
      "Growing an idea",
      "Testing an idea",
      "Trying an idea on",
      "Holding an idea",
      "Chasing an idea",
      "Circling an idea",
      "Asking why",
      "Asking what if",
      "Asking how",
      "Wondering",
      "Wondering why",
      "Wondering how",
      "Imagining",
      "Picturing it",
      "Supposing",
      "Guessing and checking",
      "Questioning it",
      "Weighing options",
      "Weighing the odds",
      "Choosing a path",
      "Choosing words",
      "Picking a direction",
      "Narrowing it down",
      "Opening it up",
      "Breaking it up",
      "Unpacking it",
      "Unfolding it",
      "Unraveling it",
      "Teasing it apart",
      "Peeling back layers",
      "Digging into it",
      "Getting to the bottom",
      "Getting closer",
      "Getting there",
      "Closing in",
      "Homing in",
      "Feeling it out",
      "Working through it",
      "Working backwards",
      "Walking through it",
      "Stepping through it",
      "Going over it",
      "Going around it",
      "Going deeper",
      "Reasoning it out",
      "Solving",
      "Solving in pieces",
      "Deciphering",
      "Decoding it",
      "Linking ideas",
      "Bridging ideas",
      "Crossing ideas",
      "Mixing ideas",
      "Blending ideas",
      "Stirring ideas",
      "Cooking up an answer",
      "Brewing an answer",
      "Finding an answer",
      "Forming an answer",
      "Inching forward",
      "Sitting with it",
      "Keeping at it",
      "Being thorough",
      "Being careful",
      "Minding the details",
      "Checking my logic",
      "Following the logic",
      "Following a hunch",
      "Following the clues",
      "Joining the dots",
    ],
  },
  brainstorming: {
    animations: ["scatter", "bulb"],
    words: [
      "Brainstorming",
      "Gathering ideas",
      "Sparking ideas",
      "Exploring options",
      "Dreaming it up",
    ],
  },
  planning: {
    animations: ["route", "checklist", "blueprint"],
    words: [
      "Planning",
      "Mapping it out",
      "Plotting a route",
      "Laying out steps",
      "Sketching a plan",
      "Setting the course",
    ],
  },
  browsing: {
    animations: ["globe", "compass"],
    words: [
      "Browsing",
      "Searching the web",
      "Looking online",
      "Roaming the web",
      "Asking the internet",
    ],
  },
  browser: {
    animations: ["window"],
    words: ["Using the browser", "Clicking around", "Driving the browser", "Walking the page"],
  },
  computer: {
    animations: ["cursor"],
    words: ["Using the computer", "Moving the mouse", "Working on screen"],
  },
  device: {
    animations: ["phone"],
    words: ["Using a device", "Tapping the phone", "Trying it on a phone"],
  },
  researching: {
    animations: ["magnifier", "globe"],
    words: ["Researching", "Digging in", "Hunting for facts", "Looking into it", "Following leads"],
  },
  searching: {
    animations: ["magnifier", "torch", "target"],
    words: ["Searching", "Hunting", "Scanning", "Combing through", "Tracking it down", "Sifting"],
  },
  reading: {
    animations: ["pageLines", "book", "scroll", "glasses"],
    words: ["Reading", "Skimming", "Studying", "Poring over it", "Taking it in", "Turning pages"],
  },
  exploring: {
    animations: ["folder"],
    words: ["Exploring files", "Opening folders", "Looking around", "Finding the files"],
  },
  analyzing: {
    animations: ["wave", "graph"],
    words: ["Analyzing", "Crunching", "Examining", "Breaking it down", "Finding patterns"],
  },
  comparing: {
    animations: ["bars", "scales"],
    words: ["Comparing", "Weighing both", "Side by side", "Spotting differences"],
  },
  sorting: {
    animations: ["sortBars"],
    words: ["Sorting", "Putting in order", "Arranging", "Lining up"],
  },
  counting: {
    animations: ["count"],
    words: ["Counting", "Adding it up", "Tallying", "Doing the math"],
  },
  reviewing: {
    animations: ["eye"],
    words: [
      "Reviewing",
      "Looking it over",
      "Reading closely",
      "Checking the work",
      "Taking a close look",
    ],
  },
  monitoring: {
    animations: ["radar"],
    words: ["Watching", "Monitoring", "Keeping an eye on it", "Standing watch"],
  },
  writing: {
    animations: ["typing", "speech", "notebook"],
    words: ["Writing", "Drafting", "Composing", "Putting it in words", "Writing it up", "Typing"],
  },
  editing: {
    animations: ["pencil", "swapLine", "eraser", "scissors"],
    words: ["Editing", "Changing code", "Making changes", "Rewriting", "Updating files"],
  },
  coding: {
    animations: ["code"],
    words: ["Running code", "Scripting", "Coding", "Crunching code"],
  },
  working: {
    animations: ["gear", "piston", "conveyor"],
    words: ["Working", "On it", "Busy"],
  },
  running: {
    animations: ["prompt", "output", "bolt", "playHead"],
    words: ["Running", "Running a command", "At the terminal", "Executing"],
  },
  testing: {
    animations: ["flask", "gauge"],
    words: ["Testing", "Running tests", "Trying it out", "Putting it to the test"],
  },
  checking: {
    animations: ["checklist", "shield", "stamp"],
    words: ["Checking", "Double-checking", "Verifying", "Making sure"],
  },
  debugging: {
    animations: ["bug"],
    words: ["Debugging", "Chasing a bug", "Squashing bugs", "Finding the fault"],
  },
  building: {
    animations: ["stack", "crane", "hammer", "bricks"],
    words: ["Building", "Assembling", "Putting it together", "Stacking blocks", "Compiling"],
  },
  installing: {
    animations: ["box", "puzzle"],
    words: ["Installing", "Adding packages", "Unpacking", "Fetching packages"],
  },
  downloading: {
    animations: ["arrowDown"],
    words: ["Downloading", "Pulling it down", "Fetching", "Bringing it in"],
  },
  uploading: {
    animations: ["arrowUp"],
    words: ["Uploading", "Sending it up", "Handing it over"],
  },
  committing: {
    animations: ["commit"],
    words: ["Committing", "Saving the work", "Locking it in"],
  },
  pushing: {
    animations: ["push"],
    words: ["Pushing", "Pushing commits", "Sending commits"],
  },
  pullRequest: {
    animations: ["pullRequest"],
    words: ["Working on the PR", "Pull request", "Tending the PR"],
  },
  branching: {
    animations: ["branch"],
    words: ["Branching", "Switching branches", "Starting a branch"],
  },
  querying: {
    animations: ["database"],
    words: ["Querying", "Asking the database", "Looking up data"],
  },
  containers: {
    animations: ["ship"],
    words: ["Running containers", "Loading containers"],
  },
  history: {
    animations: ["scroll", "book"],
    words: ["Reading history", "Looking back"],
  },
  moving: {
    animations: ["truck"],
    words: ["Moving files", "Copying files"],
  },
  packing: {
    animations: ["zip"],
    words: ["Packing files", "Unpacking files", "Zipping"],
  },
  scheduling: {
    animations: ["calendar"],
    words: ["Scheduling", "Setting a time"],
  },
  merging: {
    animations: ["merge"],
    words: ["Merging", "Joining branches", "Bringing it together"],
  },
  reverting: {
    animations: ["rewind"],
    words: ["Reverting", "Rolling back", "Going back", "Undoing"],
  },
  deploying: {
    animations: ["rocket"],
    words: ["Deploying", "Launching", "Sending it live"],
  },
  releasing: {
    animations: ["flag"],
    words: ["Releasing", "Shipping", "Raising the flag"],
  },
  cleaning: {
    animations: ["broom"],
    words: ["Cleaning up", "Tidying", "Sweeping up", "Clearing out"],
  },
  compacting: {
    animations: ["shrink", "press"],
    words: ["Compacting", "Condensing", "Summing up", "Making room"],
  },
  settingUp: {
    animations: ["sprout"],
    words: ["Setting up", "Getting ready", "Preparing", "Laying the ground"],
  },
  configuring: {
    animations: ["gear"],
    words: ["Configuring", "Adjusting settings", "Tuning"],
  },
  tool: {
    animations: ["plug", "wrench"],
    words: ["Calling a tool", "Using a tool", "Plugging in"],
  },
  delegating: {
    animations: ["send", "treeOut"],
    words: [
      "Delegating",
      "Handing it off",
      "Calling the crew",
      "Passing the baton",
      "Sharing the work",
    ],
  },
  messaging: {
    animations: ["plane"],
    words: ["Sending a message", "Passing it on", "Dropping a note"],
  },
  receiving: {
    animations: ["inbox"],
    words: ["Collecting results", "Picking up replies", "Gathering results"],
  },
  connecting: {
    animations: ["wifi", "cable"],
    words: ["Connecting", "Reaching out", "Dialing in", "Getting a signal"],
  },
  linking: {
    animations: ["link"],
    words: ["Linking", "Joining up", "Tying together"],
  },
  remembering: {
    animations: ["disk"],
    words: ["Saving to memory", "Remembering", "Making a note", "Noting it down"],
  },
  generating: {
    animations: ["morph"],
    words: ["Generating", "Creating", "Shaping it", "Making something", "Forming"],
  },
  imaging: {
    animations: ["picture"],
    words: ["Making an image", "Painting pixels", "Developing the picture"],
  },
  drawing: {
    animations: ["brush"],
    words: ["Drawing", "Designing", "Sketching", "Painting"],
  },
  filming: {
    animations: ["film"],
    words: ["Making a video", "Rolling", "Cutting the film"],
  },
  speaking: {
    animations: ["equalizer"],
    words: ["Speaking", "Making audio", "Using voice"],
  },
  listening: {
    animations: ["mic"],
    words: ["Listening", "Hearing you out", "All ears"],
  },
  securing: {
    animations: ["shield"],
    words: ["Checking security", "Guarding", "Locking down"],
  },
  signingIn: {
    animations: ["key"],
    words: ["Signing in", "Unlocking", "Finding the key"],
  },
  approval: {
    animations: ["lock", "hand"],
    words: ["Needs your OK", "Waiting for approval", "Held for approval"],
  },
  waitingForYou: {
    animations: ["question"],
    words: ["Waiting for you", "Your turn", "Over to you", "Needs an answer"],
  },
  waiting: {
    animations: ["hourglass", "clock", "snail"],
    words: ["Waiting", "Holding on", "Standing by", "Hanging tight"],
  },
  queued: {
    animations: ["queue"],
    words: ["Queued", "In line", "Up next", "Waiting to start"],
  },
  sleeping: {
    animations: ["sleep"],
    words: ["Sleeping", "Resting", "Snoozing", "Dozing"],
  },
  retrying: {
    animations: ["bounce", "retryArrow"],
    words: ["Retrying", "Trying again", "Another go", "Bouncing back"],
  },
  done: {
    animations: ["check", "party"],
    words: ["Done", "All done", "Finished", "Wrapped up"],
  },
  stopped: {
    animations: ["stop"],
    words: ["Stopped", "Halted", "Paused"],
  },
  warning: {
    animations: ["warning"],
    words: ["Heads up", "Needs a look"],
  },
  failed: {
    animations: ["cross"],
    words: ["Failed", "Did not work", "Hit a snag"],
  },
} as const satisfies Record<string, Activity>;

export type PixelActivityId = keyof typeof PIXEL_ACTIVITIES;

export const PIXEL_ACTIVITY_IDS = Object.keys(PIXEL_ACTIVITIES) as ReadonlyArray<PixelActivityId>;

/** How long one label stays up during a long wait. */
export const WORD_HOLD_MS = 24_000;

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1)
    value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  return value >>> 0;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Walks a shuffled pool: the same seed and step always give the same item, with no repeats. */
function pick<T>(pool: ReadonlyArray<T>, seed: number, step: number): T {
  const size = pool.length;
  let stride = 1 + ((seed >>> 8) % size);
  while (gcd(stride, size) !== 1) stride += 1;
  return pool[(seed + step * stride) % size]!;
}

/** The label for an activity, steady for a seed and an elapsed time, so a remount changes nothing. */
export function pixelWord(activity: PixelActivityId, seed: string, elapsedMs: number): string {
  const step = Math.max(0, Math.floor(elapsedMs / WORD_HOLD_MS));
  return pick<string>(PIXEL_ACTIVITIES[activity].words, hash(`${activity}:${seed}`), step);
}

export function pixelAnimationFor(activity: PixelActivityId, seed: string): PixelAnimationId {
  return pick<PixelAnimationId>(
    PIXEL_ACTIVITIES[activity].animations,
    hash(`${seed}:${activity}`),
    0,
  );
}
