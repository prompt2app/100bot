//! 账号（可选、全局）：说明信息存 accounts.json，密码类存系统钥匙串。
//! 每次运行转成环境变量交给 Claude Code；Git 走 `taskbot --git-cred` 凭据助手。
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const SERVICE: &str = "dev.prompt2app.taskbot";

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Account {
    pub name: String,
    pub kind: String, // git | svn | ssh | apikey | custom
    pub purpose: String,
    /// 不保密的字段：url、user、host、port、var（API Key 的变量名）
    #[serde(default)]
    pub fields: BTreeMap<String, String>,
    /// 前端传进来的保密字段；保存时写进钥匙串，读出时永远为空
    #[serde(default, skip_serializing)]
    pub secret: String,
    #[serde(default)]
    pub has_secret: bool,
}

fn file() -> PathBuf {
    dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("taskbot").join("accounts.json")
}

pub fn list() -> Vec<Account> {
    std::fs::read_to_string(file()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn write(v: &[Account]) -> Result<(), String> {
    let p = file();
    let _ = std::fs::create_dir_all(p.parent().unwrap());
    std::fs::write(p, serde_json::to_string_pretty(v).unwrap()).map_err(|e| e.to_string())
}

fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, name).map_err(|e| crate::i18n::trf("钥匙串打不开：{e}", &[("e", &e.to_string())]))
}

fn secret_of(name: &str) -> Option<String> {
    entry(name).ok()?.get_password().ok()
}

pub fn save(mut a: Account, old_name: Option<&str>) -> Result<(), String> {
    if a.name.trim().is_empty() { return Err(crate::i18n::tr("名字不能为空")); }
    if !["git", "svn", "ssh", "apikey", "custom"].contains(&a.kind.as_str()) { return Err(crate::i18n::tr("类型不对")); }
    let mut all = list();
    let old = old_name.unwrap_or(&a.name).to_string();
    // 新建（没有旧名）或改名时，名字不能和已有账号重复，免得悄悄覆盖掉别的账号和它的密码
    if (old_name.is_none() || old != a.name) && all.iter().any(|x| x.name == a.name) { return Err(crate::i18n::tr("已有同名账号")); }
    let prev_secret = secret_of(&old);
    let secret = if a.secret.is_empty() { prev_secret.clone() } else { Some(a.secret.clone()) };
    if a.kind == "apikey" && a.fields.get("var").map(|v| v.trim().is_empty()).unwrap_or(true) {
        return Err(crate::i18n::tr("API Key 要填变量名，例如 GEMINI_API_KEY"));
    }
    if old != a.name { if let Ok(e) = entry(&old) { let _ = e.delete_credential(); } }
    match &secret {
        Some(s) if !s.is_empty() => entry(&a.name)?.set_password(s).map_err(|e| crate::i18n::trf("写入钥匙串失败：{e}", &[("e", &e.to_string())]))?,
        _ => {}
    }
    a.has_secret = secret.map(|s| !s.is_empty()).unwrap_or(false);
    a.secret.clear();
    all.retain(|x| x.name != old);
    all.push(a);
    all.sort_by(|x, y| x.name.cmp(&y.name));
    write(&all)
}

pub fn delete(name: &str) -> Result<(), String> {
    if let Ok(e) = entry(name) { let _ = e.delete_credential(); }
    let mut all = list();
    all.retain(|x| x.name != name);
    write(&all)
}

fn var_part(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).collect()
}

pub struct Env {
    pub vars: Vec<(String, String)>,
    pub secrets: Vec<String>,
    pub prompt: String,
}

/// 把所有账号变成这次运行的环境变量 + 给 Claude 看的说明（说明里没有密码）。
pub fn env_for_run(guard_exe: &Path, tmp: &Path) -> Env {
    let mut vars = vec![];
    let mut secrets = vec![];
    let mut lines = vec![];
    let mut git_n = 0;
    for a in list() {
        let s = secret_of(&a.name).unwrap_or_default();
        if !s.is_empty() { secrets.push(s.clone()); }
        let f = |k: &str| a.fields.get(k).cloned().unwrap_or_default();
        let p = format!("TASKBOT_{}", var_part(&a.name));
        let purpose = if a.purpose.is_empty() { String::new() } else { format!("，用途：{}", a.purpose) };
        match a.kind.as_str() {
            "git" => {
                let url = f("url").trim_end_matches('/').to_string();
                if url.is_empty() { continue; }
                vars.push((format!("TASKBOT_GIT_{git_n}_URL"), url.clone()));
                vars.push((format!("TASKBOT_GIT_{git_n}_USER"), f("user")));
                vars.push((format!("TASKBOT_GIT_{git_n}_PASS"), s));
                vars.push((format!("GIT_CONFIG_KEY_{git_n}"), format!("credential.{url}.helper")));
                vars.push((format!("GIT_CONFIG_VALUE_{git_n}"), format!("!'{}' --git-cred {git_n}", guard_exe.display())));
                git_n += 1;
                lines.push(format!("- {}（Git，{url}）：git 会自动用，不用管{purpose}", a.name));
            }
            "svn" => {
                vars.push((format!("{p}_URL"), f("url")));
                vars.push((format!("{p}_USER"), f("user")));
                vars.push((format!("{p}_PASS"), s));
                lines.push(format!("- {}（SVN，{}）：用户名 ${p}_USER，密码 ${p}_PASS（svn 命令加 --username \"${p}_USER\" --password \"${p}_PASS\" --non-interactive）{purpose}", a.name, f("url")));
            }
            "ssh" => {
                vars.push((format!("{p}_HOST"), f("host")));
                vars.push((format!("{p}_PORT"), if f("port").is_empty() { "22".into() } else { f("port") }));
                vars.push((format!("{p}_USER"), f("user")));
                let how = if s.contains("PRIVATE KEY") {
                    let key = tmp.join(format!("ssh-{}.key", var_part(&a.name)));
                    let _ = std::fs::write(&key, format!("{}\n", s.trim()));
                    #[cfg(unix)]
                    { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o600)); }
                    vars.push((format!("{p}_KEY_FILE"), key.display().to_string()));
                    format!("私钥文件 ${p}_KEY_FILE（ssh -i）")
                } else {
                    vars.push((format!("{p}_PASS"), s));
                    format!("密码 ${p}_PASS（可用 sshpass -e，先 export SSHPASS=\"${p}_PASS\"）")
                };
                lines.push(format!("- {}（SSH，{}）：主机 ${p}_HOST，端口 ${p}_PORT，用户 ${p}_USER，{how}{purpose}", a.name, f("host")));
            }
            "apikey" => {
                let var = f("var");
                vars.push((var.clone(), s));
                lines.push(format!("- {}（API Key）：环境变量 ${var}{purpose}", a.name));
            }
            _ => {
                // 自定义：密码栏里每行一个 变量名=值
                let mut names = vec![];
                for l in s.lines() {
                    if let Some((k, v)) = l.split_once('=') {
                        let k = k.trim().to_string();
                        if k.is_empty() { continue; }
                        secrets.push(v.trim().to_string());
                        vars.push((k.clone(), v.trim().to_string()));
                        names.push(format!("${k}"));
                    }
                }
                lines.push(format!("- {}（自定义）：环境变量 {}{purpose}", a.name, names.join("、")));
            }
        }
    }
    if git_n > 0 { vars.push(("GIT_CONFIG_COUNT".into(), git_n.to_string())); }
    let prompt = if lines.is_empty() { String::new() } else {
        format!("\n# 可用账号（软件已放进环境变量，直接引用变量，不要打印值）\n{}\n", lines.join("\n"))
    };
    secrets.retain(|s| s.chars().count() >= 4);
    secrets.sort_by_key(|s| std::cmp::Reverse(s.len()));
    Env { vars, secrets, prompt }
}

/// git 凭据助手：`taskbot --git-cred <n> get`，按 TASKBOT_GIT_<n>_* 环境变量回答。
pub fn git_cred_main(args: &[String]) -> ! {
    let n = args.get(2).cloned().unwrap_or_default();
    if args.get(3).map(|s| s.as_str()) == Some("get") {
        let mut buf = String::new();
        let _ = std::io::Read::read_to_string(&mut std::io::stdin(), &mut buf);
        let user = std::env::var(format!("TASKBOT_GIT_{n}_USER")).unwrap_or_default();
        let pass = std::env::var(format!("TASKBOT_GIT_{n}_PASS")).unwrap_or_default();
        if !pass.is_empty() {
            println!("username={}", if user.is_empty() { "oauth2" } else { &user });
            println!("password={pass}");
        }
    }
    std::process::exit(0)
}

pub fn redact(s: &str, secrets: &[String]) -> String {
    let mut out = s.to_string();
    for v in secrets {
        if out.contains(v.as_str()) { out = out.replace(v.as_str(), "***"); }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn redacts() {
        let s = vec!["sk-abcdef123".to_string()];
        assert_eq!(redact(r#"{"command":"curl -H sk-abcdef123"}"#, &s), r#"{"command":"curl -H ***"}"#);
    }
    #[test]
    fn var_names() {
        assert_eq!(var_part("svn-公司"), "SVN___");
        assert_eq!(var_part("p2a-hk"), "P2A_HK");
    }
}
