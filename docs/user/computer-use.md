# Computer use

Claude can work the apps on your computer for you. For example: "open Premiere Pro, render this timeline and send the video to the Team group on WhatsApp as a document."

## Turn it on

Turn on **Settings → Devices → Computer use**. On macOS, allow **Screen Recording** and **Accessibility** for VZN when the settings page asks. The setting applies to agent sessions that start after you change it, and only to Claude.

## How Claude works

- **In the background first.** Where it can, Claude uses scripts and app command lines (AppleScript, an app's own scripting, `ffmpeg`, PowerShell), so you can keep using the computer.
- **Pressing buttons directly, on macOS.** Claude can read an app's buttons, fields and menus and use them without moving your mouse or bringing the app to the front.
- **Full control when it must.** For steps that have no other way, Claude takes the mouse and keyboard. It plans several clicks and keystrokes at a time and checks the screen after each batch.
- **It asks once.** In Full access it doesn't ask. In other modes each chat asks before its first click or keystroke. After you allow that, the rest of the chat runs on its own, scripts and shell commands included, until you press Esc or Stop. Commands that delete files still follow the chat's mode.
- **It asks before risky steps, on the bar.** Before Claude pays for anything, sends a message, email or file, deletes anything, or changes account settings, the bar at the top of your screen shows exactly what it will do, with **Allow** and **Deny**. It asks each time, in every mode, even when your request already named that step.

On macOS, if an app changes after Claude last looked at it, for example because you clicked in it or a window moved, Claude's next click there is refused and it looks again first.

## Watch, take over or stop

While Claude drives, the edge of the screen glows and a **Stop** button sits at the top of the screen. Claude's screenshots leave both out.

- **Press Esc** to take over. Claude pauses, tells you where it got to, and asks before it touches the mouse or keyboard again. Moving the mouse doesn't count, so you can reach the bar or another window without stopping Claude. (On macOS; elsewhere, use Stop.)
- **Press Stop** to end the task. Claude stops at its next step.
- **Answer on the card.** Whenever Claude needs your OK, in any chat and whether or not it's using the screen, a card at the top of your screen shows what it wants to do, with **Allow** and **Deny**, so you don't have to open VZN. Questions Claude asks you still open in VZN.

The glow and Stop button show on the main display of the computer Claude is driving, in the VZN desktop app. When you drive another computer in Remote mode, they show on that computer.

## Limits

- In screenshots, Claude sees the main display only.
- Some apps show few of their buttons to other programs. In those, Claude uses screenshots and the mouse.
- Claude can't read or fill in password fields directly, and can't press VZN's own buttons that way.
- Claude reads the screen from screenshots, not live video, so a long task in an unfamiliar app can take a few minutes.
- On Linux, Claude can't list or switch windows by name.
