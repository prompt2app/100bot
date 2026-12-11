#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod acct;
mod discuss;
mod guard;
mod i18n;
mod run;
mod sched;
mod ws;
#[cfg(test)]
mod deep_tests;

use run::{App, Inner, Run, Settings, Step};
use serde::Serialize;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};
use ws::{Pending, Project, Task};

type R<T> = Result<T, String>;

#[derive(Serialize)]
struct Overview {
    root: String,
    paused: bool,
    accept_on: bool,
    /// 实际用的界面语言 zh / en / ja；lang_pref 是设置里选的（空 = 跟随系统）
    lang: String,
    lang_pref: String,
    claude: Option<String>,
    current: Option<Run>,
    queue: Vec<String>,
    confirm: usize,
    accept: usize,
    today_ok: usize,
    today_failed: usize,
}

#[derive(Serialize)]
struct TaskRow {
    #[serde(flatten)]
    task: Task,
    state: String, // run | queued | ok | bad | off | new
    last_time: Option<String>,
    last_summary: String,
    next: Option<String>,
    schedule_error: Option<String>,
}

fn root(app: &App) -> PathBuf {
    app.inner.lock().unwrap().root.clone()
}

#[tauri::command]
fn overview(app: State<App>) -> Overview {
    let g = app.inner.lock().unwrap();
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let todays: Vec<&Run> = g.runs.iter().filter(|r| r.start.starts_with(&today)).collect();
    Overview {
        root: g.root.display().to_string(),
        paused: g.paused,
        accept_on: run::ACCEPT.load(std::sync::atomic::Ordering::Relaxed),
        lang: i18n::lang().into(),
        lang_pref: i18n::pref(),
        claude: g.claude.as_ref().map(|p| p.display().to_string()),
        current: g.current.and_then(|id| g.runs.iter().find(|r| r.id == id).cloned()),
        queue: {
            let tasks = ws::load_tasks(&g.root);
            g.queue.iter().map(|q| tasks.iter().find(|t| &t.id == q).map(|t| t.name.clone()).unwrap_or_else(|| q.clone())).collect()
        },
        confirm: ws::list_pending(&g.root, "confirm").len(),
        accept: ws::list_pending(&g.root, "accept").len(),
        today_ok: todays.iter().filter(|r| r.status == "ok").count(),
        today_failed: todays.iter().filter(|r| r.status == "failed" || r.status == "timeout").count(),
    }
}

#[tauri::command]
fn list_tasks(app: State<App>) -> Vec<TaskRow> {
    let root = root(&app);
    let now = chrono::Local::now();
    ws::load_tasks(&root).into_iter().map(|t| {
        let (last, cur, queued, paused) = {
            let g = app.inner.lock().unwrap();
            let last = g.runs.iter().rev().find(|r| r.task_id == t.id && r.status != "running").cloned();
            let cur = g.current.and_then(|id| g.runs.iter().find(|r| r.id == id)).map(|r| r.task_id == t.id).unwrap_or(false);
            (last, cur, g.queue.contains(&t.id), g.paused)
        };
        let sched = sched::parse(&t.schedule);
        let state = if cur { "run" } else if queued { "queued" } else if !t.enabled { "off" } else {
            match last.as_ref().map(|r| r.status.as_str()) { Some("ok") => "ok", Some("stopped") => "ok", Some(_) => "bad", None => "new" }
        };
        let next = match (&sched, t.enabled && !paused) {
            (Ok(s), true) => Some(sched::next(s, app.last_start(&t.id), now).format("%m-%d %H:%M").to_string()),
            _ => None,
        };
        TaskRow {
            state: state.into(),
            last_time: last.as_ref().map(|r| r.start.clone()),
            last_summary: last.map(|r| r.summary).unwrap_or_default(),
            next,
            schedule_error: sched.err(),
            task: t,
        }
    }).collect()
}

#[tauri::command]
fn save_task(app: State<App>, task: Task) -> R<String> {
    sched::parse(&task.schedule)?;
    let id = ws::save_task(&root(&app), &task)?;
    // 运行记录里显示的名字跟着改
    let mut g = app.inner.lock().unwrap();
    for r in g.runs.iter_mut().filter(|r| r.task_id == id) { r.task = task.name.clone(); }
    Ok(id)
}

#[tauri::command]
fn set_enabled(app: State<App>, id: String, enabled: bool) -> R<()> {
    ws::set_enabled(&root(&app), &id, enabled)
}

#[tauri::command]
fn delete_item(app: State<App>, kind: String, id: String) -> R<()> {
    ws::delete(&root(&app), &kind, &id)
}

#[tauri::command]
fn list_projects(app: State<App>) -> Vec<Project> {
    ws::load_projects(&root(&app))
}

#[tauri::command]
fn save_project(app: State<App>, id: Option<String>, name: String, body: String) -> R<String> {
    ws::save_project(&root(&app), id.as_deref().unwrap_or(""), &name, &body)
}

#[tauri::command]
fn list_pending(app: State<App>, kind: String) -> Vec<Pending> {
    ws::list_pending(&root(&app), &kind)
}

#[tauri::command]
async fn decide(app: State<'_, App>, kind: String, files: Vec<String>, decision: String, note: String) -> R<Vec<String>> {
    let root = root(&app);
    let mut tasks = vec![];
    for f in files {
        let t = ws::decide(&root, &kind, &f, &decision, &note)?;
        if !t.is_empty() && !tasks.contains(&t) { tasks.push(t); }
    }
    // 单子里写的可能是 ID 也可能是旧名字，都换成 ID 再排队
    for t in &tasks { if let Some(tk) = ws::find_task(&root, t) { app.enqueue(&tk.id); } }
    Ok(tasks)
}

#[tauri::command]
fn list_runs(app: State<App>, task: Option<String>, limit: usize) -> Vec<Run> {
    let g = app.inner.lock().unwrap();
    g.runs.iter().rev().filter(|r| task.as_ref().map(|t| &r.task_id == t).unwrap_or(true)).take(limit).cloned().collect()
}

#[tauri::command]
fn run_steps(app: State<App>, id: u64, from: usize) -> Vec<Step> {
    let g = app.inner.lock().unwrap();
    let Some(r) = g.runs.iter().find(|r| r.id == id) else { return vec![] };
    let steps = if r.steps.is_empty() { run::steps_from_log(std::path::Path::new(&r.log)) } else { r.steps.clone() };
    steps.into_iter().skip(from).collect()
}

#[tauri::command]
fn run_now(app: State<App>, id: String) -> bool {
    app.enqueue(&id)
}

#[tauri::command]
fn stop(app: State<App>) {
    app.stop.notify_waiters();
}

#[tauri::command]
fn set_lang(app: State<App>, handle: tauri::AppHandle, lang: String) -> R<()> {
    i18n::set(&lang);
    app.save_settings();
    let m = build_menu(&handle).map_err(|e| e.to_string())?;
    handle.set_menu(m).map_err(|e| e.to_string())?;
    Ok(())
}

fn build_menu<R: tauri::Runtime>(h: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use i18n::tr;
    use tauri::menu::{Menu, PredefinedMenuItem as P, Submenu};
    let s = |x: &str| tr(x);
    Menu::with_items(h, &[
        &Submenu::with_items(h, "100bot 百工", true, &[
            &P::about(h, Some(&s("关于 100bot 百工")), Some(tauri::menu::AboutMetadata { name: Some("100bot 百工".into()), comments: Some(s("自动写代码机器人")), ..Default::default() }))?, &P::separator(h)?,
            &tauri::menu::MenuItem::with_id(h, "feedback", s("反馈问题…"), true, None::<&str>)?, &P::separator(h)?,
            &P::hide(h, Some(&s("隐藏 100bot 百工")))?, &P::hide_others(h, Some(&s("隐藏其他")))?, &P::show_all(h, Some(&s("全部显示")))?,
            &P::separator(h)?, &P::quit(h, Some(&s("退出 100bot 百工")))?,
        ])?,
        &Submenu::with_items(h, &s("编辑"), true, &[
            &P::undo(h, Some(&s("撤销")))?, &P::redo(h, Some(&s("重做")))?, &P::separator(h)?,
            &P::cut(h, Some(&s("剪切")))?, &P::copy(h, Some(&s("复制")))?, &P::paste(h, Some(&s("粘贴")))?, &P::select_all(h, Some(&s("全选")))?,
        ])?,
        &Submenu::with_items(h, &s("窗口"), true, &[
            &P::minimize(h, Some(&s("最小化")))?, &P::maximize(h, Some(&s("缩放")))?, &P::separator(h)?, &P::close_window(h, Some(&s("关闭窗口")))?,
        ])?,
    ])
}

#[tauri::command]
fn set_accept(app: State<App>, on: bool) {
    run::ACCEPT.store(on, std::sync::atomic::Ordering::Relaxed);
    app.save_settings();
}

#[tauri::command]
fn set_paused(app: State<App>, paused: bool) {
    app.inner.lock().unwrap().paused = paused;
    app.save_settings();
}

/// 旧运行记录只有任务名：按名字补上任务 ID，写回 runs.jsonl（之后改名也对得上）
fn fill_task_ids(root: &std::path::Path, runs: &mut [Run]) {
    if runs.iter().all(|r| !r.task_id.is_empty()) { return; }
    let tasks = ws::load_tasks(root);
    for r in runs.iter_mut().filter(|r| r.task_id.is_empty()) {
        if let Some(t) = tasks.iter().find(|t| t.name == r.task) { r.task_id = t.id.clone(); }
    }
    let p = root.join(".taskbot/runs.jsonl");
    let text: String = runs.iter().map(|r| serde_json::to_string(r).unwrap() + "\n").collect();
    let _ = std::fs::copy(&p, root.join(".taskbot/runs.jsonl.bak"));
    let _ = std::fs::write(p, text);
}

#[tauri::command]
fn set_root(app: State<App>, path: String) -> R<()> {
    let p = PathBuf::from(&path);
    ws::ensure(&p).map_err(|e| e.to_string())?;
    {
        let mut g = app.inner.lock().unwrap();
        if g.current.is_some() { return Err(i18n::tr("有任务正在运行，停下后再换工作区")); }
        g.runs = App::load_runs(&p);
        fill_task_ids(&p, &mut g.runs);
        g.queue.clear();
        g.root = p;
    }
    app.save_settings();
    Ok(())
}

#[tauri::command]
fn list_accounts() -> Vec<acct::Account> {
    acct::list()
}

#[tauri::command]
fn save_account(account: acct::Account, old_name: Option<String>) -> R<()> {
    acct::save(account, old_name.as_deref())
}

#[tauri::command]
fn delete_account(name: String) -> R<()> {
    acct::delete(&name)
}

#[tauri::command]
async fn discuss(app: State<'_, App>, kind: String, file: String, message: String) -> R<String> {
    let (root, claude, path_env) = {
        let i = app.inner.lock().unwrap();
        (i.root.clone(), i.claude.clone(), i.path_env.clone())
    };
    let claude = claude.ok_or_else(|| i18n::tr("没找到 Claude Code"))?;
    discuss::discuss(root, kind, file, message, claude, path_env).await
}

#[tauri::command]
fn set_task_order(app: State<App>, names: Vec<String>) -> R<()> {
    ws::set_order(&root(&app), &names)
}

#[tauri::command]
fn list_trash(app: State<App>) -> Vec<ws::TrashItem> { ws::list_trash(&root(&app)) }

#[tauri::command]
fn restore_trash(app: State<App>, id: String) -> R<String> { ws::restore_trash(&root(&app), &id) }

#[tauri::command]
fn purge_trash(app: State<App>, id: String) -> R<()> { ws::purge_trash(&root(&app), &id) }

#[tauri::command]
fn open_path(path: String) -> R<()> {
    #[cfg(target_os = "macos")]
    let mut c = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut c = std::process::Command::new("explorer");
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut c = std::process::Command::new("xdg-open");
    c.arg(&path).spawn().map(|_| ()).map_err(|e| i18n::trf("打不开：{e}", &[("e", &e.to_string())]))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(|s| s.as_str()) {
        Some("--guard") => guard::main(),
        Some("--git-cred") => acct::git_cred_main(&args),
        _ => {}
    }
    let settings: Settings = std::fs::read_to_string(App::settings_path()).ok()
        .and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    i18n::set(&settings.lang);
    let root = settings.root.unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join(".100bot"));
    let _ = ws::ensure(&root);
    let path_env = run::login_path();
    let mut runs = App::load_runs(&root);
    fill_task_ids(&root, &mut runs);
    for r in runs.iter_mut().filter(|r| r.status == "running") { r.status = "stopped".into(); r.summary = i18n::tr("100bot 退出时中断了这次运行，下次定时会重新处理"); }
    run::ACCEPT.store(settings.accept, std::sync::atomic::Ordering::Relaxed);
    let app = App {
        inner: Arc::new(Mutex::new(Inner {
            claude: run::find_claude(&path_env),
            root, paused: settings.paused, queue: VecDeque::new(), current: None, pid: None, runs, path_env,
        })),
        wake: Arc::new(tokio::sync::Notify::new()),
        stop: Arc::new(tokio::sync::Notify::new()),
    };
    app.save_settings();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(app.clone())
        .menu(|h| build_menu(h))
        .on_menu_event(|app, ev| {
            if ev.id().as_ref() == "feedback" { let _ = app.emit("menu://feedback", ()); }
        })
        .setup(move |a| {
            let win = a.get_webview_window("main").unwrap();
            #[cfg(target_os = "macos")]
            {
                use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};
                let _ = apply_vibrancy(&win, NSVisualEffectMaterial::Sidebar, None, None);
            }
            #[cfg(target_os = "windows")]
            { let _ = window_vibrancy::apply_mica(&win, None); }
            tauri::async_runtime::spawn(app.clone().scheduler());
            tauri::async_runtime::spawn(app.clone().worker(a.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_trash, restore_trash, purge_trash,
            set_task_order,
            discuss,
            open_path,
            overview, list_tasks, save_task, set_enabled, delete_item, list_projects, save_project,
            list_pending, decide, list_runs, run_steps, run_now, stop, set_paused, set_accept, set_lang, set_root, list_accounts, save_account, delete_account
        ])
        .build(tauri::generate_context!())
        .expect("启动失败")
        .run(|h, e| {
            // 退出百工时，把正在跑的 Claude 整组结束，免得它在后台继续干活
            if let tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit = e {
                run::QUITTING.store(true, std::sync::atomic::Ordering::SeqCst);
            }
            if let tauri::RunEvent::Exit = e {
                if let Some(pid) = h.state::<App>().inner.lock().unwrap().pid {
                    #[cfg(unix)]
                    unsafe { libc::killpg(pid as i32, libc::SIGKILL); }
                    #[cfg(windows)]
                    { let _ = std::process::Command::new("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).status(); }
                }
            }
        });
}
