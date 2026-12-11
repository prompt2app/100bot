//! 界面语言：中文 / English / 日本語。设置里选「跟随系统」时按系统语言（不是中文、日文就用英文）。
//! 后台的报错、运行结果、通知、菜单按这里翻译；源文本就是中文，英文、日文查下面的表，查不到原样返回。
//! 工作区的文件夹名、单子文件头的字段名（任务/、确认/待确认、「结果: 同意做」等）是数据格式，不翻译。
use std::sync::RwLock;

static LANG: RwLock<&'static str> = RwLock::new("zh");
static PREF: RwLock<String> = RwLock::new(String::new());

/// 设置里存的偏好："" / "auto" = 跟随系统，或 "zh" / "en" / "ja"
pub fn resolve(pref: &str) -> &'static str {
    match pref {
        "zh" => "zh",
        "en" => "en",
        "ja" => "ja",
        _ => system(),
    }
}

pub fn system() -> &'static str {
    let l = sys_locale::get_locale().unwrap_or_default().to_lowercase();
    if l.starts_with("zh") { "zh" } else if l.starts_with("ja") { "ja" } else { "en" }
}

pub fn set(pref: &str) {
    *LANG.write().unwrap() = resolve(pref);
    *PREF.write().unwrap() = if matches!(pref, "zh" | "en" | "ja") { pref.to_string() } else { String::new() };
}

/// 设置里选的（空 = 跟随系统）
pub fn pref() -> String {
    PREF.read().unwrap().clone()
}

pub fn lang() -> &'static str {
    *LANG.read().unwrap()
}

/// 翻译一句；文本里的 {名字} 占位符用 trf 替换
pub fn tr(zh: &str) -> String {
    tr_in(lang(), zh)
}

pub fn tr_in(l: &str, zh: &str) -> String {
    if l == "zh" { return zh.to_string(); }
    TABLE.iter().find(|r| r.0 == zh).map(|r| if l == "ja" { r.2 } else { r.1 }).unwrap_or(zh).to_string()
}

pub fn trf(zh: &str, args: &[(&str, &str)]) -> String {
    let mut s = tr(zh);
    for (k, v) in args { s = s.replace(&format!("{{{k}}}"), v); }
    s
}

/// 写给 AI 的：说明、评论、报告用哪种语言（规则本身是中文写的，AI 看得懂）
pub fn ai_output_rule() -> &'static str {
    match lang() {
        "en" => "所有给人看的内容（过程说明、在原平台的回复和评论、待确认单、验收单、处理报告、邮件）一律用英文（English）写。下面的规则是中文写的，照做即可；但文件夹名、文件头字段名和取值（如「任务:」「标题:」「结果: 同意做」）以及「## 技术细节」「## 讨论」这两个小节标题保持中文原样，软件靠它们识别。",
        "ja" => "所有给人看的内容（过程说明、在原平台的回复和评论、待确认单、验收单、处理报告、邮件）一律用日文（日本語）写。下面的规则是中文写的，照做即可；但文件夹名、文件头字段名和取值（如「任务:」「标题:」「结果: 同意做」）以及「## 技术细节」「## 讨论」这两个小节标题保持中文原样，软件靠它们识别。",
        _ => "过程中的说明、评论、报告一律用中文。",
    }
}

/// 回复语言的简短说法，用在讨论提示词里
pub fn ai_reply_lang() -> &'static str {
    match lang() { "en" => "英文（English）", "ja" => "日文（日本語）", _ => "中文" }
}

const TABLE: &[(&str, &str, &str)] = &[
    // 菜单
    ("关于 100bot 百工", "About 100bot", "100bot について"),
    ("反馈问题…", "Send Feedback…", "フィードバックを送る…"),
    ("自动写代码机器人", "Automatic coding bot", "自動コーディングロボット"),
    ("隐藏 100bot 百工", "Hide 100bot", "100bot を隠す"),
    ("隐藏其他", "Hide Others", "ほかを隠す"),
    ("全部显示", "Show All", "すべてを表示"),
    ("退出 100bot 百工", "Quit 100bot", "100bot を終了"),
    ("编辑", "Edit", "編集"),
    ("撤销", "Undo", "取り消す"),
    ("重做", "Redo", "やり直す"),
    ("剪切", "Cut", "カット"),
    ("复制", "Copy", "コピー"),
    ("粘贴", "Paste", "ペースト"),
    ("全选", "Select All", "すべてを選択"),
    ("窗口", "Window", "ウインドウ"),
    ("最小化", "Minimize", "しまう"),
    ("缩放", "Zoom", "拡大/縮小"),
    ("关闭窗口", "Close Window", "ウインドウを閉じる"),
    // 运行
    ("有任务正在运行，停下后再换工作区", "A task is running. Stop it before switching workspaces.", "タスクの実行中です。止めてからワークスペースを切り替えてください。"),
    ("没找到 Claude Code", "Claude Code not found", "Claude Code が見つかりません"),
    ("打不开：{e}", "Can't open: {e}", "開けません：{e}"),
    ("100bot 退出时中断了这次运行，下次定时会重新处理", "Interrupted because 100bot quit. It will be picked up again on the next scheduled run.", "100bot の終了で中断しました。次の定時実行でもう一度処理します。"),
    ("任务文件不见了", "The task file is missing", "タスクファイルが見つかりません"),
    ("没找到 Claude Code（claude 命令），请在设置里检查", "Claude Code (the claude command) was not found. Check Settings.", "Claude Code（claude コマンド）が見つかりません。設定を確認してください。"),
    ("超时", "timed out", "タイムアウト"),
    ("失败", "failed", "失敗"),
    ("写日志失败：{e}", "Couldn't write the log: {e}", "ログを書き込めません：{e}"),
    ("启动 Claude Code 失败：{e}", "Couldn't start Claude Code: {e}", "Claude Code を起動できません：{e}"),
    ("开始运行「{name}」", "Started “{name}”", "「{name}」を開始"),
    ("超过 {n} 分钟，已结束", "Ran over {n} minutes and was ended", "{n} 分を超えたため終了しました"),
    ("已手动停止", "Stopped manually", "手動で停止しました"),
    ("Claude Code 被结束了（没有退出码，可能是进程被系统或其他程序关掉）{x}", "Claude Code was killed (no exit code; the system or another program may have closed it) {x}", "Claude Code が終了させられました（終了コードなし。システムや他のプログラムに閉じられた可能性があります）{x}"),
    ("Claude Code 异常退出（退出码 {code}）：{x}", "Claude Code exited abnormally (exit code {code}): {x}", "Claude Code が異常終了しました（終了コード {code}）：{x}"),
    // 工作区
    ("类别不对", "Wrong kind", "種類が正しくありません"),
    ("已有同名任务", "A task with this name already exists", "同じ名前のタスクがすでにあります"),
    ("任务不见了", "The task is missing", "タスクが見つかりません"),
    ("已有同名项目", "A project with this name already exists", "同じ名前のプロジェクトがすでにあります"),
    ("找不到这个文件", "File not found", "ファイルが見つかりません"),
    ("不对", "Invalid", "正しくありません"),
    ("已有同名的「{name}」，先改名或删掉那个再恢复", "“{name}” already exists. Rename or delete it first, then restore.", "同じ名前の「{name}」があります。先に名前を変えるか削除してから復元してください。"),
    ("名称不能为空，也不能包含 / \\ : 或以 . 开头", "Name can't be empty, contain / \\ : or start with a dot", "名前は空にできず、/ \\ : を含めたり . で始めたりできません"),
    ("文件名不对", "Invalid file name", "ファイル名が正しくありません"),
    ("这张单子已经处理掉了", "This item has already been handled", "この項目はすでに処理済みです"),
    ("AI 60 分钟没做完，先停了", "The AI didn't finish within 60 minutes and was stopped", "AI が 60 分で終わらなかったため停止しました"),
    ("AI 没有回复：{x}", "The AI didn't reply: {x}", "AI から返信がありません：{x}"),
    // 账号
    ("钥匙串打不开：{e}", "Can't open the keychain: {e}", "キーチェーンを開けません：{e}"),
    ("名字不能为空", "Name can't be empty", "名前を入力してください"),
    ("类型不对", "Invalid type", "種類が正しくありません"),
    ("已有同名账号", "An account with this name already exists", "同じ名前のアカウントがすでにあります"),
    ("API Key 要填变量名，例如 GEMINI_API_KEY", "An API key needs a variable name, e.g. GEMINI_API_KEY", "API キーには変数名が必要です（例：GEMINI_API_KEY）"),
    ("写入钥匙串失败：{e}", "Couldn't save to the keychain: {e}", "キーチェーンに保存できません：{e}"),
    // 定时
    ("看不懂定时「{s}」，可以写：每 5 分钟 / 每 2 小时 / 每天 09:00 / 工作日 每天 18:30",
     "Can't read schedule “{s}”. Try: every 5 min / every 2 hours / daily 09:00 / weekdays 18:30",
     "スケジュール「{s}」を読めません。例：5 分ごと / 2 時間ごと / 毎日 09:00 / 平日 18:30"),
    // 新工作区里的示例
    ("这里用自然语言写你的项目：代码在哪（本地路径或 git/svn 地址，没有就 clone）、项目之间什么关系。\n各项目怎么测试、发版看仓库里的 README 和脚本。\n不要改 .github/ 和签名相关的文件。\n",
     "Describe your projects here in plain language: where the code is (local path or git/svn URL; clone it if missing) and how the projects relate.\nHow to test and release each one is in the repo's README and scripts.\nDon't change .github/ or anything related to signing.\n",
     "ここにプロジェクトを自然な言葉で書きます：コードの場所（ローカルパスや git/svn のアドレス。なければ clone）、プロジェクト同士の関係。\nテストやリリースの方法はリポジトリの README とスクリプトを見てください。\n.github/ と署名関連のファイルは変更しないでください。\n"),
    ("示例项目", "Example project", "サンプルプロジェクト"),
];

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lookup_and_placeholders() {
        assert_eq!(tr_in("zh", "已手动停止"), "已手动停止");
        assert_eq!(tr_in("en", "已手动停止"), "Stopped manually");
        assert_eq!(tr_in("ja", "已手动停止"), "手動で停止しました");
        assert_eq!(tr_in("en", "表里没有的"), "表里没有的");
        assert_eq!(resolve("ja"), "ja");
        // 每条英文、日文里的占位符要和中文一致
        let ph = |s: &str| { let mut v: Vec<String> = s.split('{').skip(1).filter_map(|x| x.split_once('}').map(|y| y.0.to_string())).collect(); v.sort(); v };
        for (zh, en, ja) in TABLE { assert_eq!(ph(zh), ph(en), "{zh}"); assert_eq!(ph(zh), ph(ja), "{zh}"); }
    }
}
