//! 工作区：项目/、任务/、验收/ 这些 Markdown 文件的读写。软件不理解内容，只管文件头里的几个设置。
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const KINDS: &[(&str, &str, &str)] = &[
    // (类别, 待处理目录, 已处理目录)
    ("confirm", "确认/待确认", "确认/已确认"),
    ("accept", "验收/待验收", "验收/已验收"),
];

pub fn dirs_of(kind: &str) -> Result<(&'static str, &'static str), String> {
    KINDS.iter().find(|k| k.0 == kind).map(|k| (k.1, k.2)).ok_or_else(|| "类别不对".to_string())
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Task {
    pub name: String,
    pub schedule: String,
    pub enabled: bool,
    pub projects: Vec<String>,
    pub timeout_min: u64,
    pub body: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Project {
    pub name: String,
    pub body: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Pending {
    pub file: String,
    pub task: String,
    pub title: String,
    pub link: String,
    pub options: Vec<String>,
    pub suggestion: String,
    pub body: String,
    pub modified: i64,
}

/// 拆文件头：`---\nkey: value\n---\n正文`。没有文件头时返回空列表和原文。
pub fn split_front(content: &str) -> (Vec<(String, String)>, String) {
    let c = content.trim_start_matches('\u{feff}');
    if !c.starts_with("---") {
        return (vec![], c.to_string());
    }
    let rest = &c[3..];
    let Some(end) = rest.find("\n---") else { return (vec![], c.to_string()) };
    let head = &rest[..end];
    let body = rest[end + 4..].trim_start_matches(['\r', '\n']).to_string();
    let mut kv = vec![];
    for line in head.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let sep = line.find(|c| c == ':' || c == '：');
        if let Some(i) = sep {
            let k = line[..i].trim().to_string();
            let v = line[i + line[i..].chars().next().unwrap().len_utf8()..].trim();
            let v = match v.find(" #") { Some(j) => v[..j].trim(), None => v };
            kv.push((k, v.to_string()));
        }
    }
    (kv, body)
}

pub fn join_front(kv: &[(String, String)], body: &str) -> String {
    let mut s = String::from("---\n");
    for (k, v) in kv {
        s.push_str(&format!("{k}: {v}\n"));
    }
    s.push_str("---\n");
    s.push_str(body.trim_end());
    s.push('\n');
    s
}

fn get<'a>(kv: &'a [(String, String)], k: &str) -> Option<&'a str> {
    kv.iter().find(|(a, _)| a == k).map(|(_, v)| v.as_str())
}

pub fn parse_list(v: &str) -> Vec<String> {
    v.trim().trim_start_matches('[').trim_end_matches(']')
        .split(|c| c == ',' || c == '，' || c == '、')
        .map(|s| s.trim().trim_matches('"').to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn list_text(v: &[String]) -> String {
    format!("[{}]", v.join(", "))
}

pub fn ensure(root: &Path) -> std::io::Result<()> {
    for d in ["项目", "任务", ".taskbot/logs"] {
        fs::create_dir_all(root.join(d))?;
    }
    for (_, a, b) in KINDS {
        fs::create_dir_all(root.join(a))?;
        fs::create_dir_all(root.join(b))?;
    }
    let readme = root.join("项目").join("示例项目.md");
    if fs::read_dir(root.join("项目"))?.next().is_none() {
        fs::write(readme, "这里用自然语言写你的项目：代码在哪（本地路径或 git/svn 地址，没有就 clone）、项目之间什么关系。\n各项目怎么测试、发版看仓库里的 README 和脚本。\n不要改 .github/ 和签名相关的文件。\n")?;
    }
    Ok(())
}

fn md_files(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir).map(|r| r.filter_map(|e| e.ok()).map(|e| e.path())
        .filter(|p| p.extension().map(|x| x == "md").unwrap_or(false)).collect()).unwrap_or_default();
    v.sort();
    v
}

fn stem(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

pub fn parse_task(name: &str, content: &str) -> Task {
    let (kv, body) = split_front(content);
    let timeout_min = get(&kv, "超时").and_then(|v| v.trim_end_matches("分钟").trim().parse().ok()).unwrap_or(60);
    Task {
        name: name.to_string(),
        schedule: get(&kv, "定时").unwrap_or("").to_string(),
        enabled: get(&kv, "开启").map(|v| v != "false" && v != "否").unwrap_or(true),
        projects: get(&kv, "相关项目").map(parse_list).unwrap_or_default(),
        timeout_min,
        body,
    }
}

fn order_path(root: &Path) -> std::path::PathBuf { root.join(".taskbot/order.json") }

fn load_order(root: &Path) -> Vec<String> {
    fs::read_to_string(order_path(root)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// 保存左侧任务的显示顺序（拖动排序）。
pub fn set_order(root: &Path, names: &[String]) -> Result<(), String> {
    let _ = fs::create_dir_all(root.join(".taskbot"));
    fs::write(order_path(root), serde_json::to_string(names).unwrap()).map_err(|e| e.to_string())
}

pub fn load_tasks(root: &Path) -> Vec<Task> {
    let order = load_order(root);
    let mut v: Vec<Task> = md_files(&root.join("任务")).iter()
        .filter_map(|p| fs::read_to_string(p).ok().map(|c| parse_task(&stem(p), &c)))
        .collect();
    // 排过序的在前，新任务按名字排在后面
    v.sort_by_key(|t| (order.iter().position(|n| n == &t.name).unwrap_or(usize::MAX), t.name.clone()));
    v
}

pub fn save_task(root: &Path, t: &Task, old_name: Option<&str>) -> Result<(), String> {
    check_name(&t.name)?;
    let path = root.join("任务").join(format!("{}.md", t.name));
    if let Some(old) = old_name {
        if old != t.name {
            if path.exists() { return Err("已有同名任务".into()); }
            let _ = fs::remove_file(root.join("任务").join(format!("{old}.md")));
            let order: Vec<String> = load_order(root).into_iter().map(|n| if n == old { t.name.clone() } else { n }).collect();
            let _ = set_order(root, &order);
        }
    } else if path.exists() {
        return Err("已有同名任务".into());
    }
    let kv = vec![
        ("定时".to_string(), t.schedule.clone()),
        ("开启".to_string(), t.enabled.to_string()),
        ("相关项目".to_string(), list_text(&t.projects)),
        ("超时".to_string(), format!("{} 分钟", t.timeout_min)),
    ];
    fs::write(path, join_front(&kv, &t.body)).map_err(|e| e.to_string())
}

pub fn set_enabled(root: &Path, name: &str, enabled: bool) -> Result<(), String> {
    let path = root.join("任务").join(format!("{name}.md"));
    let c = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut t = parse_task(name, &c);
    t.enabled = enabled;
    save_task(root, &t, Some(name))
}

pub fn load_projects(root: &Path) -> Vec<Project> {
    md_files(&root.join("项目")).iter()
        .filter_map(|p| fs::read_to_string(p).ok().map(|c| Project { name: stem(p), body: c }))
        .collect()
}

pub fn save_project(root: &Path, name: &str, body: &str, old_name: Option<&str>) -> Result<(), String> {
    check_name(name)?;
    let path = root.join("项目").join(format!("{name}.md"));
    if let Some(old) = old_name {
        if old != name {
            if path.exists() { return Err("已有同名项目".into()); }
            let _ = fs::remove_file(root.join("项目").join(format!("{old}.md")));
            // 改名后，任务里「相关项目」跟着改
            for mut t in load_tasks(root) {
                if t.projects.iter().any(|p| p == old) {
                    t.projects = t.projects.iter().map(|p| if p == old { name.to_string() } else { p.clone() }).collect();
                    let n = t.name.clone();
                    let _ = save_task(root, &t, Some(&n));
                }
            }
        }
    }
    fs::write(path, body).map_err(|e| e.to_string())
}

pub fn delete(root: &Path, kind: &str, name: &str) -> Result<(), String> {
    check_name(name)?;
    let dir = if kind == "task" { "任务" } else { "项目" };
    fs::remove_file(root.join(dir).join(format!("{name}.md"))).map_err(|e| e.to_string())
}

fn check_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() || name.contains(['/', '\\', ':']) || name.starts_with('.') {
        return Err("名称不能为空，也不能包含 / \\ : 或以 . 开头".into());
    }
    Ok(())
}

pub fn list_pending(root: &Path, kind: &str) -> Vec<Pending> {
    let Ok((pending, _)) = dirs_of(kind) else { return vec![] };
    let default_opts: Vec<String> = if kind == "confirm" { vec!["同意做".into(), "不做".into()] } else { vec!["通过".into(), "不通过".into()] };
    let mut v: Vec<Pending> = md_files(&root.join(pending)).iter().filter_map(|p| {
        let c = fs::read_to_string(p).ok()?;
        let (kv, body) = split_front(&c);
        let modified = fs::metadata(p).and_then(|m| m.modified()).ok()
            .map(|t| chrono::DateTime::<chrono::Local>::from(t).timestamp()).unwrap_or(0);
        let mut options = get(&kv, "选项").map(parse_list).unwrap_or_default();
        if options.is_empty() { options = default_opts.clone(); }
        Some(Pending {
            file: p.file_name()?.to_string_lossy().to_string(),
            task: get(&kv, "任务").unwrap_or("").to_string(),
            title: get(&kv, "标题").map(|s| s.to_string()).unwrap_or_else(|| stem(p)),
            link: get(&kv, "链接").unwrap_or("").to_string(),
            options,
            suggestion: get(&kv, "建议").unwrap_or("").to_string(),
            body: if kv.is_empty() { c.clone() } else { body },
            modified,
        })
    }).collect();
    v.sort_by_key(|p| p.modified);
    v
}

/// 记下人的决定：加到文件头，移到已处理目录，返回这条属于哪个任务。
pub fn decide(root: &Path, kind: &str, file: &str, decision: &str, note: &str) -> Result<String, String> {
    if file.contains(['/', '\\']) { return Err("文件名不对".into()); }
    let (pending, done) = dirs_of(kind)?;
    let src = root.join(pending).join(file);
    let c = fs::read_to_string(&src).map_err(|e| e.to_string())?;
    let (mut kv, body) = split_front(&c);
    let body = if kv.is_empty() { c.clone() } else { body };
    kv.retain(|(k, _)| k != "结果" && k != "备注" && k != "处理时间" && k != "已处理");
    kv.push(("结果".into(), decision.into()));
    if !note.trim().is_empty() { kv.push(("备注".into(), note.replace('\n', " "))); }
    kv.push(("处理时间".into(), chrono::Local::now().format("%Y-%m-%d %H:%M").to_string()));
    let task = get(&kv, "任务").unwrap_or("").to_string();
    let stem_s = file.trim_end_matches(".md");
    let mut dst = root.join(done).join(file);
    let mut n = 2;
    while dst.exists() {
        dst = root.join(done).join(format!("{stem_s}-{n}.md"));
        n += 1;
    }
    fs::write(&dst, join_front(&kv, &body)).map_err(|e| e.to_string())?;
    fs::remove_file(&src).map_err(|e| e.to_string())?;
    Ok(task)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn front_roundtrip() {
        let (kv, body) = split_front("---\n定时: 每 5 分钟\n开启: false # 注释\n相关项目: [积木报表, JeecgBoot]\n---\n\n做事\n");
        assert_eq!(get(&kv, "定时"), Some("每 5 分钟"));
        assert_eq!(get(&kv, "开启"), Some("false"));
        assert_eq!(parse_list(get(&kv, "相关项目").unwrap()), vec!["积木报表", "JeecgBoot"]);
        assert_eq!(body, "做事\n");
    }
    #[test]
    fn broken_front_kept() {
        let (kv, body) = split_front("---\n标题 [坏\n正文");
        assert!(kv.is_empty());
        assert!(body.contains("正文"));
    }
}
