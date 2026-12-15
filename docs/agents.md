# Send an issue to an agent

![The issue overlay, with Send to agent… at the top right](img/issue.png)

**Send to agent…** is in the card menu and in the issue overlay. It opens a
dialog where you pick an installed agent, a folder, the issue fields to
include, and any extra instructions. The folder can be typed, browsed, or one of
the last five you used. The dialog starts on the last folder you used for that
Jira site.

**Start agent** opens a new tab, named after the issue, in the Herdr space of
that folder. If no space has that folder, it makes one. The agent runs in your
interactive shell, and its first message is the issue:

1. your configured prompt
2. the issue's key, summary, and link
3. the fields you chose, then the description and comments
4. your extra instructions

The shell stays open when the agent exits. Your focus stays where it is, and a
notification takes you to the agent.

While the agent runs, its card carries a badge with its state: `working`,
`blocked`, `done`, or `idle`. Click the badge to jump to the agent. The mod finds
the agent through the terminal's `herdr-jira.issue=KEY` label.
