//! 工作区：项目/、任务/、验收/ 这些 Markdown 文件的读写。软件不理解内容，只管文件头里的几个设置。
use crate::i18n::tr;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const KINDS: &[(&str, &str, &str)] = &[
    // (类别, 待处理目录, 已处理目录)
    ("confirm", "确认/待确认", "确认/已确认"),
    ("accept", "验收/待验收", "验收/已验收"),
];

pub fn dirs_of(kind: &str) -> Result<(&'static str, &'static str), String> {
    KINDS.iter().find(|k| k.0 == kind).map(|k| (k.1, k.2)).ok_or_else(|| tr("类别不对"))
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Task {
    /// 固定的英文 ID（文件头「ID」），改名不变；所有关联都用它
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub schedule: String,
    pub enabled: bool,
    pub projects: Vec<String>,
    pub timeout_min: u64,
    /// auto = 全自动（不写待确认）；confirm = 敏感的需人工确认（默认）
    #[serde(default = "default_mode")]
    pub mode: String,
    pub body: String,
}

fn default_mode() -> String { "confirm".into() }

#[derive(Serialize, Clone, Debug)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub body: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Pending {
    pub file: String,
    pub task: String,    // 显示用：任务现在的名字
    pub task_id: String, // 单子里「任务:」对应的任务 ID（找不到为空）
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
    let readme = root.join("项目").join(format!("{}.md", tr("示例项目")));
    if fs::read_dir(root.join("项目"))?.next().is_none() {
        fs::write(readme, tr("这里用自然语言写你的项目：代码在哪（本地路径或 git/svn 地址，没有就 clone）、项目之间什么关系。\n各项目怎么测试、发版看仓库里的 README 和脚本。\n不要改 .github/ 和签名相关的文件。\n"))?;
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
        id: get(&kv, "ID").unwrap_or("").to_string(),
        name: name.to_string(),
        schedule: get(&kv, "定时").unwrap_or("").to_string(),
        enabled: get(&kv, "开启").map(|v| v != "false" && v != "否").unwrap_or(true),
        projects: get(&kv, "相关项目").map(parse_list).unwrap_or_default(),
        timeout_min,
        mode: if get(&kv, "模式").map(|v| v.contains("全自动")).unwrap_or(false) { "auto".into() } else { "confirm".into() },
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

/// 生成固定 ID：前缀 + 8 位十六进制
pub fn new_id(prefix: &str) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos() as u64;
    let x = t ^ (N.fetch_add(1, Ordering::Relaxed).wrapping_mul(0x9E37_79B9_7F4A_7C15)) ^ (std::process::id() as u64).rotate_left(17);
    format!("{prefix}{:08x}", (x ^ (x >> 29)) as u32)
}

fn write_task(path: &Path, t: &Task) -> Result<(), String> {
    let kv = vec![
        ("ID".to_string(), t.id.clone()),
        ("定时".to_string(), t.schedule.clone()),
        ("开启".to_string(), t.enabled.to_string()),
        ("相关项目".to_string(), list_text(&t.projects)),
        ("超时".to_string(), format!("{} 分钟", t.timeout_min)),
        ("模式".to_string(), if t.mode == "auto" { "全自动".into() } else { "敏感需确认".into() }),
    ];
    fs::write(path, join_front(&kv, &t.body)).map_err(|e| e.to_string())
}

/// 读全部任务。没有 ID 的自动补上；「相关项目」里写的是项目名字的，自动换成项目 ID（都会写回文件）。
pub fn load_tasks(root: &Path) -> Vec<Task> {
    let projects = load_projects(root);
    let mut v: Vec<Task> = vec![];
    for p in md_files(&root.join("任务")) {
        let Ok(c) = fs::read_to_string(&p) else { continue };
        let mut t = parse_task(&stem(&p), &c);
        let mut dirty = false;
        if t.id.is_empty() { t.id = new_id("t-"); dirty = true; }
        let refs: Vec<String> = t.projects.iter().map(|r| {
            if projects.iter().any(|x| &x.id == r) { r.clone() }
            else if let Some(x) = projects.iter().find(|x| &x.name == r) { dirty = true; x.id.clone() }
            else { r.clone() }
        }).collect();
        t.projects = refs;
        if dirty { let _ = write_task(&p, &t); }
        v.push(t);
    }
    // 显示顺序：order.json 里存的是 ID（旧版存名字，也认）
    let order = load_order(root);
    v.sort_by_key(|t| (order.iter().position(|n| n == &t.id || n == &t.name).unwrap_or(usize::MAX), t.name.clone()));
    v
}

fn task_path(root: &Path, id: &str) -> Option<PathBuf> {
    md_files(&root.join("任务")).into_iter().find(|p| fs::read_to_string(p).map(|c| parse_task("", &c).id == id).unwrap_or(false))
}

pub fn find_task(root: &Path, id_or_name: &str) -> Option<Task> {
    let all = load_tasks(root);
    all.iter().find(|t| t.id == id_or_name).or_else(|| all.iter().find(|t| t.name == id_or_name)).cloned()
}

/// 保存任务（按 ID 找原文件；ID 为空 = 新建）。返回 ID。
pub fn save_task(root: &Path, t: &Task) -> Result<String, String> {
    check_name(&t.name)?;
    let mut t = t.clone();
    let path = root.join("任务").join(format!("{}.md", t.name));
    let old = if t.id.is_empty() { None } else { task_path(root, &t.id) };
    if t.id.is_empty() { t.id = new_id("t-"); }
    if old.as_ref() != Some(&path) && path.exists() { return Err(tr("已有同名任务")); }
    write_task(&path, &t)?;
    if let Some(o) = old { if o != path { let _ = fs::remove_file(o); } }
    Ok(t.id)
}

pub fn set_enabled(root: &Path, id: &str, enabled: bool) -> Result<(), String> {
    let mut t = find_task(root, id).ok_or_else(|| tr("任务不见了"))?;
    t.enabled = enabled;
    save_task(root, &t).map(|_| ())
}

/// 项目文件：文件头只有「ID」，下面是说明。没有 ID 的自动补上并写回。
pub fn load_projects(root: &Path) -> Vec<Project> {
    let mut v = vec![];
    for p in md_files(&root.join("项目")) {
        let Ok(c) = fs::read_to_string(&p) else { continue };
        let (kv, body) = split_front(&c);
        let (id, body) = match get(&kv, "ID") {
            Some(id) if !id.is_empty() => (id.to_string(), body),
            _ => {
                let id = new_id("p-");
                let _ = fs::write(&p, join_front(&[("ID".to_string(), id.clone())], &c));
                (id, c.clone())
            }
        };
        v.push(Project { id, name: stem(&p), body });
    }
    v
}

fn project_path(root: &Path, id: &str) -> Option<PathBuf> {
    md_files(&root.join("项目")).into_iter().find(|p| fs::read_to_string(p).map(|c| get(&split_front(&c).0, "ID") == Some(id)).unwrap_or(false))
}

/// 保存项目（id 为空 = 新建），返回 ID。改名只是换文件名，任务里按 ID 关联，不受影响。
pub fn save_project(root: &Path, id: &str, name: &str, body: &str) -> Result<String, String> {
    check_name(name)?;
    let path = root.join("项目").join(format!("{name}.md"));
    let old = if id.is_empty() { None } else { project_path(root, id) };
    let id = if id.is_empty() { new_id("p-") } else { id.to_string() };
    if old.as_ref() != Some(&path) && path.exists() { return Err(tr("已有同名项目")); }
    fs::write(&path, join_front(&[("ID".to_string(), id.clone())], body)).map_err(|e| e.to_string())?;
    if let Some(o) = old { if o != path { let _ = fs::remove_file(o); } }
    Ok(id)
}

/// 删除 = 挪进回收站 .taskbot/trash/<任务|项目>/<名字>__<时间>.md，可以恢复。
pub fn delete(root: &Path, kind: &str, id: &str) -> Result<(), String> {
    let dir = if kind == "task" { "任务" } else { "项目" };
    let src = if kind == "task" { task_path(root, id) } else { project_path(root, id) }.ok_or_else(|| tr("找不到这个文件"))?;
    let name = stem(&src);
    let tdir = root.join(".taskbot/trash").join(dir);
    fs::create_dir_all(&tdir).map_err(|e| e.to_string())?;
    let ts = chrono::Local::now().format("%Y%m%d%H%M%S");
    fs::rename(&src, tdir.join(format!("{name}__{ts}.md"))).map_err(|e| e.to_string())
}

#[derive(Serialize, Clone, Debug)]
pub struct TrashItem {
    pub id: String,      // 任务/xxx__时间.md
    pub kind: String,    // task | project
    pub name: String,
    pub deleted: String, // 12/10 09:30
    pub body: String,
}

fn trash_path(root: &Path, id: &str) -> Result<std::path::PathBuf, String> {
    let (dir, file) = id.split_once('/').ok_or("不对")?;
    if !["任务", "项目"].contains(&dir) || file.contains(['/', '\\']) || file.starts_with('.') { return Err("不对".into()); }
    Ok(root.join(".taskbot/trash").join(dir).join(file))
}

pub fn list_trash(root: &Path) -> Vec<TrashItem> {
    let mut v = vec![];
    for (dir, kind) in [("任务", "task"), ("项目", "project")] {
        for p in md_files(&root.join(".taskbot/trash").join(dir)) {
            let st = stem(&p);
            let (name, ts) = st.rsplit_once("__").unwrap_or((&st, ""));
            let deleted = chrono::NaiveDateTime::parse_from_str(ts, "%Y%m%d%H%M%S").map(|t| t.format("%m/%d %H:%M").to_string()).unwrap_or_default();
            v.push(TrashItem { id: format!("{dir}/{}", p.file_name().unwrap().to_string_lossy()), kind: kind.into(), name: name.into(), deleted, body: fs::read_to_string(&p).unwrap_or_default() });
        }
    }
    v.sort_by(|a, b| b.id.rsplit("__").next().cmp(&a.id.rsplit("__").next()));
    v
}

pub fn restore_trash(root: &Path, id: &str) -> Result<String, String> {
    let src = trash_path(root, id)?;
    let (dir, _) = id.split_once('/').unwrap();
    let st = stem(&src);
    let name = st.rsplit_once("__").map(|x| x.0).unwrap_or(&st).to_string();
    let dst = root.join(dir).join(format!("{name}.md"));
    if dst.exists() { return Err(crate::i18n::trf("已有同名的「{name}」，先改名或删掉那个再恢复", &[("name", &name)])); }
    fs::create_dir_all(root.join(dir)).ok();
    fs::rename(&src, &dst).map_err(|e| e.to_string())?;
    Ok(name)
}

/// 彻底删除；id 为空 = 清空回收站
pub fn purge_trash(root: &Path, id: &str) -> Result<(), String> {
    if id.is_empty() {
        let d = root.join(".taskbot/trash");
        if d.exists() { fs::remove_dir_all(d).map_err(|e| e.to_string())?; }
        return Ok(());
    }
    fs::remove_file(trash_path(root, id)?).map_err(|e| e.to_string())
}

fn check_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() || name.contains(['/', '\\', ':']) || name.starts_with('.') {
        return Err(tr("名称不能为空，也不能包含 / \\ : 或以 . 开头"));
    }
    Ok(())
}

pub fn list_pending(root: &Path, kind: &str) -> Vec<Pending> {
    let Ok((pending, _)) = dirs_of(kind) else { return vec![] };
    let default_opts: Vec<String> = if kind == "confirm" { vec!["同意做".into(), "不做".into()] } else { vec!["通过".into(), "不通过".into()] };
    let tasks = load_tasks(root);
    let who = |raw: &str| -> (String, String) {
        // 单子里「任务:」新的写 ID，旧的写名字，都认
        match tasks.iter().find(|t| t.id == raw).or_else(|| tasks.iter().find(|t| t.name == raw)) {
            Some(t) => (t.name.clone(), t.id.clone()),
            None => (raw.to_string(), String::new()),
        }
    };
    let mut v: Vec<Pending> = md_files(&root.join(pending)).iter().filter_map(|p| {
        let c = fs::read_to_string(p).ok()?;
        let (kv, body) = split_front(&c);
        let modified = fs::metadata(p).and_then(|m| m.modified()).ok()
            .map(|t| chrono::DateTime::<chrono::Local>::from(t).timestamp()).unwrap_or(0);
        let mut options = get(&kv, "选项").map(parse_list).unwrap_or_default();
        if options.is_empty() { options = default_opts.clone(); }
        let (task, task_id) = who(get(&kv, "任务").unwrap_or(""));
        Some(Pending {
            file: p.file_name()?.to_string_lossy().to_string(),
            task,
            task_id,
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
    if file.contains(['/', '\\']) { return Err(tr("文件名不对")); }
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

#[cfg(test)]
mod id_tests {
    use super::*;
    #[test]
    #[ignore]
    fn migrate_copy() {
        let root = std::path::PathBuf::from(std::env::var("MIG_ROOT").unwrap());
        let ps = load_projects(&root);
        for p in &ps { println!("P {} {}", p.id, p.name); }
        let ts = load_tasks(&root);
        for t in &ts { println!("T {} {} {:?}", t.id, t.name, t.projects); }
        // 改名测试：任务改名后 ID 不变，按 ID 还能找到
        let mut t = ts.iter().find(|t| t.name == "处理TB-p2a任务").unwrap().clone();
        let id = t.id.clone();
        t.name = "处理TB任务-改名".into();
        assert_eq!(save_task(&root, &t).unwrap(), id);
        assert_eq!(find_task(&root, &id).unwrap().name, "处理TB任务-改名");
        assert!(!root.join("任务/处理TB-p2a任务.md").exists());
        // 项目改名：任务的相关项目仍指向同一个 ID
        let p = ps.iter().find(|p| p.name == "Prompt2App平台官网").unwrap();
        save_project(&root, &p.id, "官网-改名", &p.body).unwrap();
        let t2 = find_task(&root, &id).unwrap();
        assert!(t2.projects.contains(&p.id));
        // 删除进回收站再恢复
        delete(&root, "task", &id).unwrap();
        assert!(find_task(&root, &id).is_none());
        let tr = list_trash(&root);
        restore_trash(&root, &tr[0].id).unwrap();
        assert_eq!(find_task(&root, &id).unwrap().name, "处理TB任务-改名");
        println!("OK");
    }
}
