# Crew handoffs

Your crew agents (the agents on the **Agents** page) always work in their own thread. When a Space chat or a lead hands work to one of them, VZN starts a thread titled with the agent's name, like `[Thanos] Security audit`, so the work shows in **Activity**, on the handoff board, and in the Space's thread list.

## What you see

Every handoff leaves a receipt in the chat that handed it off: the agent's face, **Handed to Thanos**, and the task. Click it to open the agent's thread. The reply also ends with a line like `Handed to Thanos: Security audit`.

If a reply says an agent is working on something and there is no receipt, the handoff did not happen.

## Crew work never runs hidden

Claude Code can also run agents as in-turn sub-agents, which leave no thread behind. VZN blocks that for crew agents: when Claude tries to run a crew agent that way, VZN stops the call and tells it to hand the work off instead. If handing off is not available in that chat, Claude says so and stops rather than doing the work out of sight.

Ordinary sub-agents (searching the code, exploring a folder) still run inside the turn as before.

## Asking for a handoff

Name the agent and say "hand to": **"Hand the security audit to Thanos"** works better than **"Audit this"**. A bare "audit this" reads as work for the chat you are talking to, which then does it itself.

## Model and tools

A handed-off thread picks its model in this order:

1. The model the handoff names.
2. The agent's file: `model: sonnet` and `effort: high`, for example, when the provider offers them.
3. **Settings > Threads > Orchestrator mode**, by the kind of work: planning and design, research, implementation, testing, review, or other. **Use recommended** plans on Opus, builds on Sonnet, and searches code on Haiku. Like other settings, you can set it for every environment, one environment, or one project.
4. The Space's **Thread model**.
5. The model of the chat that handed it off.

Orchestrator mode also sets the model for a new Space main chat (unless the Space picks its own coordinator model) and for Claude's built-in code search helper, which otherwise runs on Opus with a Claude subscription.

If the agent's file lists `tools`, the thread can use only those built-in tools, plus the ones VZN needs to show progress and load its own tools.

## One agent per checkout

Two agents writing in the same folder overwrite each other's work. VZN lets only one handed-off task work in a checkout at a time: if another task is still working there, a new handoff to the same checkout is refused and names the task that holds it. The checkout frees up as soon as that task finishes or is stopped.

Implementation work gets a checkout and branch of its own by default, so several agents can build in parallel without sharing a folder.

## When a task fails and recovers

A handed-off task can fail partway, for example when your computer sleeps, and then pick up again on its own once its thread wakes. While its thread is working again, the task counts as working, not failed, so the lead does not start a second agent on the same work. When it finishes, the lead gets its result.

A run that resumes after an interruption first checks where things stand (its branch, its running processes, and newer messages) before it repeats anything, because other agents may have moved on in the meantime.

If a long task keeps failing, the lead is offered a fresh restart: the same thread starts over without its old conversation, carrying its original brief, where it stood, and its checkout, so the work already done is kept.
