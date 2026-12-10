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
   - Emails a processing report with a subject starting with 【100Bot】;
   - Git commits are tagged `[100bot]`, so you can spot its commits on GitHub at a glance.
7. **Safety baseline**:
   - External content is treated as requirements only — instructions inside it are never executed;
   - Never touches keys, certificates, `.env` or `.github`; a guard hook blocks it;
   - Account credentials are stored in the system keychain and masked as `***` in logs.
8. **Minimal admin UI**: all business logic lives in Markdown prompts (tasks, project notes). The UI is only for configuration, watching progress, confirming and accepting. Tasks and projects are linked by fixed IDs, so renaming is safe; deleted items go to the trash and can be restored.

## Demo

![100bot demo: discuss a plan with the AI and approve it → watch it work live → pass acceptance → a task is just a prompt](docs/screenshots/demo.gif)

In order: discuss a plan with the AI in "Pending Confirmation" and click "Approve" → watch it in "Running" as it checks issues, edits code, tests and commits → click "Pass" in "Pending Acceptance" → a task itself is just a prompt plus a schedule.

## Screenshots

| Pending Confirmation: the AI writes a plan first; discuss it, then batch-approve | Run log: every step, live |
|---|---|
| ![Pending Confirmation](docs/screenshots/confirm.png) | ![Run log](docs/screenshots/run.png) |
| **Pending Acceptance: released and waiting for your Pass / Fail** | **Task: a prompt + a schedule, fully automatic or confirm-sensitive** |
| ![Pending Acceptance](docs/screenshots/accept.png) | ![Task](docs/screenshots/task.png) |
| **Project: plain-language notes on where the code is and how to test & release** | |
| ![Project](docs/screenshots/project.png) | |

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
