# Send an issue to an agent

![The issue overlay, with Send to agent… at the top right](img/issue.png)

**Send to agent…** is in the card menu and in the issue overlay. It opens a
dialog where you pick an installed agent, a folder, the issue fields to
include, and any extra instructions. The folder can be typed, browsed, or one of
the last five you used. The dialog starts on the last folder you used for that
Jira site.

## Skills

The **Skills** row lists the skills the dialog finds, in two groups: **Global**
(`agent.skills.global`, `~/.claude/skills` and `~/.agents/skills` by default) and
**This folder** (`agent.skills.local` inside the folder you picked). A skill is a
subfolder that holds a `SKILL.md`. Each chip shows the skill's `name` from its
front matter, or its folder name, and hovering shows its `description`. A skill
that two folders reach, for example through a symlink, is listed once. When both
groups have a skill with the same name, each chip carries its group.

Pick zero or more. The list updates when you change the folder, and the dialog
remembers your choice for each folder and Jira site. Until you choose, the skills
named in `agent.skills.default` start selected. `jira.send:KEY:now` uses the
remembered or default choice for its folder. **Start agent** adds this to the
first message, so any agent can read the skills:

```
Use these skills for this task:
- triage: /home/me/.claude/skills/triage/SKILL.md
- dev-loop: /work/repo/.agents/skills/dev-loop/SKILL.md
```

## Starting

**Start agent** opens a new tab, named after the issue, in the Herdr space of
that folder. If no space has that folder, it makes one. The agent runs in your
interactive shell, and its first message is the issue:

1. your configured prompt
2. the skills you chose, if any
3. the issue's key, summary, and link
4. the fields you chose, then the description and comments
5. your extra instructions

The shell stays open when the agent exits. Your focus stays where it is, and a
notification takes you to the agent.

While the agent runs, its card carries a badge with its state: `working`,
`blocked`, `done`, or `idle`. Click the badge to jump to the agent. The mod finds
the agent through the terminal's `herdr-jira.issue=KEY` label.
