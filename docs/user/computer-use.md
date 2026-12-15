# Computer use

Claude can work the apps on your computer for you. For example: "open Premiere Pro, render this timeline and send the video to the Team group on WhatsApp as a document."

## Turn it on

Turn on **Settings → Devices → Computer use**. On macOS, allow **Screen Recording** and **Accessibility** for VZN when the settings page asks. The setting applies to agent sessions that start after you change it, and only to Claude.

## How Claude works

- **In the background first.** Where it can, Claude uses scripts and app command lines (AppleScript, an app's own scripting, `ffmpeg`, PowerShell), so you can keep using the computer.
- **Full control when it must.** For steps that have no scripted way, Claude takes the mouse and keyboard. It plans several clicks and keystrokes at a time and checks the screen after each batch.
- **It asks once.** In Full access it doesn't ask. In other modes each chat asks before its first click or keystroke; after you approve, the rest of that chat's clicks and keystrokes run without asking. Scripts and shell commands still follow the chat's mode, so pick **Full access** for a task you want to run hands-free. Claude also stops to ask before it pays for anything, sends a message, email or file, deletes anything, or changes account settings, even when your request already named that step.

## Watch, take over or stop

While Claude drives, the edge of the screen glows and a **Stop** button sits at the top of the screen. Claude's screenshots leave both out.

- **Press Esc** to take over. Claude pauses, tells you where it got to, and asks before it touches the mouse or keyboard again. Moving the mouse doesn't count, so you can reach the bar or another window without stopping Claude. (On macOS; elsewhere, use Stop.)
- **Press Stop** to end the task. Claude stops at its next step.
- **Answer on the bar.** When Claude needs your OK while it works, such as for its first click or a script, the bar at the top shows what it wants to do with **Allow** and **Deny**, so you don't have to open VZN.

The glow and Stop button show on the main display of the computer Claude is driving, in the VZN desktop app. When you drive another computer in Remote mode, they show on that computer.

## Limits

- Claude sees the main display only.
- Claude reads the screen from screenshots, not live video, so a long task in an unfamiliar app can take a few minutes.
- On Linux, Claude can't list or switch windows by name.
