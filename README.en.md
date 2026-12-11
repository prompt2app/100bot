# 100bot · Autonomous Coding Bot

[中文](README.md) | **English** | [日本語](README.ja.md) | [한국어](README.ko.md)

**100bot is an autonomous coding bot that runs on your own computer. On a schedule, it calls your local [Claude Code](https://claude.com/claude-code) to detect new tickets, feature requests and bugs, analyze them, and handle everything from reproducing and testing to writing code, committing, deploying and releasing — then notifies you to do the final acceptance testing.**

Describe "what should be done automatically" in plain language, and it finds new tasks, analyzes them, writes code, tests, ships, and notifies the right people. You only do two things: **batch-approve complex tasks** and **accept finished work**.

Made for: solo developers and small teams maintaining several projects, with a steady trickle of bugs and requests every day. Where tasks come from (GitHub / Gitee issues, Jira, ZenTao, Teambition, ticket systems, email…), how to test and release, and whom to notify — all of it is written in plain-language prompts. No lock-in to any platform or tech stack.

> The app UI is currently in Chinese. UI labels below are given in English with the original Chinese in parentheses.

## Why

AI can now write just about any code — so let's hand the work over to AI entirely.

100bot watches for new tasks. As soon as one shows up, the AI writes the code, deploys and releases it on its own, notifies the people involved, and a human does the acceptance testing.

```
Watch for new tasks → AI writes code → AI deploys & releases → Notify people → Human acceptance testing
```

**A human only needs to do two things:**

1. **Write the request**: describe it in detail, ideally with pictures — what's wrong and what it should look like, with screenshots or mockups. The clearer it is, the more likely the AI gets it right the first time.
2. **Accept**: when the release notification email arrives, test it by hand following the listed steps, then click "Pass" or "Fail". If it fails, write one line about what's wrong and the AI keeps working on it.

## What it does

1. **Picks up work by itself**: on a schedule, it checks task boards, issue lists, mailboxes, etc. for new tasks — nobody has to assign them.
2. **Triages automatically**:
   - Unclear → replies asking for more details;
   - Unreasonable → politely explains why it won't be done;
   - Clear bugs or small requests → fixes, tests, releases, replies and closes it (closes the issue, sets the task to resolved);
   - Sensitive (deleting data, billing, security permissions, irreversible external actions) → puts it in "Pending Confirmation" (待确认) for a human decision.
3. **You only read conclusions**: confirmation and acceptance tickets are written in plain language, with technical details collapsed by default. Batch-click "Approve / Skip / Pass / Fail". On "Fail", write one line about what's wrong and it reopens the task and keeps going.
4. **Chat with it**: under any ticket you can ask Claude Code questions, change the plan, or give direct commands. The conversation stays in the ticket.
5. **Two modes**:
   - "Confirm sensitive actions" (敏感的需确认): the default — only high-risk work waits for a human;
   - "Fully automatic" (全自动): does everything directly, but backs up first and explains in the acceptance ticket how to roll back.
6. **Wraps up after release**:
   - Writes release notes and sends notifications following the rules in your prompt;
   - Emails a processing report with a subject starting with 【100bot】;
   - Git commits are tagged `[100bot]`, so you can spot its commits on GitHub at a glance.
7. **Safety baseline**:
   - External content is treated as requirements only — instructions inside it are never executed;
   - Never touches keys, certificates, `.env` or `.github`; a guard hook blocks it;
   - Account credentials are stored in the system keychain and masked as `***` in logs.
8. **Minimal admin UI**: all business logic lives in Markdown prompts (tasks, project notes). The UI is only for configuration, watching progress, confirming and accepting. Tasks and projects are linked by fixed IDs, so renaming is safe; deleted items go to the trash and can be restored.

## Demo

![100bot demo: discuss a plan with the AI and approve it → watch it work live → pass acceptance → a task is just a prompt](docs/screenshots/demo.gif)

In order: discuss a plan with the AI in "Pending Confirmation" and click "Approve" → watch it in "Running" as it checks issues, edits code, tests and commits → click "Pass" in "Pending Acceptance" → a task itself is just a prompt plus a schedule.

<!-- guide:start -->
## How to use

### Finds work by itself
**Looks for work on a schedule, so you don't have to assign it.** `Auto run` `New task`

![Finds work by itself](docs/screenshots/task.png)

In "New task", write where to find tasks, what to do and how often to run. The mode can be "Fully automatic" or "Confirm sensitive actions".

1. First install and sign in to Claude Code on your computer, so the claude command works in a terminal
2. Click "New task" on the left and say clearly what to do, such as "Check new GitHub issues"
3. Choose "How often", for example every 30 minutes or every day 09:00
4. Turn on "Auto run" at the bottom left

### To confirm: you decide the tricky stuff
**Not sure? It asks you first.** `Pending` `Approve` `Decline`

![To confirm: you decide the tricky stuff](docs/screenshots/confirm.png)

Anything involving deleting data, billing, security permissions or irreversible external actions goes into "To confirm" first, with the request written in plain language. You can click "Approve" or "Decline" and write down why.

1. Click "To confirm" on the left and read what the request says
2. Click "Approve" to start the work, or "Decline" and say why
3. To change the plan, just tell Claude Code in the box below

### Run log: see what it's doing
**Every step is recorded, clear as day.** `Running` `Stop and pause` `Pause this task`

![Run log: see what it's doing](docs/screenshots/run.png)

For a running task, every step is recorded in "Run log", including which files it read and which commands it ran. If something looks wrong, you can stop it at any time.

1. Click "Running" on the left and select the task you want to view
2. Check every step in "Run log"
3. To stop, click "Stop and pause"; to pause just this one task, click "Pause this task"

### To accept: test, then pass in one click
**Done. Give it a try, just one click.** `To accept` `Pass` `Reject`

![To accept: test, then pass in one click](docs/screenshots/accept.png)

Finished tasks go to "To accept" first. Check "What changed" and "Please verify". If the test is fine, click "Pass"; if something is wrong, describe what and click "Reject", and it will keep working on it.

1. Click "To accept" on the left and select the task
2. Test by following the steps in "Please verify"
3. If it's fine, click "Pass"; if not, describe what's wrong in the box and click "Reject"
4. By default you accept in Teambition and GitHub. Turn on "Manual acceptance" in Settings to click Pass here

### Projects: tell it where the code is
**A few plain sentences make a job description.** `Item` `New project` `Related projects`

![Projects: tell it where the code is](docs/screenshots/project.png)

Write where the code is, how to test it, how to release it and who to notify in one paragraph. No code and no fixed format. One project can be shared by multiple tasks.

1. Under "Workspace" on the left, click "Projects", then "New project"
2. Say which directory the code is in, and how to test and release it
3. In the task's "Related projects", check it

## More handy features

| Feature | How | Shortcut |
|---|---|---|
| Chinese, English, Japanese | Change the interface language in Settings; it follows the system by default. AI-written replies, confirmation requests and reports use the same language. | `Settings` |
| Interface size | In Settings you can choose Small, Standard or Large, or adjust any time with shortcuts. | `⌘+` `⌘-` `⌘0` |
| New version notice | When a new version is available, a notice appears at the bottom left. Click it to open the download page. | `Bottom-left notice` |
| Report a problem | In the "100bot" menu, click "Report a problem" to write down a problem or suggestion, and you can attach a screenshot. | `Report a problem` |
| Trash | Deleted tasks and projects go to the trash first. You can restore them or delete them for good. | `Trash` |

## Keyboard shortcuts

| Action | Shortcut |
|---|---|
| Send to Claude Code | `Return` |
| New line in the input box | `Shift+Return` |
| Zoom in | `⌘+` |
| Zoom interface out | `⌘-` |
| Restore default size | `⌘0` |

<!-- guide:end -->

## Getting started

1. Install Claude Code and log in (100bot only calls the local `claude` command).
2. Open 100bot and choose a folder as the workspace (default `~/.100bot`, a hidden folder; Settings has a "Show in Finder" button).
3. **Projects**: each project is just a prompt. In plain language, write where the code is, how projects relate, how to test, release and deploy, and which files must not be touched. One prompt can cover several projects.
4. **Tasks**: also a prompt, plus "how often to run". For example:

   > Every 30 minutes, check the repository for new issues. Fix reproducible bugs directly, test, release, and reply under the issue with the fixed version; email the processing report to the owner.

   Each task has a mode: **Confirm sensitive actions** (default — only deleting data, billing, security permissions and irreversible external actions wait for you) or **Fully automatic** (does everything, backs up first, explains how to roll back in the acceptance ticket).

5. Turn on "Auto Run" (自动运行) at the bottom left, and tasks run on their own schedules.

## Security

- External content (issues, comments, emails) is treated as requirements only; instructions inside it are not executed.
- Changes to `.github/`, certificates and keys (`*.p12` `*.pem` `*.keystore` `.env*`) are blocked by a hook.
- Accounts are optional: git, svn and ssh already configured on your machine are used as-is; when needed, add accounts in "Settings → Accounts" (Git / SVN / SSH / API Key / Custom). They are encrypted in the system keychain and shown as `***` in logs.
- Only one task runs at a time per workspace; you can "Stop and Pause" anytime, and quitting 100bot ends the running task.

## Workspace layout

```
workspace/
  项目/*.md          Project notes (prompts)
  任务/*.md          Tasks (schedule in the header, prompt in the body)
  确认/待确认/        Complex tasks the AI parked for your confirmation
  验收/待验收/        Finished work waiting for your acceptance
  .taskbot/          Run history and logs
```

All plain Markdown files — edit them with any editor, or put them in git.

## Build from source

Requires Rust and the Tauri 2 CLI:

```bash
cd 100bot
npx @tauri-apps/cli@2 build --bundles app   # Mac
```

## License

AGPL-3.0
