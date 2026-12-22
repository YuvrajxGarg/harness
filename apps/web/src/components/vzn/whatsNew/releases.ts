import {
  BellIcon,
  BlocksIcon,
  BotIcon,
  BrainIcon,
  FileTextIcon,
  GitBranchIcon,
  HistoryIcon,
  LinkIcon,
  ListChecksIcon,
  LayersIcon,
  LayoutDashboardIcon,
  MessageSquareIcon,
  MicIcon,
  MonitorIcon,
  PanelLeftIcon,
  PinIcon,
  PlayIcon,
  PlugIcon,
  PanelRightIcon,
  PanelRightOpenIcon,
  ReceiptIcon,
  RotateCcwIcon,
  RocketIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  SmileIcon,
  TimerIcon,
  UsersIcon,
  WifiIcon,
  WindIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { msg } from "gt-react";

/**
 * One stop of the tour. `target` is a CSS selector for the element to spotlight; when nothing
 * matches (a collapsed sidebar, a web build without the feature) the card shows centered instead.
 */
export interface WhatsNewStep {
  readonly id: string;
  readonly icon: LucideIcon;
  /** Wrapped in msg() so it is translated; shown through useMessages. */
  readonly title: string;
  readonly body: string;
  readonly target?: string;
  /** A Settings page to open for this step. Steps without one close Settings to show the sidebar. */
  readonly settingsPage?:
    | "/settings/general"
    | "/settings/mods"
    | "/settings/plugins"
    | "/settings/voice"
    | "/settings/connections";
}

export interface WhatsNewRelease {
  readonly version: string;
  readonly steps: ReadonlyArray<WhatsNewStep>;
}

/**
 * Release notes shown once after an update, newest first, and the GitHub release notes that
 * `scripts/vzn-release.ts` publishes (it refuses a version without one). To author a release, add an entry with
 * the version from apps/desktop/package.json and one step per feature. Anyone who skipped
 * versions sees every release they missed.
 */
export const WHATS_NEW_RELEASES: ReadonlyArray<WhatsNewRelease> = [
  {
    version: "0.5.20",
    steps: [
      {
        id: "claude-5-6",
        icon: BotIcon,
        title: msg("Claude Opus 5.6 and Sonnet 5.6"),
        body: msg(
          "New chats start on Opus 5.6, and agents set to opus or sonnet use the 5.6 models. Models you already picked stay as they are. In Settings > Threads > Orchestrator mode, press Use recommended again to move to 5.6. You need Claude Code 2.1.354 or newer.",
        ),
      },
      {
        id: "codex-gpt-6-3",
        icon: RocketIcon,
        title: msg("GPT-6.3 Astra and more for Codex"),
        body: msg(
          "GPT-6.3 Astra is the new Codex default, with GPT-6.2 Sol and GPT-6.1 Terra beside it. Choose Persistent under Reasoning to let Astra keep working on a long task. It can use up your limits faster. Astra needs Codex 0.177.3 or newer.",
        ),
      },
    ],
  },
  {
    version: "0.5.19",
    steps: [
      {
        id: "computer-use-any-app",
        icon: MonitorIcon,
        title: msg("Claude can work any app on your computer"),
        body: msg(
          "Ask for a desktop task, such as rendering a timeline in Premiere Pro and sending the video to a WhatsApp group. Claude works in the background first, with scripts and app command lines, and takes the mouse and keyboard only for steps that need them. Turn it on in Settings > Devices > Computer use.",
        ),
      },
      {
        id: "computer-use-glow-bar",
        icon: ShieldCheckIcon,
        title: msg("See when Claude drives, and take over with Esc"),
        body: msg(
          "While Claude uses the mouse and keyboard, the screen edge glows and a bar with a Stop button sits at the top. Press Esc to take over, or Stop to end the task. Moving the mouse doesn't interrupt Claude.",
        ),
      },
      {
        id: "computer-use-approvals-on-screen",
        icon: BellIcon,
        title: msg("Answer approvals without opening VZN"),
        body: msg(
          "When Claude needs your OK, a card at the top of the screen shows what it wants to do, with Allow and Deny. Each chat asks once before Claude's first click, then works on its own until you press Esc or Stop. Before Claude sends, pays for or deletes anything, the card asks you every time.",
        ),
      },
      {
        id: "mac-mic-fix",
        icon: MicIcon,
        title: msg("Voice input works again on Mac"),
        body: msg(
          "The Mac app now asks macOS for the microphone, so voice input and commands that record work. The first time you use voice, allow VZN in the macOS prompt.",
        ),
        settingsPage: "/settings/voice",
      },
    ],
  },
  {
    version: "0.5.18",
    steps: [
      {
        id: "pr-page-every-pr",
        icon: GitBranchIcon,
        title: msg("More pull requests on the PR page"),
        body: msg(
          "The pull requests page now lists the pull requests VZN threads made, also in repositories inside a Space. A new Made in VZN view shows only those.",
        ),
      },
      {
        id: "actions-page",
        icon: PlayIcon,
        title: msg("See GitHub Actions in VZN"),
        body: msg(
          "A new Actions page shows the latest runs of your repositories, with each job on a time line. A failed step and the end of its log come first.",
        ),
      },
      {
        id: "actions-rerun-cancel",
        icon: RotateCcwIcon,
        title: msg("Rerun or cancel a run"),
        body: msg(
          "On the Actions page you can cancel a run, rerun all its jobs or rerun only the failed ones. VZN asks first and says if a release waits on that run.",
        ),
      },
      {
        id: "live-tests",
        icon: ListChecksIcon,
        title: msg("Watch tests run live"),
        body: msg(
          "In projects that use VZN's test reporter for Vitest (VZN's own repositories today), an agent's test run shows each test as a dot that turns green or red, on the Actions page and in a chat card. On a GitHub run, Read test counts shows how many tests passed.",
        ),
      },
      {
        id: "model-per-work",
        icon: BrainIcon,
        title: msg("A model and effort for each kind of work"),
        body: msg(
          "In Settings > Threads > Orchestrator mode, pick the model and effort for each kind of work, such as code search or reviews. If a choice can't be used, VZN uses the Space's or the chat's model instead.",
        ),
      },
      {
        id: "pixel-thinking",
        icon: BotIcon,
        title: msg("Small pictures while agents work"),
        body: msg(
          "While an agent works, a small pixel picture and a changing word show what it is doing. Turn it off in Settings > Appearance > Pixel animations.",
        ),
      },
      {
        id: "release-card-builds",
        icon: RocketIcon,
        title: msg("Builds on release cards"),
        body: msg(
          "Release cards now show the Mac and Windows builds and the checks of the release commit. They show GitHub's live state when they can read it: Published turns green only when GitHub confirms it, and the card says which facts come from GitHub.",
        ),
      },
      {
        id: "safer-phone-approvals",
        icon: SmartphoneIcon,
        title: msg("Safer approvals on your phone"),
        body: msg(
          "The phone card shows the full request before you can approve, and alerts no longer show what the request is on a locked screen. After updating, turn phone alerts on once more.",
        ),
      },
      {
        id: "fewer-freezes",
        icon: TimerIcon,
        title: msg("Fewer freezes on long text"),
        body: msg(
          "Very long text from the terminal, the browser or an approval no longer slows VZN down.",
        ),
      },
    ],
  },
  {
    version: "0.5.17",
    steps: [
      {
        id: "status-cards",
        icon: LayersIcon,
        title: msg("Status shows as a card"),
        body: msg(
          "Ask an agent for status and the threads show as a card. Each one has its current state and a button to open it.",
        ),
      },
      {
        id: "stat-card-alignment",
        icon: LayoutDashboardIcon,
        title: msg("Neater cards"),
        body: msg(
          "Numbers and labels now line up on stat cards, and long words wrap on done cards.",
        ),
      },
      {
        id: "artifact-viewer-per-chat",
        icon: FileTextIcon,
        title: msg("Open pages stay in their chat"),
        body: msg(
          "A page, report or image you open now stays in the chat you opened it from. It no longer covers a new chat.",
        ),
      },
    ],
  },
  {
    version: "0.5.16",
    steps: [
      {
        id: "live-pr-cards",
        icon: LayersIcon,
        title: msg("Live pull request cards"),
        body: msg(
          "On web and desktop, the newest agent card about a linked pull request becomes one live card with its current state. Most older ones shrink to one line. Phones show update cards as text.",
        ),
      },
      {
        id: "strict-cards",
        icon: LayoutDashboardIcon,
        title: msg("Clearer cards"),
        body: msg(
          "Agents get clearer rules for cards, and VZN repairs small mistakes. Cards it can't read show as words.",
        ),
      },
      {
        id: "quiet-card-taps",
        icon: ListChecksIcon,
        title: msg("Quieter card buttons"),
        body: msg(
          "Tapping a card's button usually no longer adds a message to the chat. The card shows what you chose instead.",
        ),
      },
      {
        id: "main-chat-merge",
        icon: ShieldCheckIcon,
        title: msg("Merge from a Space's main chat"),
        body: msg(
          "A Space's main chat can now merge pull requests in repositories you added. VZN's merge tool waits for your click there every time. VZN's workflow actions can no longer merge.",
        ),
      },
      {
        id: "mcp-sign-in-notices",
        icon: BellIcon,
        title: msg("Fewer sign-in notices"),
        body: msg(
          "VZN skips Claude sign-in notices when it can tell the same server is already connected. You can now dismiss the notices too.",
        ),
      },
      {
        id: "linux-startup-and-tests",
        icon: RocketIcon,
        title: msg("Reliability fixes"),
        body: msg("Fixed a rare Linux startup bug and made test runs more reliable."),
      },
    ],
  },
  {
    version: "0.5.15",
    steps: [
      {
        id: "claude-compaction-sliders",
        icon: TimerIcon,
        title: msg("Choose when Claude chats compact"),
        body: msg(
          "Normal Claude chats now compact at about 600K tokens by default, so long ones can cost less. Space main chats and crew task threads now wait until about 600K too, instead of about 167K, so they remember more but can use more of your plan. Change each in Settings > Providers > When to compact.",
        ),
      },
    ],
  },
  {
    version: "0.5.14",
    steps: [
      {
        id: "lean-delegated-threads",
        icon: UsersIcon,
        title: msg("Crew threads cost less"),
        body: msg(
          "Delegated threads compact sooner, skip claude.ai connectors they don't use, and follow the model and tools in their agent file. Settings > Providers > Claude has a switch to load everything again.",
        ),
      },
      {
        id: "merged-worktrees-cleanup",
        icon: GitBranchIcon,
        title: msg("Merged worktrees clean themselves up"),
        body: msg(
          "Worktrees whose pull request has merged, with no unsaved changes, are now removed automatically. You can see each removal, or turn it off, in Settings > Storage.",
        ),
      },
      {
        id: "space-checklist-unpins",
        icon: ListChecksIcon,
        title: msg("Finished checklists step aside"),
        body: msg(
          "In a Space's main chat, a progress checklist leaves once every step is done, so the composer has room again.",
        ),
      },
    ],
  },
  {
    version: "0.5.13",
    steps: [
      {
        id: "lead-cards-review-release-screenshots",
        icon: LayersIcon,
        title: msg("Three new lead cards"),
        body: msg(
          "In a Space's main chat, reviews, releases and screenshots now show as cards, in new and existing chats.",
        ),
      },
      {
        id: "space-context-counts",
        icon: BrainIcon,
        title: msg("Context counts and memory editing"),
        body: msg(
          "The context panel counts a Space's instructions and artifacts, and Edit memory opens in the settings window.",
        ),
      },
      {
        id: "checks-wrap",
        icon: ListChecksIcon,
        title: msg("Long check names fit"),
        body: msg(
          "Check rows in a progress card wrap onto a new line instead of running past the edge.",
        ),
      },
    ],
  },
  {
    version: "0.5.12",
    steps: [
      {
        id: "lead-cards-safe-links",
        icon: ShieldCheckIcon,
        title: msg("Sturdier lead cards"),
        body: msg(
          "A lead card still shows when one of its fields is bad, and links to GitHub releases, commits and runs are checked before they open.",
        ),
      },
      {
        id: "child-thread-replies",
        icon: MessageSquareIcon,
        title: msg("Replies show where you asked"),
        body: msg(
          "In a child thread, the reply to a message you typed shows right there, and your direct question no longer wakes an idle coordinator.",
        ),
      },
    ],
  },
  {
    version: "0.5.11",
    steps: [
      {
        id: "pinned-checklist-checks",
        icon: ListChecksIcon,
        title: msg("One checklist, with Steps and Checks"),
        body: msg(
          "The checklist shows once above the message box. Test runs sit in their own Checks section, one row per area, and important check names link to GitHub.",
        ),
      },
      {
        id: "context-artifacts",
        icon: LayersIcon,
        title: msg("Artifacts in the Context tab"),
        body: msg(
          "Context and Threads now show the same list of artifacts, and you can reopen a closed Threads or Context tab from the add menu.",
        ),
      },
      {
        id: "main-chat-stays-open",
        icon: MessageSquareIcon,
        title: msg("A steadier main chat"),
        body: msg(
          "A Space's main chat no longer gets marked done, lead replies show in full, and the timeline no longer shows through the message box.",
        ),
      },
      {
        id: "fresh-instructions",
        icon: RocketIcon,
        title: msg("Open threads pick up updates"),
        body: msg(
          "After VZN updates, threads that are already open follow the new instructions without being restarted.",
        ),
      },
    ],
  },
  {
    version: "0.5.10",
    steps: [
      {
        id: "choice-cards",
        icon: ListChecksIcon,
        title: msg("Answer with one tap"),
        body: msg(
          "When an agent asks you something, its options show as a lettered choice card. Tap one or press its letter instead of typing a reply.",
        ),
      },
      {
        id: "lead-chat-cards",
        icon: MessageSquareIcon,
        title: msg("A shorter lead chat"),
        body: msg(
          "Leads now answer in a few sentences plus cards, with a chip that opens the thread and its live status. Details stay in the threads.",
        ),
      },
      {
        id: "thread-checklist",
        icon: ListChecksIcon,
        title: msg("A live checklist above the composer"),
        body: msg(
          "Agents keep a checklist of their steps again, and one live card above the message box shows what is running right now.",
        ),
      },
      {
        id: "artifact-tiles",
        icon: PinIcon,
        title: msg("Artifact tiles, a viewer and pin-to-edit"),
        body: msg(
          "Images and pages an agent makes show as small tiles that open in a full viewer. Drop a pin on any spot to ask for a change there, now on HTML pages too.",
        ),
      },
      {
        id: "open-report-card",
        icon: FileTextIcon,
        title: msg("Open report"),
        body: msg("When a lead finishes a report, an Open report card takes you straight to it."),
      },
      {
        id: "choice-expiry",
        icon: TimerIcon,
        title: msg("Old choices expire"),
        body: msg(
          "A choice card that is out of date is marked as expired, so a late tap can no longer send an old answer.",
        ),
      },
    ],
  },
  {
    version: "0.5.9",
    steps: [
      {
        id: "clean-loader-logo",
        icon: SmileIcon,
        title: msg("A cleaner start"),
        body: msg(
          "The V logo on the loading screen no longer shows dark corners around it, on any theme.",
        ),
      },
    ],
  },
  {
    version: "0.5.8",
    steps: [
      {
        id: "space-threads-in-panel",
        icon: PanelRightOpenIcon,
        title: msg("Space threads open in the side panel"),
        body: msg(
          "Opening a Space thread now shows it right inside the Threads tab instead of adding a new tab. Use the back arrow to return to the list, and the menu to jump to the previous or next thread, rename, pin or snooze it.",
        ),
      },
    ],
  },
  {
    version: "0.5.7",
    steps: [
      {
        id: "space-chat-name",
        icon: LayersIcon,
        title: msg("Space chats keep their name and their place"),
        body: msg(
          "A Space's main chat is now named after its Space and uses far fewer tokens. After it compacts a long conversation, it gets a fresh list of every open thread, so quiet threads no longer drop out of view.",
        ),
      },
      {
        id: "leaner-prompts",
        icon: ReceiptIcon,
        title: msg("Leaner prompts"),
        body: msg(
          "Top-level threads skip instructions that only delegated helpers need, so every request to the agent carries less.",
        ),
      },
      {
        id: "saved-state-carried-over",
        icon: ShieldCheckIcon,
        title: msg("Your setup carries over"),
        body: msg(
          "VZN moved its saved layout, drafts, themes and preferences to new internal names. Everything is carried over automatically the first time you open this version, and a backup is kept.",
        ),
      },
    ],
  },
  {
    version: "0.5.3",
    steps: [
      {
        id: "motion-setting",
        icon: WindIcon,
        title: msg("Motion: Reduced calms the whole app"),
        body: msg(
          "Setting Motion to Reduced now stills spinners, transitions, smooth scrolling, the voice glow and the menu bar pet, not just the crew faces. It works even if your computer's own reduce motion setting is off.",
        ),
      },
      {
        id: "computer-use-asks",
        icon: ShieldCheckIcon,
        title: msg("Computer use asks first"),
        body: msg(
          "When an agent wants to control your screen, VZN now asks you before it acts. Plugin secrets can only be read by people allowed to manage plugins.",
        ),
      },
      {
        id: "crew-retries",
        icon: UsersIcon,
        title: msg("Steadier crew handoffs"),
        body: msg(
          "A crew task that fails and is retried now stays working until the retry finishes, so the lead waits for the real result. Two agents no longer work in the same checkout at once.",
        ),
      },
    ],
  },
  {
    version: "0.5.2",
    steps: [
      {
        id: "menu-bar-pet",
        icon: SmileIcon,
        title: msg("Your lead lives in the menu bar"),
        body: msg(
          "Your lead agent's face now sits in the macOS menu bar or Windows tray. It runs faster the more agents are working, turns orange and waves when something needs you, and naps when all is quiet. Click it to show or hide VZN, or right-click for the threads waiting on you.",
        ),
      },
      {
        id: "run-in-background",
        icon: MonitorIcon,
        title: msg("VZN keeps working with the window closed"),
        body: msg(
          "Closing the window no longer stops your agents. VZN keeps running in the background, waiting in the menu bar or tray. Quit from there or the app menu to stop it. Under Settings, Maintenance you can turn this off, or have VZN open at login.",
        ),
      },
      {
        id: "crew-motifs",
        icon: BellIcon,
        title: msg("Hear who finished"),
        body: msg(
          "With notification sound on, each agent plays its own short melody when its work starts, finishes or needs you, and they all share one scale so they never clash. Preview them under Settings, Notifications. Phones get a short buzz too.",
        ),
        settingsPage: "/settings/general",
      },
    ],
  },
  {
    version: "0.5.1",
    steps: [
      {
        id: "repo-sync",
        icon: GitBranchIcon,
        title: msg("Repositories stay in sync with GitHub"),
        body: msg(
          "Repositories in a Space now fetch and fast-forward on their own, so agents always read the latest code. A Space's Context panel shows the branch each one follows and when it last synced, with a Sync button. Local changes are never overwritten.",
        ),
      },
    ],
  },
  {
    version: "0.5.0",
    steps: [
      {
        id: "artifacts",
        icon: PanelRightOpenIcon,
        title: msg("Artifacts beside the chat"),
        body: msg(
          "Agents can now make artifacts, like pages, documents and diagrams, that open in a panel next to the chat. A Space's Context panel lists everything its threads have made.",
        ),
      },
      {
        id: "crew-handoffs",
        icon: UsersIcon,
        title: msg("Every handoff becomes a thread"),
        body: msg(
          "When the lead hands work to a crew member, it always becomes its own tracked thread with a receipt in the chat, so nothing gets passed along out of sight.",
        ),
      },
      {
        id: "calmer-context-threads",
        icon: PanelRightIcon,
        title: msg("Calmer Context and Threads panels"),
        body: msg(
          "A Space's Context and Threads panels are redesigned: one list per section, search across instructions, memory and files, and a cleaner header for the Space's main chat.",
        ),
      },
      {
        id: "one-phone-alert",
        icon: BellIcon,
        title: msg("One phone alert per piece of work"),
        body: msg(
          "Your phone now gets a single Finished alert when a piece of work is done, instead of several for the same thing.",
        ),
      },
    ],
  },
  {
    version: "0.4.9",
    steps: [
      {
        id: "phone-panels",
        icon: SmartphoneIcon,
        title: msg("Side panels made for your phone"),
        body: msg(
          "On your phone, swipe in from the left edge to open the sidebar, and swipe a side panel back toward its edge to close it. Rows are bigger to tap, and keyboard shortcut hints stay out of the way.",
        ),
      },
      {
        id: "pairing-links-on-host",
        icon: LinkIcon,
        title: msg("Pairing links point at your computer"),
        body: msg(
          "Pairing and share links now open straight on the computer that made them, so a new phone or laptop connects to your own VZN and nothing else.",
        ),
        target: "#phone-notifications",
        settingsPage: "/settings/general",
      },
      {
        id: "tailscale-mac-app",
        icon: WifiIcon,
        title: msg("Works with the Tailscale Mac app"),
        body: msg(
          "VZN now finds Tailscale when it's installed from the Mac App Store, so Tailscale HTTPS and phone alerts can be turned on without installing anything else.",
        ),
      },
    ],
  },
  {
    version: "0.4.8",
    steps: [
      {
        id: "space-updates",
        icon: LayersIcon,
        title: msg("Spaces keep you posted"),
        body: msg(
          "When a thread in a Space finishes, fails or needs you, the Space's main chat gets an update. Threads that land close together share one update, grouped into Needs you, Failed, Done and Still working. Click a thread to open it beside the chat. Routine progress stays in the thread.",
        ),
        target: '[data-tour="spaces"]',
      },
      {
        id: "smart-memory",
        icon: BrainIcon,
        title: msg("Smart project memory"),
        body: msg(
          "When a decision comes up in chat, the agent suggests saving it as a card: Save, Edit or Dismiss. Every later thread in the Space or project reads what you saved. See and edit it all under Context > Memory, or in project settings.",
        ),
      },
      {
        id: "handoffs-pinned",
        icon: PanelLeftIcon,
        title: msg("Handoffs stay in view"),
        body: msg(
          "The Handoffs preview now sits at the top of the agents panel, so a long crew no longer pushes it out of sight.",
        ),
      },
      {
        id: "cost-per-thread",
        icon: ReceiptIcon,
        title: msg("See what each thread costs"),
        body: msg(
          "The Usage page breaks cost and tokens down by thread and by crew member. Pick Thread or Crew under Breakdown, and 24 hours or 7 days at the top. Usage from your other computers is included and counted once.",
        ),
      },
      {
        id: "thread-replay",
        icon: HistoryIcon,
        title: msg("Replay a thread"),
        body: msg(
          "Open any thread's title menu, or search Replay thread, to scrub through everything it did: each prompt, command, file edit and reply, with its diff and the files touched so far. Press play to watch it back, then show that moment in the chat, fork a new thread from it, or rewind to it.",
        ),
      },
      {
        id: "phone-companion",
        icon: SmartphoneIcon,
        title: msg("Your crew, from your phone"),
        body: msg(
          "Open a pairing link on your phone and add VZN to its home screen. You get a phone home with who needs you, Approve and Deny buttons, your Spaces and recent chats. Turn on Phone notifications there to get a buzz when a thread needs you or finishes.",
        ),
        target: "#phone-notifications",
        settingsPage: "/settings/general",
      },
    ],
  },
  {
    version: "0.4.5",
    steps: [
      {
        id: "remote-mode",
        icon: MonitorIcon,
        title: msg("Work on your other computer"),
        body: msg(
          "Remote mode lets one computer drive another. Pair the host here under Environments, then set Remote mode to it: new chats, Spaces, agents, routines, mods and plugins use that computer, and its chats show up live. The sidebar shows which computer you are on.",
        ),
        target: "#remote-mode-section",
        settingsPage: "/settings/connections",
      },
    ],
  },
  {
    version: "0.4.3",
    steps: [
      {
        id: "spaces-home",
        icon: LayersIcon,
        title: msg("Spaces have a home of their own"),
        body: msg(
          "Spaces now open from their own page, with pinned spaces first. A new space needs only a name and an icon; add folders and repos later from its Context tab. Each space opens with its chat on the left and its threads and context on the right. Pin, archive or delete a space from its menu.",
        ),
        target: '[data-tour="spaces"]',
      },
      {
        id: "fresh-headlines",
        icon: SmileIcon,
        title: msg("Fresh headlines"),
        body: msg(
          "Each new chat opens with a new headline written by Claude Haiku from your name, crew, project and recent chats. It stays put instead of changing while you sit there. Turn it off in Settings, Mods.",
        ),
        settingsPage: "/settings/mods",
      },
    ],
  },
  {
    version: "0.4.2",
    steps: [
      {
        id: "new-chat-headline",
        icon: SmileIcon,
        title: msg("A livelier new chat"),
        body: msg(
          "New chats now greet you with your crew on deck and a headline that changes every few seconds, naming you and your agents. Add your name in Settings, Mods. The project picker moved under the composer, on the left.",
        ),
        settingsPage: "/settings/mods",
      },
    ],
  },
  {
    version: "0.4.1",
    steps: [
      {
        id: "face-styles",
        icon: SmileIcon,
        title: msg("Face styles"),
        body: msg(
          "Draw your agents as boxed emoticons or rounded heads, or describe a new style and Claude designs it. Every character can wear any style. Pick one when you edit an agent, or use it for the whole crew.",
        ),
        target: 'a[href$="/agents"]',
      },
    ],
  },
  {
    version: "0.4.0",
    steps: [
      {
        id: "dashboard",
        icon: LayoutDashboardIcon,
        title: msg("Your arcade dashboard"),
        body: msg(
          "A new chat opens on a game-style HUD hosted by your lead agent: streaks, XP levels, ranks and badges to earn, your usage limits, and how much you have built each day.",
        ),
        target: "[data-vzn-new-chat-stats]",
      },
      {
        id: "character-faces",
        icon: SmileIcon,
        title: msg("Character faces"),
        body: msg(
          "Give your agents the pixel faces of film, TV and game characters, from Homelander to Kratos, each with its own animation. Pick one when you edit an agent, or describe your own and Claude draws it, hats and heart eyes included.",
        ),
        target: 'a[href$="/agents"]',
      },
      {
        id: "spaces",
        icon: LayersIcon,
        title: msg("Spaces"),
        body: msg(
          "A Space is an orchestrator chat on a folder plus the threads it opens. Its threads stay inside the Space, so your chats list stays clean. Start one with + next to Spaces.",
        ),
        target: '[data-tour="spaces"]',
      },
      {
        id: "sidebar-sections",
        icon: PanelLeftIcon,
        title: msg("Sidebar sections"),
        body: msg(
          "Right-click anything at the top of the sidebar to move it into a section, start a new section, or hide it. Your mods sit here too, pinned wherever you like.",
        ),
        target: '[data-tour="sidebar-sections"]',
      },
      {
        id: "mods",
        icon: BlocksIcon,
        title: msg("Mods"),
        body: msg(
          "Build your own pages, panels and themes by describing them to Claude. Turn them on, off, or change them in Settings > Mods.",
        ),
        target: '[data-settings-section="/settings/mods"]',
        settingsPage: "/settings/mods",
      },
      {
        id: "plugins",
        icon: PlugIcon,
        title: msg("Plugins & connectors"),
        body: msg(
          "See and manage the Claude plugins, MCP servers, claude.ai connectors and Claude app extensions on this computer. Changes stay in sync with Claude.",
        ),
        target: '[data-settings-section="/settings/plugins"]',
        settingsPage: "/settings/plugins",
      },
      {
        id: "glow-pill",
        icon: MicIcon,
        title: msg("Glow Pill"),
        body: msg(
          "Talk to VZN from any app. Double-tap Right Option (Right Alt on Windows) to open the Glow Pill, or hold it while you speak. Name a Space, project or chat and your prompt goes there.",
        ),
        target: '#voice-popup, [data-settings-section="/settings/voice"]',
        settingsPage: "/settings/voice",
      },
      {
        id: "easier-setup",
        icon: RocketIcon,
        title: msg("Easier setup"),
        body: msg(
          "New to Claude Code? VZN now installs it and signs you in for you, with no terminal needed.",
        ),
      },
      {
        id: "windows",
        icon: MonitorIcon,
        title: msg("Better on Windows"),
        body: msg(
          "The title bar buttons sit beside the agents panel, updates keep VZN in its own folder, and VZN starts reliably after an install.",
        ),
      },
    ],
  },
];
