//! 待确认 / 待验收单上的讨论：人留言 → 本机 Claude 读单子（和相关代码）回答，
//! 方案有变就直接改单子，讨论记录追加在单子末尾「## 讨论」。
use std::path::{Path, PathBuf};

fn append(path: &Path, who: &str, text: &str) -> Result<(), String> {
    let mut c = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    if !c.contains("\n## 讨论") { c = format!("{}\n\n## 讨论\n", c.trim_end()); }
    let t = chrono::Local::now().format("%m/%d %H:%M");
    c = format!("{}\n\n**{who}**（{t}）：{}\n", c.trim_end(), text.trim());
    std::fs::write(path, c).map_err(|e| e.to_string())
}

pub async fn discuss(root: PathBuf, kind: String, file: String, msg: String, claude: PathBuf, path_env: String) -> Result<String, String> {
    if file.contains(['/', '\\']) { return Err("文件名不对".into()); }
    let (pending, _) = crate::ws::dirs_of(&kind)?;
    let rel = format!("{pending}/{file}");
    let path = root.join(&rel);
    if !path.exists() { return Err("这张单子已经处理掉了".into()); }
    append(&path, "我", &msg)?;

    let exe = std::env::current_exe().unwrap_or_default();
    let settings = serde_json::json!({"hooks": {"PreToolUse": [{"matcher": "Edit|Write|MultiEdit|NotebookEdit|Bash",
        "hooks": [{"type": "command", "command": format!("'{}' --guard", exe.display())}]}]}});
    let settings_path = root.join(".taskbot/settings.json");
    let _ = std::fs::write(&settings_path, settings.to_string());
    let what = if kind == "confirm" { "待确认单（一件还没开工、等人拍板的事）" } else { "验收单（一件已经做完、等人验收的事）" };
    let prompt = format!(
"你在和人一起讨论一张{what}，文件是 `{rel}`（相对当前目录）。
先读这张单子，包括末尾「## 讨论」里的历史记录；需要时可以读相关代码、文档、TB/GitHub 原始内容来回答，但这次**只讨论**：
不要改任何代码，不要提交、打包、发布，不要在 TB/GitHub 上评论或改状态，不要发邮件。

人的最新留言：
{msg}

请做两件事：
1. 如果讨论让方案有变化，直接修改这张单子正文里的方案部分（如「打算怎么改」「影响和风险」），让单子始终是最新的最终方案；文件头和「## 讨论」记录不要动，也不要自己往讨论里写。
2. 你的最终回答就是回给人的话：简短中文，说清你的看法、方案改了哪里；还有需要人定的就直接问。");

    let mut cmd = tokio::process::Command::new(&claude);
    cmd.arg("-p").arg(&prompt)
        .args(["--output-format", "json", "--permission-mode", "bypassPermissions", "--settings"])
        .arg(&settings_path)
        .current_dir(&root)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    for (k, _) in std::env::vars() {
        if k.starts_with("CLAUDECODE") || k.starts_with("CLAUDE_CODE_") { cmd.env_remove(k); }
    }
    cmd.env("PATH", &path_env);
    let out = tokio::time::timeout(std::time::Duration::from_secs(600), cmd.output()).await
        .map_err(|_| "AI 10 分钟没回，先停了".to_string())?
        .map_err(|e| format!("启动 Claude Code 失败：{e}"))?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
    let reply = v["result"].as_str().unwrap_or("").trim().to_string();
    if reply.is_empty() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("AI 没有回复：{}", err.trim().chars().take(200).collect::<String>()));
    }
    if path.exists() { append(&path, "AI", &reply)?; }
    Ok(reply)
}
