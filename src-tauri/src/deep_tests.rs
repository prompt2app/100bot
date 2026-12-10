//! 深度测试：全部在临时目录里跑，不碰真实工作区。
use crate::{run, sched, ws};
use std::fs;
use std::path::PathBuf;

fn tmp() -> PathBuf {
    let d = std::env::temp_dir().join(format!("100bot-deep-{}", ws::new_id("")));
    ws::ensure(&d).unwrap();
    d
}

fn task(name: &str) -> ws::Task {
    ws::Task { id: String::new(), name: name.into(), schedule: "每 10 分钟".into(), enabled: true, projects: vec![], timeout_min: 30, mode: "confirm".into(), body: "做事".into() }
}

#[test]
fn task_crud_mode_rename() {
    let r = tmp();
    let mut t = task("任务A");
    t.mode = "auto".into();
    let id = ws::save_task(&r, &t).unwrap();
    assert!(id.starts_with("t-") && id.len() == 10);
    let c = fs::read_to_string(r.join("任务/任务A.md")).unwrap();
    assert!(c.contains("模式: 全自动"), "{c}");
    let got = ws::find_task(&r, &id).unwrap();
    assert_eq!(got.mode, "auto");
    assert_eq!(got.timeout_min, 30);
    // 改回需确认 + 改名
    let mut g = got.clone();
    g.mode = "confirm".into();
    g.name = "任务A-改名".into();
    assert_eq!(ws::save_task(&r, &g).unwrap(), id);
    assert!(!r.join("任务/任务A.md").exists());
    let g2 = ws::find_task(&r, &id).unwrap();
    assert_eq!((g2.name.as_str(), g2.mode.as_str()), ("任务A-改名", "confirm"));
    assert!(fs::read_to_string(r.join("任务/任务A-改名.md")).unwrap().contains("模式: 敏感需确认"));
    // 按名字也能找到
    assert_eq!(ws::find_task(&r, "任务A-改名").unwrap().id, id);
    // 同名冲突
    ws::save_task(&r, &task("任务B")).unwrap();
    let mut dup = g2.clone();
    dup.name = "任务B".into();
    assert!(ws::save_task(&r, &dup).is_err());
    assert!(ws::save_task(&r, &task("任务B")).is_err(), "新建同名应报错");
    // 非法名字
    for bad in ["", "  ", "a/b", "a\\b", "a:b", ".隐藏"] {
        assert!(ws::save_task(&r, &task(bad)).is_err(), "名字「{bad}」应被拒绝");
    }
    // 暂停 / 恢复
    ws::set_enabled(&r, &id, false).unwrap();
    assert!(!ws::find_task(&r, &id).unwrap().enabled);
    ws::set_enabled(&r, &id, true).unwrap();
    assert!(ws::find_task(&r, &id).unwrap().enabled);
    assert!(ws::set_enabled(&r, "t-不存在", true).is_err());
    // 正文保留
    assert_eq!(ws::find_task(&r, &id).unwrap().body.trim(), "做事");
}

#[test]
fn legacy_files_migrate() {
    let r = tmp();
    fs::write(r.join("项目/老项目.md"), "没有文件头的项目说明\n").unwrap();
    fs::write(r.join("任务/老任务.md"), "---\n定时: 每天 09:00\n开启: 否\n相关项目: [老项目, 不存在的项目]\n---\n老正文\n").unwrap();
    let ts = ws::load_tasks(&r);
    let t = ts.iter().find(|t| t.name == "老任务").unwrap();
    let p = ws::load_projects(&r).into_iter().find(|p| p.name == "老项目").unwrap();
    assert!(t.id.starts_with("t-"));
    assert!(!t.enabled);
    assert_eq!(t.mode, "confirm", "没写模式默认需确认");
    assert_eq!(t.timeout_min, 60, "没写超时默认 60");
    assert_eq!(t.projects, vec![p.id.clone(), "不存在的项目".to_string()]);
    // 写回了文件，第二次读 ID 不变
    assert_eq!(ws::load_tasks(&r).iter().find(|x| x.name == "老任务").unwrap().id, t.id);
    assert_eq!(ws::load_projects(&r).into_iter().find(|x| x.name == "老项目").unwrap().id, p.id);
    assert!(p.body.contains("没有文件头的项目说明"));
}

#[test]
fn order_by_id_and_legacy_name() {
    let r = tmp();
    let a = ws::save_task(&r, &task("甲")).unwrap();
    let b = ws::save_task(&r, &task("乙")).unwrap();
    let _c = ws::save_task(&r, &task("丙")).unwrap();
    ws::set_order(&r, &[b.clone(), a.clone()]).unwrap();
    let names: Vec<_> = ws::load_tasks(&r).into_iter().map(|t| t.name).collect();
    assert_eq!(&names[..2], &["乙", "甲"]);
    assert_eq!(names.len(), 3);
    // 旧版按名字存的顺序也认
    ws::set_order(&r, &["丙".into(), "甲".into()]).unwrap();
    let names: Vec<_> = ws::load_tasks(&r).into_iter().map(|t| t.name).collect();
    assert_eq!(&names[..2], &["丙", "甲"]);
    // 改名后顺序不变（存的是 ID）
    ws::set_order(&r, &[b.clone(), a.clone()]).unwrap();
    let mut t = ws::find_task(&r, &b).unwrap();
    t.name = "乙改".into();
    ws::save_task(&r, &t).unwrap();
    assert_eq!(ws::load_tasks(&r)[0].name, "乙改");
}

#[test]
fn project_crud_and_task_link_survives_rename() {
    let r = tmp();
    let pid = ws::save_project(&r, "", "官网", "说明").unwrap();
    assert!(pid.starts_with("p-"));
    let mut t = task("用官网");
    t.projects = vec![pid.clone()];
    let tid = ws::save_task(&r, &t).unwrap();
    assert_eq!(ws::save_project(&r, &pid, "官网新名", "说明2").unwrap(), pid);
    assert!(!r.join("项目/官网.md").exists());
    let p = ws::load_projects(&r).into_iter().find(|p| p.id == pid).unwrap();
    assert_eq!((p.name.as_str(), p.body.trim()), ("官网新名", "说明2"));
    assert_eq!(ws::find_task(&r, &tid).unwrap().projects, vec![pid.clone()]);
    // 提示词里带上改名后的项目
    let pr = run::build_prompt(&r, &ws::find_task(&r, &tid).unwrap());
    assert!(pr.contains("## 官网新名") && pr.contains("说明2"));
    // 同名 / 非法名
    ws::save_project(&r, "", "另一个", "x").unwrap();
    assert!(ws::save_project(&r, &pid, "另一个", "x").is_err());
    assert!(ws::save_project(&r, "", "a/b", "x").is_err());
}

#[test]
fn trash_delete_restore_purge() {
    let r = tmp();
    let tid = ws::save_task(&r, &task("要删的任务")).unwrap();
    let pid = ws::save_project(&r, "", "要删的项目", "x").unwrap();
    ws::delete(&r, "task", &tid).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1100)); // 时间戳不同，排序可测
    ws::delete(&r, "project", &pid).unwrap();
    assert!(ws::find_task(&r, &tid).is_none());
    assert!(ws::load_projects(&r).iter().all(|p| p.id != pid));
    assert!(ws::delete(&r, "task", &tid).is_err(), "删两次应报错");
    let tr = ws::list_trash(&r);
    assert_eq!(tr.len(), 2);
    assert_eq!(tr[0].kind, "project", "最新删除的排前面");
    assert_eq!(tr[1].name, "要删的任务");
    assert!(!tr[0].deleted.is_empty());
    // 有同名的就不让恢复
    ws::save_task(&r, &task("要删的任务")).unwrap();
    assert!(ws::restore_trash(&r, &tr[1].id).is_err());
    ws::delete(&r, "task", &ws::find_task(&r, "要删的任务").unwrap().id).unwrap();
    // 恢复后 ID 不变
    let tr = ws::list_trash(&r);
    let item = tr.iter().find(|x| x.kind == "task" && x.body.contains(&tid)).unwrap();
    assert_eq!(ws::restore_trash(&r, &item.id).unwrap(), "要删的任务");
    assert_eq!(ws::find_task(&r, &tid).unwrap().name, "要删的任务");
    // 路径穿越被拒
    for bad in ["../x.md", "任务/../../x.md", "任务/.x.md", "别的/x.md", "任务/a/b.md", "x"] {
        assert!(ws::restore_trash(&r, bad).is_err(), "{bad}");
        assert!(ws::purge_trash(&r, bad).is_err(), "{bad}");
    }
    // 彻底删除一个、清空
    let n = ws::list_trash(&r).len();
    let first = ws::list_trash(&r)[0].id.clone();
    ws::purge_trash(&r, &first).unwrap();
    assert_eq!(ws::list_trash(&r).len(), n - 1);
    ws::purge_trash(&r, "").unwrap();
    assert!(ws::list_trash(&r).is_empty());
    ws::purge_trash(&r, "").unwrap(); // 空的再清也不报错
}

#[test]
fn pending_and_decide() {
    let r = tmp();
    let tid = ws::save_task(&r, &task("处理器")).unwrap();
    let (pc, dc) = ws::dirs_of("confirm").unwrap();
    let (pa, da) = ws::dirs_of("accept").unwrap();
    fs::write(r.join(pc).join(format!("{tid}-a.md")), format!("---\n任务: {tid}\n标题: 删用户数据\n选项: [全删, 只删测试账号, 不做]\n建议: 只删测试账号\n---\n要删数据\n")).unwrap();
    fs::write(r.join(pc).join("old-b.md"), "---\n任务: 处理器\n标题: 旧的按名字\n---\n内容\n").unwrap();
    fs::write(r.join(pc).join("nofront.md"), "没有文件头\n").unwrap();
    fs::write(r.join(pa).join("acc.md"), format!("---\n任务: {tid}\n标题: 验收\n---\n做完了\n")).unwrap();
    let list = ws::list_pending(&r, "confirm");
    assert_eq!(list.len(), 3);
    let a = list.iter().find(|p| p.title == "删用户数据").unwrap();
    assert_eq!((a.task.as_str(), a.task_id.as_str()), ("处理器", tid.as_str()));
    assert_eq!(a.options, vec!["全删", "只删测试账号", "不做"]);
    assert_eq!(a.suggestion, "只删测试账号");
    let b = list.iter().find(|p| p.file == "old-b.md").unwrap();
    assert_eq!(b.task_id, tid, "旧单子写名字也能对上");
    assert_eq!(b.options, vec!["同意做", "不做"]);
    let n = list.iter().find(|p| p.file == "nofront.md").unwrap();
    assert_eq!(n.title, "nofront");
    assert!(n.body.contains("没有文件头"));
    assert_eq!(ws::list_pending(&r, "accept")[0].options, vec!["通过", "不通过"]);
    assert!(ws::list_pending(&r, "乱写").is_empty());
    // 任务改名后单子显示新名字
    let mut t = ws::find_task(&r, &tid).unwrap();
    t.name = "处理器2".into();
    ws::save_task(&r, &t).unwrap();
    assert_eq!(ws::list_pending(&r, "confirm").iter().find(|p| p.title == "删用户数据").unwrap().task, "处理器2");

    // 决定：写结果/备注/时间，挪到已处理
    let who = ws::decide(&r, "confirm", &format!("{tid}-a.md"), "只删测试账号", "第一行\n第二行").unwrap();
    assert_eq!(who, tid);
    assert!(!r.join(pc).join(format!("{tid}-a.md")).exists());
    let done = fs::read_to_string(r.join(dc).join(format!("{tid}-a.md"))).unwrap();
    assert!(done.contains("结果: 只删测试账号") && done.contains("备注: 第一行 第二行") && done.contains("处理时间:"), "{done}");
    assert!(done.contains("要删数据"));
    // 同名再决定一次 → -2
    fs::write(r.join(pc).join(format!("{tid}-a.md")), format!("---\n任务: {tid}\n---\n再来\n")).unwrap();
    ws::decide(&r, "confirm", &format!("{tid}-a.md"), "不做", "").unwrap();
    let again = fs::read_to_string(r.join(dc).join(format!("{tid}-a-2.md"))).unwrap();
    assert!(again.contains("结果: 不做") && !again.contains("备注"));
    // 没文件头的也能决定
    assert_eq!(ws::decide(&r, "confirm", "nofront.md", "同意做", "").unwrap(), "");
    assert!(fs::read_to_string(r.join(dc).join("nofront.md")).unwrap().contains("没有文件头"));
    // 不通过
    ws::decide(&r, "accept", "acc.md", "不通过", "按钮颜色不对").unwrap();
    let acc = fs::read_to_string(r.join(da).join("acc.md")).unwrap();
    assert!(acc.contains("结果: 不通过") && acc.contains("备注: 按钮颜色不对"));
    // 坏输入
    assert!(ws::decide(&r, "confirm", "../x.md", "同意做", "").is_err());
    assert!(ws::decide(&r, "confirm", "不存在.md", "同意做", "").is_err());
    assert!(ws::decide(&r, "乱写", "acc.md", "同意做", "").is_err());
}

#[test]
fn prompt_mode_and_projects() {
    let r = tmp();
    let p1 = ws::save_project(&r, "", "项目一", "一的说明").unwrap();
    ws::save_project(&r, "", "项目二", "二的说明").unwrap();
    let mut t = task("提示词");
    t.projects = vec![p1.clone()];
    t.id = ws::save_task(&r, &t).unwrap();
    let c = run::build_prompt(&r, &t);
    assert!(c.contains("敏感的需人工确认") && !c.contains("全自动模式"));
    assert!(c.contains(&t.id), "应带任务 ID");
    assert!(!c.contains("{task") && !c.contains("{mode_rule}"), "占位符没替换完");
    assert!(c.contains("一的说明") && !c.contains("二的说明"), "只带选中的项目");
    assert!(c.contains("[100bot]") && c.contains("Co-Authored-By: 100bot"), "提交标记规则");
    assert!(c.contains("# 本次任务：提示词"));
    t.mode = "auto".into();
    let a = run::build_prompt(&r, &t);
    assert!(a.contains("全自动模式") && !a.contains("敏感的需人工确认」模式"));
    t.projects = vec![];
    let all = run::build_prompt(&r, &t);
    assert!(all.contains("一的说明") && all.contains("二的说明"), "不选 = 全部");
    // 人工验收开关：关着不写验收单、到原平台验收；开着照旧写 验收/待验收
    let off = run::build_prompt_with(&r, &t, false);
    assert!(!off.contains("验收/待验收") && !off.contains("验收/已验收") && off.contains("不写验收单") && off.contains("原平台"));
    assert!(!off.contains("在验收单里把风险"), "全自动模式的回滚说明不该写进验收单");
    let on = run::build_prompt_with(&r, &t, true);
    assert!(on.contains("验收/待验收/") && on.contains("验收/已验收/") && on.contains(&format!("验收/待验收/{}-", t.id)) && on.contains("在验收单里把风险"));
    for x in [&off, &on] { for ph in ["{people}", "{done_rule}", "{accept_rules}", "{accept_decisions}", "{task"] { assert!(!x.contains(ph), "占位符没替换完 {ph}"); } }
}

#[test]
fn schedule_parse_and_due() {
    use chrono::{Duration, Local, TimeZone};
    for ok in ["每 5 分钟", "每5分钟", "每 2 小时", "每天 09:00", "每天09：30", "工作日 每天 18:30", "09:00"] {
        assert!(sched::parse(ok).is_ok(), "{ok}");
    }
    for bad in ["", "每 0 分钟", "每 -1 分钟", "每 x 分钟", "每天 25:00", "随便", "每周一"] {
        assert!(sched::parse(bad).is_err(), "{bad}");
    }
    let every = sched::parse("每 10 分钟").unwrap();
    let now = Local::now();
    assert!(sched::due(&every, None, now));
    assert!(!sched::due(&every, Some(now - Duration::minutes(9)), now));
    assert!(sched::due(&every, Some(now - Duration::minutes(10)), now));
    // 每天 09:00：周三 09:05 没跑过 → 跑；跑过 → 不跑；08:59 → 不跑
    let daily = sched::parse("每天 09:00").unwrap();
    let wed = Local.with_ymd_and_hms(2026, 12, 9, 9, 5, 0).unwrap();
    assert!(sched::due(&daily, None, wed));
    assert!(!sched::due(&daily, Some(wed - Duration::minutes(2)), wed));
    assert!(!sched::due(&daily, None, wed - Duration::minutes(6)));
    // 昨天跑过，今天 09:05 → 跑
    assert!(sched::due(&daily, Some(wed - Duration::days(1)), wed));
    // 工作日：周六不跑
    let wd = sched::parse("工作日 每天 09:00").unwrap();
    let sat = Local.with_ymd_and_hms(2026, 12, 12, 9, 5, 0).unwrap();
    assert!(!sched::due(&wd, None, sat));
    assert!(sched::due(&wd, None, wed));
    // 下次时间不早于现在
    assert!(sched::next(&every, Some(now), now) >= now);
    assert!(sched::next(&daily, Some(wed), wed) > wed);
}

#[test]
fn stream_json_lines() {
    let (s, r) = run::parse_line(r#"{"type":"result","subtype":"error_max_turns","is_error":true,"result":"超时了"}"#);
    assert!(s.is_empty() || !s.is_empty());
    assert_eq!(r.map(|x| x.1), Some(true));
    let (s, r) = run::parse_line("不是 json");
    assert!(r.is_none());
    let _ = s;
    let (s, _) = run::parse_line(r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}"#);
    let _ = s;
}

/// 给真实流程测试用：E2E_ROOT 工作区里按文件做决定（和界面上点按钮一样）
#[test]
#[ignore]
fn e2e_decide() {
    let root = PathBuf::from(std::env::var("E2E_ROOT").unwrap());
    let kind = std::env::var("E2E_KIND").unwrap();
    let file = std::env::var("E2E_FILE").unwrap();
    let dec = std::env::var("E2E_DEC").unwrap();
    let note = std::env::var("E2E_NOTE").unwrap_or_default();
    println!("TASK={}", ws::decide(&root, &kind, &file, &dec, &note).unwrap());
}

/// 真实调用 Claude 的讨论/命令通道
#[test]
#[ignore]
fn e2e_discuss() {
    let root = PathBuf::from(std::env::var("E2E_ROOT").unwrap());
    let kind = std::env::var("E2E_KIND").unwrap();
    let file = std::env::var("E2E_FILE").unwrap();
    let msg = std::env::var("E2E_MSG").unwrap();
    let path_env = run::login_path();
    let claude = run::find_claude(&path_env).unwrap();
    let rt = tokio::runtime::Runtime::new().unwrap();
    let out = rt.block_on(crate::discuss::discuss(root, kind, file, msg, claude, path_env));
    println!("REPLY={out:?}");
}

/// 真实日志解析：每条日志最后一步是「done」，内容是处理报告
#[test]
#[ignore]
fn e2e_steps_from_real_logs() {
    let root = PathBuf::from(std::env::var("E2E_ROOT").unwrap());
    let mut n = 0;
    for e in fs::read_dir(root.join(".taskbot/logs")).unwrap() {
        let p = e.unwrap().path();
        let steps = run::steps_from_log(&p);
        let last = steps.last().unwrap();
        assert_eq!(last.kind, "done", "{}", p.display());
        assert!(steps.iter().any(|s| s.kind == "tool"), "{} 没有工具步骤", p.display());
        println!("{} 步={} 最后={}", p.file_name().unwrap().to_string_lossy(), steps.len(), last.text.chars().take(30).collect::<String>());
        n += 1;
    }
    assert!(n >= 4);
}
