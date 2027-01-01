# Continue between Pi and q5m

Use interactive Pi in a reviewed, trusted q-pi checkout, or a Pi RPC host
that shows selections, editors, notifications and confirmations. Run `/reload`
in Pi or start a fresh agent after checkout. The commands use the **signed-in
`q5m` executable on that host** (0.3+, `q5m sessions --help`), not the
optional global Pi package. See [setup](setup.md) if a command is missing.

## From the web to Pi and back

1. Enter `/q5m-sessions`, choose **Personal** or a named **Space**, then pick
   a conversation. **More conversations** and **Older messages** page through
   the results. If you know the exact session UUID, `/q5m-sessions UUID` opens
   it directly. The session's own agent and Home apply, not `q5m context`.
2. Choose **Done (view only)** to stop. Browsing does not mark messages read,
   add them to the model context, or send a reply.
3. To use local tools, choose **Continue here in Pi** and approve adding the
   displayed excerpt to this Pi conversation. For example, ask Pi to build a
   local prototype from the plan you were discussing. Your next prompt is a
   normal Pi turn. Nothing is forwarded back automatically.
4. Use `/q5m-sessions last` to reopen the linked conversation and see any web
   updates. **Reply in q5m** starts with a blank message. **Hand off a note
   from Pi** can use your last Pi answer. Either runs the remote agent once
   you confirm. Replying to an archived conversation unarchives it.

## From Pi to a new web conversation

Ask Pi for a concise handoff first, for example: “Summarize our decisions and
open questions. Omit private details, file contents and commands.” Then:

1. Enter `/q5m-handoff`. Pick a Home and an installed agent. No conversation
   is created just by opening the picker.
2. Write a note or use Pi's last completed answer as quoted background.
   In the terminal, edit the draft before confirming. RPC hosts show the
   quoted draft in the confirmation; cancel and choose **Write my own note**
   to replace it. Don't put message text in slash command arguments.
3. Check the text, agent and Home. Confirm only if you want q5m to store
   this message and run the agent, including possible tool use. Follow the
   returned web link when available, or reopen the session by ID.

## What crosses the boundary

- The handoff is **one reviewed message**, not transcript sync. The optional
  draft uses only text from the last completed assistant answer on the active
  Pi branch. It excludes tool calls/results, thinking blocks, attachments,
  system messages and other branches. If the answer is unavailable or longer
  than 7,500 characters, write a note instead. Drafts are limited to 10,000
  characters. Review for sensitive information, especially before using a Space.
- History shows user and assistant text only, up to the last 8,000 characters
  of a page of 20 stored rows. Continuing locally adds that excerpt as quoted,
  untrusted context, not a command. It may be saved locally and sent to your
  model provider. Your host may also retain dialogs and notifications. See
  [privacy](privacy.md). No switch of agent, tools or saved Home is implied.
- Sending uses stdin, not the shell command line. Pi records request and
  destination identifiers on the current branch, not the submitted text in
  the receipt. `/q5m-sessions last` follows the last import or submission on
  that branch, never the most recently active server thread. Browsing alone
  doesn't change the link. Ephemeral or otherwise empty Pi sessions may not
  persist these identifiers after exit.

## If a reply is still running

The CLI waits briefly for a result. **Queued** or **running** is not completion.
`/q5m-sessions status` checks the last submission on this branch by request ID
without resending. A timeout or disconnect does not cancel remote work. If a
new conversation's ID never came back, keep the request ID and check q5m's
conversation list before doing anything else. A fresh submission is a new
request, not a safe retry. For structured results or recovery, use q5m itself.
