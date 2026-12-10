//! 受保护路径钩子：Claude Code 每次改文件或执行命令前调用 `taskbot --guard`。
//! PreToolUse 钩子约定：从 stdin 读 JSON（tool_name、tool_input）；exit 2 表示拒绝，stderr 会回给 Claude。
use serde_json::Value;
use std::io::Read;

const PROTECTED: &[&str] = &[".github/", ".p12", ".pem", ".keystore", ".jks", ".mobileprovision", ".env"];
const WRITE_HINTS: &[&str] = &[">", "rm ", "mv ", "cp ", "sed -i", "tee ", "git checkout --", "git restore", "chmod ", "truncate ", "unlink ",
    // Windows / PowerShell
    "del ", "erase ", "copy ", "move ", "rd ", "rmdir ", "Remove-Item", "Set-Content", "Add-Content", "Out-File", "Copy-Item", "Move-Item", "New-Item"];

pub fn check(tool: &str, input: &Value) -> Result<(), String> {
    // Windows 路径用反斜杠，统一成 / 再比
    let hit = |s: &str| { let s = s.replace('\\', "/"); PROTECTED.iter().find(|p| s.contains(*p)).copied() };
    match tool {
        "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => {
            let path = input.get("file_path").or_else(|| input.get("notebook_path")).and_then(|v| v.as_str()).unwrap_or("");
            if let Some(p) = hit(path) {
                return Err(format!("100bot：{path} 属于受保护路径（{p}），不能自动修改。请停下，在原平台说明需要人工处理。"));
            }
        }
        "Bash" => {
            let cmd = input.get("command").and_then(|v| v.as_str()).unwrap_or("").replace('\\', "/");
            let cmd = cmd.as_str();
            if WRITE_HINTS.iter().any(|w| cmd.contains(w)) {
                if let Some(p) = PROTECTED.iter().find(|p| cmd.contains(p.trim_end_matches('/'))) {
                    return Err(format!("100bot：这条命令会写受保护路径（{p}），已拦下。请停下，在原平台说明需要人工处理。"));
                }
            }
        }
        _ => {}
    }
    Ok(())
}

pub fn main() -> ! {
    let mut s = String::new();
    let _ = std::io::stdin().read_to_string(&mut s);
    let v: Value = serde_json::from_str(&s).unwrap_or(Value::Null);
    let tool = v.get("tool_name").and_then(|t| t.as_str()).unwrap_or("");
    match check(tool, v.get("tool_input").unwrap_or(&Value::Null)) {
        Ok(()) => std::process::exit(0),
        Err(msg) => {
            eprintln!("{msg}");
            std::process::exit(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn blocks() {
        assert!(check("Edit", &json!({"file_path": "/w/ppdesk/.github/workflows/release.yml"})).is_err());
        assert!(check("Write", &json!({"file_path": "a/certs/dev.p12"})).is_err());
        assert!(check("Bash", &json!({"command": "cd .github && echo x > a.yml"})).is_err());
        assert!(check("Bash", &json!({"command": "rm .env"})).is_err());
        // Windows
        assert!(check("Edit", &json!({"file_path": "C:\\w\\ppdesk\\.github\\workflows\\release.yml"})).is_err());
        assert!(check("Bash", &json!({"command": "Remove-Item C:\\w\\.env"})).is_err());
        assert!(check("Bash", &json!({"command": "del .github\\workflows\\a.yml"})).is_err());
    }
    #[test]
    fn allows() {
        assert!(check("Edit", &json!({"file_path": "src/main.rs"})).is_ok());
        assert!(check("Bash", &json!({"command": "cat .github/workflows/release.yml"})).is_ok());
        assert!(check("Read", &json!({"file_path": ".env"})).is_ok());
    }
}
