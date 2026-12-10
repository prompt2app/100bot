//! 定时写法：每 N 分钟 / 每 N 小时 / 每天 HH:MM / 工作日 每天 HH:MM
use chrono::{DateTime, Datelike, Duration, Local, NaiveTime, TimeZone, Weekday};

#[derive(Debug, PartialEq, Clone)]
pub enum Schedule {
    Every(Duration),
    Daily(NaiveTime, bool), // bool = 只在工作日
}

pub fn parse(s: &str) -> Result<Schedule, String> {
    // 中文、英文、日文写法都认：每 5 分钟 / every 5 min / 5 分ごと，每天 09:00 / daily 09:00 / 毎日 09:00，工作日 / weekdays / 平日
    let t: String = s.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
    let bad = || crate::i18n::trf("看不懂定时「{s}」，可以写：每 5 分钟 / 每 2 小时 / 每天 09:00 / 工作日 每天 18:30", &[("s", s)]);
    const MIN: &[&str] = &["分钟", "minutes", "minute", "mins", "min", "m", "分ごと", "分毎", "分おき", "分"];
    const HOUR: &[&str] = &["小时", "hours", "hour", "hrs", "hr", "h", "時間ごと", "時間毎", "時間おき", "時間"];
    let every = t.strip_prefix('每').or_else(|| t.strip_prefix("every")).or_else(|| t.strip_prefix('毎'));
    let body = every.unwrap_or(&t);
    // 日文「5分ごと」没有前缀；中文、英文要有「每 / every」
    if every.is_some() || body.ends_with("ごと") || body.ends_with("おき") {
        for (units, mins) in [(MIN, 1i64), (HOUR, 60)] {
            for unit in units {
                if let Some(n) = body.strip_suffix(unit) {
                    if let Ok(n) = n.parse::<i64>() {
                        if n <= 0 { return Err(bad()); }
                        return Ok(Schedule::Every(Duration::minutes(n * mins)));
                    }
                }
            }
        }
    }
    let mut rest = t.as_str();
    let mut weekdays = false;
    for w in ["工作日", "weekdays", "weekday", "平日"] {
        if let Some(r) = rest.strip_prefix(w) { weekdays = true; rest = r; break; }
    }
    for d in ["每天", "everyday", "daily", "毎日"] {
        if let Some(r) = rest.strip_prefix(d) { rest = r; break; }
    }
    let rest = rest.strip_prefix("at").unwrap_or(rest).replace('：', ":");
    if let Ok(tm) = NaiveTime::parse_from_str(&rest, "%H:%M") {
        return Ok(Schedule::Daily(tm, weekdays));
    }
    Err(bad())
}

fn at(day: DateTime<Local>, tm: NaiveTime) -> DateTime<Local> {
    Local.from_local_datetime(&day.date_naive().and_time(tm)).earliest().unwrap_or(day)
}

fn workday(d: DateTime<Local>) -> bool {
    !matches!(d.weekday(), Weekday::Sat | Weekday::Sun)
}

/// 现在该不该跑。错过的只补一次。
pub fn due(s: &Schedule, last: Option<DateTime<Local>>, now: DateTime<Local>) -> bool {
    match s {
        Schedule::Every(d) => last.map(|l| now >= l + *d).unwrap_or(true),
        Schedule::Daily(tm, wd) => {
            if *wd && !workday(now) { return false; }
            let target = at(now, *tm);
            if now < target { return false; }
            match last {
                Some(l) => l < target,
                None => now < target + Duration::minutes(10),
            }
        }
    }
}

/// 下次运行时间（显示用）。
pub fn next(s: &Schedule, last: Option<DateTime<Local>>, now: DateTime<Local>) -> DateTime<Local> {
    match s {
        Schedule::Every(d) => last.map(|l| (l + *d).max(now)).unwrap_or(now),
        Schedule::Daily(tm, wd) => {
            if due(s, last, now) { return now; }
            let mut day = now;
            for _ in 0..8 {
                let t = at(day, *tm);
                if t > now && (!*wd || workday(t)) && last.map(|l| l < t).unwrap_or(true) { return t; }
                day = day + Duration::days(1);
            }
            now
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn dt(s: &str) -> DateTime<Local> {
        Local.from_local_datetime(&chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M").unwrap()).unwrap()
    }
    #[test]
    fn parses() {
        assert_eq!(parse("每 5 分钟").unwrap(), Schedule::Every(Duration::minutes(5)));
        assert_eq!(parse("每2小时").unwrap(), Schedule::Every(Duration::minutes(120)));
        assert!(matches!(parse("每天 09:00").unwrap(), Schedule::Daily(_, false)));
        assert!(matches!(parse("工作日 每天 18:30").unwrap(), Schedule::Daily(_, true)));
        assert!(parse("每 0 分钟").is_err());
        assert!(parse("随便").is_err());
        // 英文、日文写法
        assert_eq!(parse("every 5 min").unwrap(), Schedule::Every(Duration::minutes(5)));
        assert_eq!(parse("Every 30 minutes").unwrap(), Schedule::Every(Duration::minutes(30)));
        assert_eq!(parse("every 2 hours").unwrap(), Schedule::Every(Duration::minutes(120)));
        assert_eq!(parse("5 分ごと").unwrap(), Schedule::Every(Duration::minutes(5)));
        assert_eq!(parse("2時間ごと").unwrap(), Schedule::Every(Duration::minutes(120)));
        assert!(matches!(parse("daily 09:00").unwrap(), Schedule::Daily(_, false)));
        assert!(matches!(parse("every day 09:00").unwrap(), Schedule::Daily(_, false)));
        assert!(matches!(parse("weekdays 18:30").unwrap(), Schedule::Daily(_, true)));
        assert!(matches!(parse("毎日 09:00").unwrap(), Schedule::Daily(_, false)));
        assert!(matches!(parse("平日 18:30").unwrap(), Schedule::Daily(_, true)));
        assert!(parse("5 分").is_err(), "中文/英文以外没有「每/ごと」不算间隔");
        assert!(parse("every 0 min").is_err());
    }
    #[test]
    fn every_missed_once() {
        let s = parse("每 5 分钟").unwrap();
        assert!(due(&s, None, dt("2026-12-10 10:00")));
        assert!(due(&s, Some(dt("2026-12-10 07:00")), dt("2026-12-10 10:00")));
        assert!(!due(&s, Some(dt("2026-12-10 09:58")), dt("2026-12-10 10:00")));
    }
    #[test]
    fn daily() {
        let s = parse("每天 09:00").unwrap();
        assert!(due(&s, Some(dt("2026-12-09 09:00")), dt("2026-12-10 09:01")));
        assert!(!due(&s, Some(dt("2026-12-10 09:00")), dt("2026-12-10 12:00")));
        assert!(!due(&s, None, dt("2026-12-10 15:00")));
        let w = parse("工作日 每天 18:30").unwrap();
        // 2026-12-11 是周五
        assert_eq!(next(&w, Some(dt("2026-12-11 18:30")), dt("2026-12-11 19:00")), dt("2026-12-14 18:30"));
    }
}
