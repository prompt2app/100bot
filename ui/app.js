// 百工界面：数据全部来自 Rust 后台（invoke），每 2 秒刷新一次。
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const T = window.__TAURI__;
const IS_WIN = /Windows/i.test(navigator.userAgent);
const call = (cmd, args) => T.core.invoke(cmd, args);

const S = { deciding: new Set(),
  view: "confirm", // confirm | accept | running | recent | task:<名> | project | settings
  sel: null,
  checked: new Set(),
  tab: "runs",
  accounts: [],
  ov: null, tasks: [], pending: [], pendingAll: { confirm: [], accept: [] }, projects: [], runs: [],
  runId: null, steps: [], dirty: false,
};

const timeOf = (iso) => (iso ? new Date(iso).toLocaleString(LOCALE, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const dur = (r) => {
  const ms = (r.end ? new Date(r.end) : new Date()) - new Date(r.start);
  const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60;
  return m ? t("{m} 分 {s} 秒", { m, s }) : t("{s} 秒", { s });
};
const STATUS = () => ({ running: ["run", t("处理中")], ok: ["ok", t("已完成")], failed: ["bad", t("失败")], timeout: ["bad", t("超时")], stopped: ["off", t("已停止")] });
// Markdown → HTML：用 marked；内容来自 AI 和外部，原始 HTML 一律转义，链接只放行 http(s)
marked.use({
  gfm: true, breaks: true,
  renderer: {
    html: (t) => esc(t.text || ""),
    link(t) { const h = /^https?:\/\//.test(t.href) ? t.href : "#"; return `<a href="#" data-open="${esc(h)}">${this.parser.parseInline(t.tokens)}</a>`; },
    image: (t) => esc(t.text || ""),
  },
});
const md = (src) => {
  // 末尾「## 讨论」做成对话气泡：每条以 **我**（时间）： 或 **AI**（时间）： 开头
  src = String(src || "");
  const d = src.search(/^##\s*讨论\s*$/m);
  if (d < 0) return mdBody(src);
  // 讨论后面如果还有别的 ## 小节（如「## 更新」），照普通正文显示在气泡下面
  const all = src.slice(d).replace(/^##\s*讨论\s*$/m, ""), nx = all.search(/^##\s/m);
  const s = nx < 0 ? all : all.slice(0, nx), after = nx < 0 ? "" : all.slice(nx);
  const msgs = [], re = /^\*\*(我|AI)\*\*\s*[（(]([^）)]*)[）)]\s*[：:]\s*/gm;
  let x, last = null, pre = "";
  while ((x = re.exec(s))) {
    if (last) last.text = s.slice(last.end, x.index); else pre = s.slice(0, x.index);
    last = { who: x[1], at: x[2], end: re.lastIndex }; msgs.push(last);
  }
  if (last) last.text = s.slice(last.end); else pre = s;
  const chat = msgs.map((m) => `<div class="msg ${m.who === "我" ? "me" : "ai"}"><div class="msg-h">${m.who === "我" ? t("我") : "AI"} · ${esc(m.at)}</div><div class="msg-b">${marked.parse(m.text.trim())}</div></div>`).join("");
  return mdBody(src.slice(0, d)) + `<section class="chat"><h3>${t("讨论")}</h3>${pre.trim() ? marked.parse(pre) : ""}${chat}</section>` + (after ? mdBody(after) : "");
};
const mdBody = (src) => {
  // 「技术细节」小节默认折叠：给人看的是前面的大白话
  const m = String(src || "").match(/^(#{2,3})\s*(?:技术细节|技術的な詳細|技術詳細|Technical details).*$/im);
  if (!m) return marked.parse(String(src || ""));
  const i = m.index, rest = src.slice(i + m[0].length);
  const end = rest.search(new RegExp("^#{2," + m[1].length + "}\\s", "m"));
  const tech = end < 0 ? rest : rest.slice(0, end), after = end < 0 ? "" : rest.slice(end);
  return marked.parse(src.slice(0, i)) + `<details class="tech"><summary>${t("技术细节")}</summary>${marked.parse(tech)}</details>` + marked.parse(after);
};

async function refresh() {
  try {
    const [ov, tasks, confirm, accept] = await Promise.all([call("overview"), call("list_tasks"), call("list_pending", { kind: "confirm" }), call("list_pending", { kind: "accept" })]);
    // 正在记录决定的单子，后台还没挪走前别让刷新把它们放回来
    const hid = (l) => (S.deciding.size ? l.filter((p) => !S.deciding.has(p.file)) : l);
    S.ov = ov; S.tasks = tasks; S.pendingAll = { confirm: hid(confirm), accept: hid(accept) };
    if (S.deciding.size) { S.ov.confirm = S.pendingAll.confirm.length; S.ov.accept = S.pendingAll.accept.length; }
    const pending = S.view === "accept" ? S.pendingAll.accept : S.pendingAll.confirm;
    S.pending = pending;
    for (const f of [...S.checked]) if (!pending.some((p) => p.file === f)) S.checked.delete(f);
    if (S.view.startsWith("task:") || S.view === "recent" || S.view === "running") {
      const name = S.view.startsWith("task:") ? S.view.slice(5) : null;
      S.runs = await call("list_runs", { task: name, limit: 100 });
    }
    if (S.view === "trash") S.trash = await call("list_trash");
    if (S.runId) {
      const more = await call("run_steps", { id: S.runId, from: S.steps.length });
      S.steps.push(...more);
    }
  } catch (e) { console.error(e); }
  render();
}

function render() {
  renderNav();
  renderList(); // 中间列表没有输入框，总是刷新
  if (S.dirty) return; // 正在编辑时不刷新右侧，免得冲掉输入
  const fx = document.activeElement;
  if (fx && fx.closest && fx.closest("#detailBody") && /INPUT|TEXTAREA/.test(fx.tagName)) return; // 正在打字
  const sel = window.getSelection && window.getSelection();
  if (sel && !sel.isCollapsed && sel.anchorNode && $("#detailBody")?.contains(sel.anchorNode)) return; // 正在选中文字，别冲掉
  if (($("#note") && $("#note").value) || ($("#ask") && $("#ask").value)) return; // 输了一半
  renderDetail();
}

function renderNav() {
  if (S.drag) return; // 正在拖动排序

  const ov = S.ov || {};
  const item = (id, ico, name, count, hot) => `<div class="nav-item ${S.view === id ? "on" : ""}" tabindex="0" data-view="${id}">
    <span class="ico">${ico}</span><span class="name">${name}</span>${count ? `<span class="count ${hot ? "hot" : ""}">${count}</span>` : ""}</div>`;
  const tag = (k) => {
    if (k.state === "run") return `<span class="st run">${t("运行中")}</span>`;
    if (k.state === "queued") return `<span class="st run">${t("排队中")}</span>`;
    if (k.state === "off") return `<span class="st off">${t("已暂停")}</span>`;
    if (ov.paused) return `<span class="st off">${t("总开关关")}</span>`;
    if (k.schedule_error) return `<span class="st bad">${t("定时有误")}</span>`;
    if (k.state === "bad") return `<span class="st bad">${t("失败")}</span>`;
    return k.next ? `<span class="count">${esc(k.next.slice(-5))}</span>` : "";
  };
  const tasks = S.tasks.map((k) => `<div class="nav-item ${S.view === "task:" + k.id ? "on" : ""} ${k.state === "off" ? "dim" : ""}" tabindex="0" data-view="task:${esc(k.id)}"
    title="${k.state === "off" ? t("已暂停") : k.next ? t("下次运行") + " " + esc(k.next) : ""}">
    <span class="ico"><span class="dot ${k.state}"></span></span><span class="name">${esc(k.name)}</span>${tag(k)}</div>`).join("");
  $("#nav").innerHTML = `
    <div class="nav-group">
      ${item("confirm", "◇", t("待确认"), S.pendingAll.confirm.length, true)}
      ${ov.accept_on || S.pendingAll.accept.length ? item("accept", "◉", t("待验收"), S.pendingAll.accept.length, true) : ""}
      ${item("running", "▶", t("正在运行"), (ov.current ? 1 : 0) + (ov.queue?.length || 0))}
      ${item("recent", "☰", t("运行记录"), 0)}
    </div>
    <div class="nav-group"><h6>${t("任务")}</h6>${tasks}
      <div class="nav-item" tabindex="0" data-act="newtask"><span class="ico">＋</span><span class="name" style="color:var(--text-2)">${t("新任务")}</span></div></div>
    <div class="nav-group"><h6>${t("工作区")}</h6>${item("project", "▤", t("项目"), 0)}${item("trash", "⌫", t("回收站"), 0)}</div>`;
  $("#auto").checked = !ov.paused;
  $("#brand").classList.toggle("on", S.view === "settings");
  $("#autoSub").textContent = ov.paused ? t("已暂停，正在跑的会跑完") : t("按各任务的定时执行");
}

function runRow(r, showTask) {
  const [cls, label] = STATUS()[r.status] || ["off", r.status];
  return `<div class="row ${S.runId === r.id ? "on" : ""}" tabindex="0" data-run="${r.id}">
    <span class="lead"><span class="dot ${cls}"></span></span>
    <span class="t">${showTask ? esc(r.task) + " · " : ""}${timeOf(r.start)}</span><span class="m"><span class="st ${cls}">${label}</span> ${dur(r)}</span>
    <span class="s">${esc((r.summary || (r.status === "running" ? t("正在处理…") : label)).replace(/[#*`>-]/g, "").trim().split("\n")[0])}</span></div>`;
}

function renderList() {
  const v = S.view;
  let title = "", html = "";
  if (v === "accept" || v === "confirm") {
    title = v === "accept" ? t("待验收") : t("待确认");
    html = S.pending.length ? S.pending.map((p) => `
      <div class="row ${S.sel === p.file ? "on" : ""}" tabindex="0" data-sel="${esc(p.file)}">
        <input type="checkbox" data-chk="${esc(p.file)}" ${S.checked.has(p.file) ? "checked" : ""} aria-label="${t("勾选")}">
        <span class="t">${esc(p.title)}</span><span></span>
        <span class="s">${esc(p.task)} · ${timeOf(new Date(p.modified * 1000).toISOString())}</span></div>`).join("")
      : v === "accept" ? `<div class="empty">${t("没有等你验收的。<br>AI 做完并发布上线一件事，就会出现在这里。")}</div>`
        : `<div class="empty">${t("没有要你确认的。<br>AI 遇到复杂、可能影响现有结构的任务，会先放在这里等你批量确认。")}</div>`;
  } else if (v === "running") {
    title = t("正在运行");
    const ov = S.ov || {};
    html = (ov.current ? runRow(ov.current, true) : "") +
      (ov.queue || []).map((q) => `<div class="row"><span class="lead"><span class="dot off"></span></span><span class="t">${esc(q)}</span><span class="m">${t("排队中")}</span></div>`).join("") ||
      `<div class="empty">${t("现在没有任务在跑。")}</div>`;
  } else if (v === "recent") {
    title = t("运行记录");
    html = S.runs.map((r) => runRow(r, true)).join("") || `<div class="empty">${t("还没有运行过。")}</div>`;
  } else if (v.startsWith("task:")) {
    const tk = task();
    title = tk ? tk.name : "";
    html = S.runs.map((r) => runRow(r, false)).join("") || `<div class="empty">${t("还没有运行过。<br>点右上角「立即执行」试一次。")}</div>`;
  } else if (v === "trash") {
    title = t("回收站");
    const tr = S.trash || [];
    if (S.sel && !tr.some((x) => x.id === S.sel)) S.sel = null;
    if (!S.sel && tr.length) S.sel = tr[0].id;
    html = tr.map((x) => `<div class="row ${S.sel === x.id ? "on" : ""}" tabindex="0" data-sel="${esc(x.id)}">
        <span class="lead kind-lead"><span class="kind-tag ${x.kind}">${x.kind === "task" ? t("任务") : t("项目")}</span></span><span class="t">${esc(x.name)}</span><span></span>
        <span class="s">${t("{d} 删除", { d: esc(x.deleted) })}</span></div>`).join("") ||
      `<div class="empty">${t("回收站是空的。<br>删除的任务和项目会先放在这里，可以恢复。")}</div>`;
  } else if (v === "project") {
    title = t("项目");
    if (!S.sel && S.projects.length) S.sel = S.projects[0].id; // 默认打开第一个，直接就能改
    html = S.projects.map((p) => `<div class="row ${S.sel === p.id ? "on" : ""}" tabindex="0" data-sel="${esc(p.id)}">
        <span class="lead"><span class="ico" style="color:var(--text-3)">▤</span></span><span class="t">${esc(p.name)}</span><span></span>
        <span class="s">${esc(p.body.split("\n")[0])}</span></div>`).join("") +
      `<div class="row" tabindex="0" data-act="newproj"><span class="lead">＋</span><span class="t" style="color:var(--text-2);font-weight:400">${t("新项目")}</span><span></span></div>`;
  }
  $("#listTitle").textContent = title;
  $("#listBody").innerHTML = html;
}

const modeSeg = (id, m) => `<div class="seg" id="${id}" data-mode="${m}"><button type="button" class="${m === "auto" ? "on" : ""}" data-setmode="auto">${t("全自动")}</button><button type="button" class="${m !== "auto" ? "on" : ""}" data-setmode="confirm">${t("敏感的需确认")}</button></div>`;
const MODE_HINT = () => t("全自动：什么都直接做，不写待确认｜敏感的需确认：删数据、计费、安全权限、对外不可撤回的才等你确认");
const task = () => S.tasks.find((t) => "task:" + t.id === S.view);

function renderDetail() {
  // 每 2 秒刷新会重画右边；同一页面内保住滚动位置（含编辑框内部滚动）
  const key = `${S.view}|${S.sel}|${S.tab}|${S.runId}`;
  const box = $("#detailBody");
  const keep = box && box.dataset.key === key ? { top: box.scrollTop, ta: [...box.querySelectorAll("textarea[id]")].map((t) => [t.id, t.scrollTop]) } : null;
  renderDetailInner();
  if (box) box.dataset.key = key;
  if (keep) {
    if (!(S.view.startsWith("task:") && S.tab === "runs" && S.follow)) box.scrollTop = keep.top;
    keep.ta.forEach(([id, top]) => { const t = document.getElementById(id); if (t) t.scrollTop = top; });
  }
}

function renderDetailInner() {
  const v = S.view;
  let actions = "", body = "";
  if (v === "accept" || v === "confirm") {
    const p = S.pending.find((x) => x.file === S.sel) || S.pending[0];
    if (p) {
      S.sel = p.file;
      const n = S.checked.size;
      actions = p.link ? `<button class="btn" data-open="${esc(p.link)}">${t("打开原始链接")}</button>` : "";
      body = `<div class="decide">
          <span class="hint">${n > 1 ? t("对勾选的 {n} 条：", { n }) : ""}</span>
          ${p.options.map((o, i) => `<button class="btn ${i === 0 ? "primary" : o.includes("不") || i === p.options.length - 1 ? "danger" : ""}" data-dec="${esc(o)}">${esc(t(o))}</button>`).join("")}
          <input id="note" placeholder="${v === "accept" ? t("不通过时写清楚哪里不对，AI 会照着改") : t("补充要求或不做的原因（可不填）")}">
        </div>
        <article class="doc"><h2>${esc(p.title)}</h2>
        <div class="meta"><span>${t("来自「{x}」", { x: esc(p.task) })}</span><span>${timeOf(new Date(p.modified * 1000).toISOString())} ${v === "accept" ? t("提交验收") : t("等你确认")}</span></div>
        ${md(p.body)}</article>
        <div class="ask">${S.asking === p.file
          ? `<div class="cli-row"><span class="cli-p">❯</span><div class="cli-busy"><span class="spin"></span>${t("Claude Code 正在处理…（回复会显示在上面「讨论」里，做完会更新单子）")}</div></div>`
          : `<div class="cli-row"><span class="cli-p">❯</span><textarea id="ask" rows="1" placeholder="${t("跟 Claude Code 说话：提问、改方案，或直接下指令，例如「现在就发布」")}"></textarea></div>`}
          <div class="cli-hint">${t("Enter 发送 · Shift+Enter 换行 · 直接交给本机 Claude Code 执行")}</div></div>`;
    } else body = `<div class="empty" style="margin-top:80px">${v === "accept" ? t("都验收完了。") : t("没有要确认的。")}</div>`;
  } else if (v.startsWith("task:") || ((v === "running" || v === "recent") && S.runId)) {
    const tk = task();
    if (tk) {
      const running = S.ov?.current?.task_id === tk.id;
      actions = `${running ? `<button class="btn danger" data-act="stop">${t("停止并暂停")}</button>` : `<button class="btn primary" data-act="runnow">${t("立即执行")}</button>`}
        <button class="btn" data-act="toggle">${tk.enabled ? t("暂停此任务") : t("恢复此任务")}</button>`;
      const tabs = `<div class="seg" style="margin:16px 28px 4px"><button class="${S.tab === "runs" ? "on" : ""}" data-tab="runs">${t("运行过程")}</button><button class="${S.tab === "edit" ? "on" : ""}" data-tab="edit">${t("任务内容")}</button></div>`;
      body = tabs + (S.tab === "edit" ? editTask(tk) : transcript(tk));
    } else {
      actions = S.ov?.current?.id === S.runId ? `<button class="btn danger" data-act="stop">${t("停止并暂停")}</button>` : "";
      body = transcript(null);
    }
  } else if (v === "running" || v === "recent") {
    body = `<div class="empty" style="margin-top:80px">${t("在左边选一次运行查看过程。")}</div>`;
  } else if (v === "project") {
    const p = S.projects.find((x) => x.id === S.sel);
    if (p || S.sel === "__new") {
      actions = `${p ? `<button class="btn danger" data-act="delproj">${t("删除")}</button>` : ""} <button class="btn primary" data-act="saveproj">${t("保存")}</button>`;
      body = `<div class="doc"><label class="field-label">${t("项目名称")}</label><input id="pj-name" class="name-input" placeholder="${t("例如：JeecgBoot")}" value="${esc(p?.name || "")}">${p ? `<div class="hint" style="margin-top:6px">ID <code class="idtag">${esc(p.id)}</code>　${t("固定不变，改名后任务里的「相关项目」照样对得上")}</div>` : ""}
        <label class="field-label">${t("说明（提示词）")}</label>
        <div class="tip">${t("<b>这就是一段提示词。</b>里面写几件事、几个项目都可以，用自然语言描述就行：代码在哪、项目之间什么关系、怎么测试发版部署、哪些文件别动。没有固定格式，每次运行原样交给 AI，细节它会自己去仓库里看。")}</div>
        <textarea id="pj-body" class="editor" style="min-height:300px" placeholder="${t("例如：github.com/你的组织/你的仓库，本地 ~/Code/你的仓库，后端 mvn、前端 pnpm……")}">${esc(p?.body || "")}</textarea></div>`;
    } else body = `<div class="empty" style="margin-top:80px">${t("选一个项目，或者新建一个。")}</div>`;
  } else if (v === "trash") {
    const x = (S.trash || []).find((i) => i.id === S.sel);
    if (x) {
      actions = `<button class="btn danger" data-act="purge">${t("彻底删除")}</button> <button class="btn primary" data-act="restore">${t("恢复")}</button>`;
      body = `<article class="doc"><h2>${esc(x.name)}</h2><div class="meta"><span>${x.kind === "task" ? t("任务") : t("项目")}</span><span>${t("{d} 删除", { d: esc(x.deleted) })}</span></div>
        <pre class="trash-body">${esc(x.body)}</pre></article>`;
    } else body = `<div class="empty" style="margin-top:80px">${t("回收站是空的。")}</div>`;
    if ((S.trash || []).length) actions = `<button class="btn" data-act="purgeall">${t("清空回收站")}</button> ` + actions;
  } else if (v === "settings") {
    const ov = S.ov || {};
    const KIND = { git: "Git", svn: "SVN", ssh: "SSH", apikey: "API Key", custom: t("自定义") };
    const where = (a) => a.kind === "apikey" ? a.fields.var : a.kind === "ssh" ? `${a.fields.user || ""}@${a.fields.host || ""}${a.fields.port ? ":" + a.fields.port : ""}` : a.kind === "custom" ? t("多个变量") : a.fields.url;
    const LANGS = [["", t("跟随系统")], ["zh", "中文"], ["en", "English"], ["ja", "日本語"]];
    body = `<div class="doc" style="max-width:860px"><h2>${t("设置")}</h2>
      <div class="form" style="margin-top:18px">
        <label>${t("语言")}</label><div class="val"><div class="seg" id="langSeg">${LANGS.map(([k, l]) => `<button type="button" class="${(ov.lang_pref || "") === k ? "on" : ""}" data-lang="${k}">${l}</button>`).join("")}</div></div>
        <label>${t("界面大小")}</label><div class="val"><div class="seg" id="zoomSeg">${ZOOMS.map(([z, l]) => `<button type="button" class="${Math.abs(zoom - z) < 0.01 ? "on" : ""}" data-zoom="${z}">${t(l)}</button>`).join("")}</div><span class="hint">${t("{k}+ / {k}- / {k}0 也可调整", { k: IS_WIN ? "Ctrl " : "⌘" })}</span></div>
        <label>${t("反馈问题")}</label><div class="val"><button class="btn" data-feedback="1">${t("反馈问题…")}</button><span class="hint">${t("填写问题描述，可附截图；点击提交时才会发送到 prompt2app.cn")}</span></div>
        <label>${t("工作区")}</label><div class="val"><span>${esc(ov.root)}</span><button class="btn" data-act="pickroot">${t("更换…")}</button><button class="btn" data-open="${esc(ov.root)}">${IS_WIN ? t("在资源管理器中打开") : t("在访达中打开")}</button></div>
        <label>Claude Code</label><div class="val">${ov.claude ? `${esc(ov.claude)} <span class="ok-text">✓ ${t("已找到")}</span>` : `<span style="color:var(--bad)">${t("没找到 claude 命令，请先安装 Claude Code")}</span>`}</div>
        <label>${t("人工验收")}</label><div class="val"><label class="switch-row" style="padding:0"><input type="checkbox" id="acceptOn" ${ov.accept_on ? "checked" : ""}><i class="switch"></i></label>
          <span class="hint">${ov.accept_on ? t("开：AI 发布后写验收单，你在左侧「待验收」里点通过 / 不通过。") : t("关：在原平台验收。AI 发布后把状态改成已完成（TB「已解决」、GitHub 关闭 issue），你测试后关闭；有问题就重新打开并留言，AI 接着改。")}</span></div>
      </div>
      <h3>${t("账号（可选，所有任务通用）")}</h3>
      <p class="hint">${t("本机已经配好的 git、svn、ssh 不用填。需要时在这里加：密码、令牌加密存在{store}，界面上不显示；运行时自动交给 AI，日志里显示为 ***。", { store: IS_WIN ? t("Windows 凭据管理器") : t("系统钥匙串") })}</p>
      ${S.accounts.length ? `<table class="table"><tr><th>${t("名字 / 用途")}</th><th>${t("类型")}</th><th>${t("地址 / 变量名")}</th><th></th></tr>
        ${S.accounts.map((a) => `<tr><td>${esc(a.name)}${a.purpose ? `<div class="hint">${esc(a.purpose)}</div>` : ""}</td><td><span class="pill">${KIND[a.kind] || a.kind}</span></td>
          <td class="hint">${esc(where(a) || "")}${a.has_secret ? "" : ` <span style="color:var(--warn)">${t("（没填密码）")}</span>`}</td>
          <td style="text-align:right;white-space:nowrap"><button class="btn" data-acct="${esc(a.name)}">${t("修改…")}</button> <button class="btn danger" data-delacct="${esc(a.name)}">${t("删除")}</button></td></tr>`).join("")}</table>`
        : `<p class="hint" style="margin:10px 0">${t("还没有账号。")}</p>`}
      <p style="margin-top:10px"><button class="btn" data-acct="">＋ ${t("新账号…")}</button></p></div>`;
  }
  $("#detailActions").innerHTML = actions;
  $("#detailBody").innerHTML = body;
  if (S.view.startsWith("task:") && S.tab === "runs") { const b = $(".detail-body"); if (b && S.follow) b.scrollTop = b.scrollHeight; }
}

function transcript(tk) {
  if (!S.runId) {
    return `<div class="doc"><div class="meta">${tk ? `${esc(tk.schedule)}${tk.next ? " · " + t("下次") + " " + esc(tk.next) : ""}` : ""}</div>
      <p class="hint">${tk && S.runs.length ? t("在左边选一次运行查看过程。") : t("还没有运行过。")}</p></div>`;
  }
  const r = S.runs.find((x) => x.id === S.runId) || S.ov?.current;
  const live = r?.status === "running";
  S.follow = live;
  const icon = { say: "›", tool: "$", done: "✓", err: "✗" };
  const steps = S.steps.map((s) => {
    let text = esc(s.text);
    if (s.kind === "tool") { const [n, ...a] = s.text.split("\t"); text = `<b>${esc(n)}</b> ${esc(a.join(" "))}`; }
    else if (s.kind === "say" || s.kind === "done") text = md(s.text);
    return `<div class="step ${s.kind}"><span class="time">${esc(s.t)}</span><span class="k">${icon[s.kind] || "·"}</span><span class="body">${text}</span></div>`;
  }).join("");
  return `<div class="doc" style="padding-bottom:0;flex:0 0 auto"><div class="meta">${r ? `${esc(r.task)} · ${t("{x} 开始", { x: timeOf(r.start) })} · ${dur(r)}` : ""}</div></div>
    <div class="transcript">${steps}${live ? `<div class="step live"><span class="time"></span><span class="k">●</span><span class="body"><span class="caret"></span></span></div>` : ""}</div>`;
}

function editTask(tk) {
  const projects = S.projects.map((p) => `<label class="chk"><input type="checkbox" name="tp" value="${esc(p.id)}" ${tk.projects.includes(p.id) || tk.projects.includes(p.name) ? "checked" : ""}> ${esc(p.name)}</label>`).join("");
  return `<div class="doc">
    <div class="form">
      <label>${t("名称")}</label><div class="val"><input id="tk-name" class="field" value="${esc(tk.name)}"></div>
      <label>ID</label><div class="val"><code class="idtag">${esc(tk.id)}</code><span class="hint">${t("固定不变，改名不影响定时、运行记录和待确认单")}</span></div>
      <label>${t("多久跑一次")}</label><div class="val"><input id="tk-sched" class="field" style="width:180px" value="${esc(tk.schedule)}"><span class="hint" style="${tk.schedule_error ? "color:var(--bad)" : ""}">${esc(tk.schedule_error || t("每 N 分钟 / 每 N 小时 / 每天 09:00 / 工作日 每天 18:30"))}</span></div>
      <label>${t("超时")}</label><div class="val"><input id="tk-timeout" class="field" style="width:80px" value="${tk.timeout_min}"> ${t("分钟")}</div>
      <label>${t("模式")}</label><div class="val">${modeSeg("tk-mode", tk.mode)}<span class="hint">${MODE_HINT()}</span></div>
      <label>${t("相关项目")}</label><div class="val" style="flex-wrap:wrap">${projects}<span class="hint">${t("不选 = 全部")}</span></div>
    </div>
    <div class="tip">${t("<b>任务内容也是一段提示词。</b>写清楚去哪里找新任务、做完怎么发布、报告发给谁。AI 会自己分流：不明确的直接回复对方补充；能重现的 bug 和清楚的需求直接做完上线，{done}；复杂、可能影响现有结构的先放「待确认」，等你确认了再做。", { done: S.ov?.accept_on ? t("交到「待验收」") : t("在原平台改成已完成，等人测试关闭") })}</div>
    <textarea id="tk-body" class="editor">${esc(tk.body)}</textarea>
    <p style="margin-top:12px"><button class="btn primary" data-act="savetask">${t("保存")}</button> <button class="btn danger" data-act="deltask" style="margin-left:6px">${t("删除任务")}</button></p></div>`;
}

const TPL_ZH = {
  blank: { name: "", sched: "每天 09:00", body: "" },
  issue: { name: "处理 GitHub issue", sched: "每 30 分钟", body: `检查 项目说明 里各开源仓库在 GitHub 上新的 issue（用 gh），先分析、能重现的先重现。
- 修复发布后在 issue 下回复已修复的版本，请对方验收。
- 处理报告用邮件发给负责人（写上发件邮箱和收件人）。
- 验收通过后关闭 issue。` },
  tb: { name: "处理 TB 任务", sched: "每 10 分钟", body: `处理 Teambition 项目「自动化任务」里未完成的任务（用 teambition 命令行）。
- 任务标题以 [仓库名] 开头，按 项目说明 找到代码；判断不了就在任务下评论「需要人工」。
- 直接修改、测试、发布上线，在任务下评论改了什么和版本号，并 @ 任务创建人验收。
- 验收通过后把任务改成「已解决」。` },
};
// 模板按当前语言：名称、定时、正文都整段翻译
const TPL = () => Object.fromEntries(Object.entries(TPL_ZH).map(([k, v]) => [k, { name: v.name && t(v.name), sched: t(v.sched), body: v.body && t(v.body) }]));

function openSheet() {
  const projects = S.projects.map((p) => `<label class="chk"><input type="checkbox" name="np" value="${esc(p.id)}"> ${esc(p.name)}</label>`).join("");
  document.body.insertAdjacentHTML("beforeend", `<div class="scrim" id="sheet"><div class="sheet" role="dialog" aria-label="${t("新任务")}">
    <h2>${t("新任务")}</h2>
    <div class="tpls" style="grid-template-columns:repeat(3,1fr)">
      <button class="tpl on" data-tpl="blank"><b>${t("空白")}</b><span>${t("自己写")}</span></button>
      <button class="tpl" data-tpl="issue"><b>${t("处理 GitHub issue")}</b><span>${t("自动修复发版")}</span></button>
      <button class="tpl" data-tpl="tb"><b>${t("处理 TB 任务")}</b><span>${t("自动修复发版")}</span></button>
    </div>
    <div class="form">
      <label>${t("名称")}</label><div class="val"><input id="nt-name" class="field" placeholder="${t("例如：处理积木报表 issue")}"></div>
      <label>${t("多久跑一次")}</label><div class="val"><input id="nt-sched" class="field" style="width:180px" value="${t("每天 09:00")}"><span class="hint">${t("每 N 分钟 / 每 N 小时 / 每天 09:00")}</span></div>
      <label>${t("模式")}</label><div class="val">${modeSeg("nt-mode", "confirm")}<span class="hint">${MODE_HINT()}</span></div>
      <label>${t("相关项目")}</label><div class="val" style="flex-wrap:wrap">${projects}<span class="hint">${t("不选 = 全部")}</span></div>
    </div>
    <textarea id="nt-body" class="editor" style="min-height:180px" placeholder="${t("用大白话写：去哪找新任务、做完怎么发布、通知谁。")}"></textarea>
    <div class="sheet-foot"><span id="nt-err" style="color:var(--bad);margin-right:auto"></span><button class="btn" data-act="sheet-cancel">${t("取消")}</button><button class="btn primary" data-act="sheet-create">${t("创建")}</button></div>
  </div></div>`);
  $("#nt-name").focus();
}
const closeSheet = () => $("#sheet")?.remove();

function toast(t) { const e = $("#toast"); e.textContent = t; e.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("show"), 2400); }
const fail = (e) => toast(String(e));

async function openRun(id) {
  S.runId = Number(id); S.steps = []; S.follow = true;
  S.steps = await call("run_steps", { id: S.runId, from: 0 });
  renderList(); renderDetail();
}

async function go(view) {
  S.view = view; S.sel = null; S.tab = "runs"; S.runId = null; S.steps = []; S.dirty = false;
  if (view === "project" || view.startsWith("task:")) S.projects = await call("list_projects");
  if (view === "settings") S.accounts = await call("list_accounts");
  document.querySelector(".app").classList.toggle("wide", view === "settings");
  await refresh();
  if (view.startsWith("task:")) {
    const r = S.runs[0];
    if (r) await openRun(r.id);
  }
}

async function ask() {
  const box = $("#ask"); const msg = box && box.value.trim(); if (!msg || S.asking) return;
  const file = S.sel, kind = S.view;
  S.asking = file; box.value = "";
  // 先把自己的话显示出来，不用等 AI
  const p = S.pending.find((x) => x.file === file);
  if (p) { const hh = new Date().toTimeString().slice(0, 5); p.body = (p.body.includes("\n## 讨论") ? p.body : p.body.trimEnd() + "\n\n## 讨论\n") + `\n\n**我**（${hh}）：${msg}\n`; }
  renderDetail(); const bb = $(".detail-body"); if (bb) bb.scrollTop = bb.scrollHeight;
  try { await call("discuss", { kind, file, message: msg }); toast(t("AI 回复了")); }
  catch (e) { toast(String(e)); }
  finally { S.asking = null; await refresh(); const b = $(".detail-body"); if (b) b.scrollTop = b.scrollHeight; }
}
document.addEventListener("input", (e) => {
  if (e.target.id === "ask") { e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 200) + "px"; }
});
document.addEventListener("keydown", (e) => {
  if (e.target.id === "ask" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); }
});

document.addEventListener("input", (e) => { if (e.target.closest(".detail") && e.target.id !== "note" && e.target.id !== "ask") S.dirty = true; });

// 拖动左侧任务调整顺序（不用 HTML5 拖放，WebView 里不可靠）
document.addEventListener("mousedown", (e) => {
  const it = e.button === 0 && e.target.closest('.nav-item[data-view^="task:"]');
  if (!it) return;
  const y0 = e.clientY; let on = false, target = null, after = false;
  const items = () => [...document.querySelectorAll('.nav-item[data-view^="task:"]')];
  const clear = () => items().forEach((x) => x.classList.remove("drop-before", "drop-after"));
  const move = (ev) => {
    if (!on && Math.abs(ev.clientY - y0) < 5) return;
    if (!on) { on = true; S.drag = true; it.classList.add("dragging"); }
    clear(); target = null;
    for (const x of items()) {
      const r = x.getBoundingClientRect();
      if (ev.clientY >= r.top && ev.clientY < r.bottom) { target = x; after = ev.clientY > r.top + r.height / 2; break; }
    }
    if (target && target !== it) target.classList.add(after ? "drop-after" : "drop-before");
  };
  const up = async () => {
    document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up);
    if (!on) return;
    // 吞掉拖完紧跟的那一下 click；没有 click 跟着（比如在窗口外松手）就马上撤掉，免得吞掉下一次正常点击
    const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
    it.classList.remove("dragging"); clear(); S.drag = false;
    if (!target || target === it) return;
    const names = S.tasks.map((t) => t.id);
    const from = it.dataset.view.slice(5), to = target.dataset.view.slice(5);
    names.splice(names.indexOf(from), 1);
    names.splice(names.indexOf(to) + (after ? 1 : 0), 0, from);
    S.tasks.sort((a, b) => names.indexOf(a.id) - names.indexOf(b.id));
    renderNav();
    await call("set_task_order", { names }).catch((er) => toast(String(er)));
    refresh();
  };
  document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
});

document.addEventListener("click", async (e) => {
  const el = (s) => e.target.closest(s);
  let x;
  try {
    if ((x = el("[data-setmode]"))) { const seg = x.parentElement; seg.dataset.mode = x.dataset.setmode; seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === x)); S.dirty = true; return; }
    if ((x = el("[data-view]"))) return go(x.dataset.view);
    if ((x = el("[data-open]"))) return x.dataset.open.startsWith("http") ? T.opener.openUrl(x.dataset.open) : call("open_path", { path: x.dataset.open });
    if ((x = el("[data-chk]"))) { e.stopPropagation(); x.checked ? S.checked.add(x.dataset.chk) : S.checked.delete(x.dataset.chk); return renderDetail(); }
    if ((x = el("[data-run]"))) return openRun(x.dataset.run);
    if ((x = el("[data-sel]"))) { S.sel = x.dataset.sel; S.dirty = false; renderList(); return renderDetail(); }
    if ((x = el("[data-tab]"))) { S.tab = x.dataset.tab; S.dirty = false; if (S.tab === "edit") S.projects = await call("list_projects"); return renderDetail(); }
    if ((x = el("[data-tpl]"))) {
      document.querySelectorAll(".tpl").forEach((b) => b.classList.toggle("on", b === x));
      const tp = TPL()[x.dataset.tpl]; $("#nt-name").value = tp.name; $("#nt-sched").value = tp.sched; $("#nt-body").value = tp.body; return;
    }
    if ((x = el("[data-dec]"))) {
      const d = x.dataset.dec, note = $("#note")?.value || "";
      if (d === "不通过" && !note.trim()) { const n = $("#note"); n.classList.add("need"); n.placeholder = t("先写一句哪里不对，再点「不通过」"); n.focus(); n.addEventListener("input", () => n.classList.remove("need"), { once: true }); return toast(t("写一句哪里不对，AI 才知道怎么改")); }
      const files = S.checked.size ? [...S.checked] : [S.sel || S.pending[0]?.file];
      // 先在界面上立刻拿掉，再后台记录；焦点还在输入框时 render 会跳过，所以先 blur
      document.activeElement?.blur?.(); if ($("#note")) $("#note").value = "";
      S.pending = S.pending.filter((p) => !files.includes(p.file));
      if (S.pendingAll[S.view]) S.pendingAll[S.view] = S.pendingAll[S.view].filter((p) => !files.includes(p.file));
      S.checked.clear(); S.sel = null; render();
      files.forEach((f) => S.deciding.add(f));
      let tasks;
      try { tasks = await call("decide", { kind: S.view, files, decision: d, note }); }
      catch (er) { toast(String(er)); return refresh(); }
      finally { files.forEach((f) => S.deciding.delete(f)); }
      toast(t("已记录「{d}」", { d: t(d) }) + (tasks.length ? t("，已让「{x}」接着处理", { x: tasks.join(t("、")) }) : ""));
      return refresh();
    }
    if (!(x = el("[data-act]"))) return;
    const a = x.dataset.act, tk = task();
    if (a === "newtask") { S.projects = await call("list_projects"); return openSheet(); }
    if (a === "sheet-cancel") return closeSheet();
    if (a === "sheet-create") {
      const nt = { name: $("#nt-name").value.trim(), schedule: $("#nt-sched").value.trim(), enabled: true, timeout_min: 60, mode: $("#nt-mode").dataset.mode,
        projects: [...document.querySelectorAll("input[name=np]:checked")].map((i) => i.value), body: $("#nt-body").value };
      let nid; try { nid = await call("save_task", { task: { ...nt, id: "" } }); } catch (err) { $("#nt-err").textContent = err; return; }
      closeSheet(); await go("task:" + nid); S.tab = "edit"; renderDetail(); return toast(t("已创建「{x}」", { x: nt.name }));
    }
    if (a === "runnow") { const ok = await call("run_now", { id: tk.id }); toast(ok ? t("已开始，稍等几秒就能看到过程") : t("已经在跑或在排队了")); setTimeout(async () => { await refresh(); if (S.runs[0]) openRun(S.runs[0].id); }, 1500); return; }
    if (a === "stop") { await stopAndPause(tk?.id || S.ov?.current?.task_id); return; }
    if (a === "toggle") { await call("set_enabled", { id: tk.id, enabled: !tk.enabled }); toast(tk.enabled ? t("已暂停此任务") : t("已恢复")); return refresh(); }
    if (a === "savetask") {
      const nt = { name: $("#tk-name").value.trim(), schedule: $("#tk-sched").value.trim(), enabled: tk.enabled,
        timeout_min: Number($("#tk-timeout").value) || 60, mode: $("#tk-mode").dataset.mode,
        projects: [...document.querySelectorAll("input[name=tp]:checked")].map((i) => i.value), body: $("#tk-body").value };
      await call("save_task", { task: { ...nt, id: tk.id } }); S.dirty = false; toast(t("已保存")); return refresh();
    }
    if (a === "deltask") { if (!confirm(t("删除任务「{x}」？可在回收站恢复。", { x: tk.name }))) return; await call("delete_item", { kind: "task", id: tk.id }); toast(t("已删除，可在回收站恢复")); return go("confirm"); }
    if (a === "ask") return ask();
    if (a === "restore") {
      const x = S.trash.find((i) => i.id === S.sel);
      try { await call("restore_trash", { id: S.sel }); } catch (er) { return toast(String(er)); }
      toast(t("已恢复「{x}」", { x: x.name })); S.sel = null; S.projects = await call("list_projects"); return refresh();
    }
    if (a === "purge") { const x = S.trash.find((i) => i.id === S.sel); if (!confirm(t("彻底删除「{x}」？删了就找不回来了。", { x: x.name }))) return; await call("purge_trash", { id: S.sel }); S.sel = null; toast(t("已彻底删除")); return refresh(); }
    if (a === "purgeall") { if (!confirm(t("清空回收站（{n} 个）？删了就找不回来了。", { n: S.trash.length }))) return; await call("purge_trash", { id: "" }); S.sel = null; toast(t("回收站已清空")); return refresh(); }
    if (a === "newproj") { S.sel = "__new"; S.dirty = false; renderList(); return renderDetail(); }
    if (a === "saveproj") {
      const name = $("#pj-name").value.trim();
      const pid = await call("save_project", { id: S.sel === "__new" ? null : S.sel, name, body: $("#pj-body").value });
      S.dirty = false; S.sel = pid; S.projects = await call("list_projects"); toast(t("已保存")); return render();
    }
    if (a === "delproj") { const pn = S.projects.find((x) => x.id === S.sel)?.name; if (!confirm(t("删除项目「{x}」？可在回收站恢复。", { x: pn }))) return; await call("delete_item", { kind: "project", id: S.sel }); toast(t("已删除，可在回收站恢复")); S.sel = null; S.projects = await call("list_projects"); return render(); }
    if (a === "pickroot") {
      const dir = await T.dialog.open({ directory: true, title: t("选择工作区文件夹") });
      if (dir) { await call("set_root", { path: dir }); toast(t("已切换工作区")); return go("confirm"); }
    }
  } catch (err) { fail(err); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[tabindex]")) e.target.click(); if (e.key === "Escape") closeSheet(); });
// 界面大小：整页缩放（和浏览器缩放一样），记在本机；设置里选小 / 标准 / 大，或 ⌘+ / ⌘- / ⌘0（Windows 用 Ctrl）
const ZOOMS = [[0.9, "小"], [1, "标准"], [1.15, "大"]];
const ZOOM_STEPS = [0.8, 0.9, 1, 1.1, 1.15, 1.25, 1.4];
let zoom = Number(localStorage.getItem("zoom")) || 1;
async function setZoom(z, save = true) {
  zoom = Math.min(1.4, Math.max(0.8, Math.round(z * 100) / 100));
  if (save) localStorage.setItem("zoom", String(zoom));
  try { await T.webview.getCurrentWebview().setZoom(zoom); } catch (_) { document.documentElement.style.zoom = zoom; }
  if (S.view === "settings") renderDetail();
}
setZoom(zoom, false);
document.addEventListener("click", (e) => { const b = e.target.closest("[data-zoom]"); if (b) setZoom(Number(b.dataset.zoom)); });
document.addEventListener("keydown", (e) => {
  if (!(IS_WIN ? e.ctrlKey : e.metaKey) || e.altKey) return;
  if (e.key === "=" || e.key === "+") { e.preventDefault(); setZoom(ZOOM_STEPS.find((z) => z > zoom + 0.001) ?? zoom); }
  else if (e.key === "-" || e.key === "_") { e.preventDefault(); setZoom([...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.001) ?? zoom); }
  else if (e.key === "0") { e.preventDefault(); setZoom(1); }
});

// 切换语言：后台存设置、换菜单，界面重新加载
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-lang]"); if (!b) return;
  await call("set_lang", { lang: b.dataset.lang }).catch(fail);
  sessionStorage.setItem("back", "settings"); // 重新加载后回到设置页
  location.reload();
});
document.addEventListener("change", async (e) => { if (e.target.id !== "acceptOn") return; await call("set_accept", { on: e.target.checked }); toast(e.target.checked ? t("已打开人工验收") : t("已关闭人工验收，改在原平台验收")); await refresh(); renderDetail(); });
$("#auto").addEventListener("change", async (e) => { await call("set_paused", { paused: !e.target.checked }); toast(e.target.checked ? t("自动运行已打开") : t("自动运行已暂停")); refresh(); });

// 启动：先从后台拿语言（设置里选的，或跟随系统），再画界面
(async () => {
  try { const ov = await call("overview"); setLang(ov.lang); } catch (_) { setLang((navigator.language || "zh").slice(0, 2)); }
  applyStatic();
  const back = sessionStorage.getItem("back"); sessionStorage.removeItem("back");
  go(back || "confirm");
})();
setInterval(() => { if (!$("#sheet")) refresh(); }, 2000);

// 右键：任务和运行记录用自己的中文菜单；输入框保留系统菜单；其他地方不弹
function closeCtx() { $("#ctx")?.remove(); }
document.addEventListener("contextmenu", (e) => {
  closeCtx();
  if (e.target.closest("input, textarea, .doc")) return; // 可编辑和正文区域用系统菜单（复制等）
  e.preventDefault();
  const nav = e.target.closest('[data-view^="task:"]');
  const run = e.target.closest("[data-run]");
  let items = [];
  if (nav) {
    const k = S.tasks.find((x) => "task:" + x.id === nav.dataset.view);
    if (!k) return;
    const running = S.ov?.current?.task_id === k.id;
    items = [
      running ? [t("停止并暂停"), () => stopAndPause(k.id)] : [t("立即执行"), () => call("run_now", { id: k.id }).then((ok) => toast(ok ? t("已开始") : t("已经在跑或在排队了")))],
      [k.enabled ? t("暂停此任务") : t("恢复此任务"), () => call("set_enabled", { id: k.id, enabled: !k.enabled }).then(() => { toast(k.enabled ? t("已暂停") : t("已恢复")); refresh(); })],
      [t("编辑任务内容"), async () => { await go("task:" + k.id); S.tab = "edit"; S.projects = await call("list_projects"); renderDetail(); }],
      null,
      [t("删除任务…"), async () => { if (confirm(t("删除任务「{x}」？可在回收站恢复。", { x: k.name }))) { await call("delete_item", { kind: "task", id: k.id }); toast(t("已删除，可在回收站恢复")); go("confirm"); } }, "danger"],
    ];
  } else if (run && S.ov?.current?.id === Number(run.dataset.run)) {
    items = [[t("停止并暂停"), () => stopAndPause(S.ov.current.task)]];
  } else return;
  const html = items.map((it, i) => it ? `<div class="ctx-item ${it[2] || ""}" data-ctx="${i}">${it[0]}</div>` : `<div class="ctx-sep"></div>`).join("");
  document.body.insertAdjacentHTML("beforeend", `<div id="ctx" class="ctx" style="left:${e.clientX}px;top:${e.clientY}px">${html}</div>`);
  const box = $("#ctx"), r = box.getBoundingClientRect();
  if (r.right > innerWidth) box.style.left = innerWidth - r.width - 6 + "px";
  if (r.bottom > innerHeight) box.style.top = innerHeight - r.height - 6 + "px";
  box.onclick = (ev) => { const k = ev.target.closest("[data-ctx]"); if (!k) return; closeCtx(); items[k.dataset.ctx][1]().catch(fail); };
});
document.addEventListener("click", (e) => { if (!e.target.closest("#ctx")) closeCtx(); }, true);
window.addEventListener("blur", closeCtx);

// 停止 = 结束当前这一轮 + 暂停这个任务，免得几秒后又自动开始
async function stopAndPause(name) {
  if (name) await call("set_enabled", { id: name, enabled: false }).catch(() => {});
  await call("stop");
  toast(t("已停止并暂停，要继续点「恢复此任务」"));
  refresh();
}

// 账号编辑面板
const ACCT_FIELDS = () => ({
  git: [["url", t("地址"), t("https://github.com 或 http://code.guojusoft.com")], ["user", t("用户名"), ""]],
  svn: [["url", t("仓库地址"), "svn://10.0.0.5/repo"], ["user", t("用户名"), ""]],
  ssh: [["host", t("主机"), "43.x.x.x"], ["port", t("端口"), "22"], ["user", t("用户"), "root"]],
  apikey: [["var", t("变量名"), "GEMINI_API_KEY"]],
  custom: [],
});
const SECRET_LABEL = () => ({ git: t("令牌或密码"), svn: t("密码"), ssh: t("密码或私钥（整段粘贴）"), apikey: t("值"), custom: t("每行一个：变量名=值") });
function acctSheet(a) {
  const isNew = !a;
  a = a || { name: "", kind: "apikey", purpose: "", fields: {}, has_secret: false };
  const kinds = [["git", "Git"], ["svn", "SVN"], ["ssh", t("SSH 服务器")], ["apikey", "API Key"], ["custom", t("自定义")]];
  const fields = (k) => ACCT_FIELDS()[k].map(([f, l, ph]) => `<label>${l}</label><div class="val"><input class="field" data-f="${f}" placeholder="${esc(ph)}" value="${esc(a.fields[f] || "")}"></div>`).join("");
  const secret = (k) => {
    const multi = k === "ssh" || k === "custom";
    const ph = a.has_secret ? t("已保存，不改就留空") : "";
    return `<label>${SECRET_LABEL()[k]}</label><div class="val">${multi ? `<textarea id="ac-secret" class="field" style="height:90px;padding:6px 9px;font-family:ui-monospace,Menlo,monospace" placeholder="${ph}"></textarea>` : `<input id="ac-secret" type="password" class="field" placeholder="${ph}">`}</div>`;
  };
  document.body.insertAdjacentHTML("beforeend", `<div class="scrim" id="sheet"><div class="sheet" role="dialog" aria-label="${t("账号")}">
    <h2>${isNew ? t("新账号") : t("修改账号")}</h2>
    <div class="seg" id="ac-kind">${kinds.map(([k, l]) => `<button class="${a.kind === k ? "on" : ""}" data-kind="${k}">${l}</button>`).join("")}</div>
    <div class="form" id="ac-form"></div>
    <div class="sheet-foot"><span id="ac-err" style="color:var(--bad);margin-right:auto"></span><button class="btn" data-act="sheet-cancel">${t("取消")}</button><button class="btn primary" id="ac-save">${t("保存")}</button></div>
  </div></div>`);
  let kind = a.kind;
  const draw = () => {
    $("#ac-form").innerHTML = `<label>${t("名字")}</label><div class="val"><input id="ac-name" class="field" value="${esc(a.name)}" placeholder="${t("例如 公司 GitLab")}"></div>
      ${fields(kind)}${secret(kind)}
      <label>${t("用途")}</label><div class="val"><input id="ac-purpose" class="field" value="${esc(a.purpose)}" placeholder="${t("例如 积木报表内部源码（会告诉 AI）")}"></div>`;
  };
  draw();
  $("#ac-kind").onclick = (e) => { const b = e.target.closest("[data-kind]"); if (!b) return; a.name = $("#ac-name").value; a.purpose = $("#ac-purpose").value; kind = b.dataset.kind; document.querySelectorAll("#ac-kind button").forEach((x) => x.classList.toggle("on", x === b)); draw(); };
  $("#ac-save").onclick = async () => {
    const f = {}; document.querySelectorAll("#ac-form [data-f]").forEach((i) => { f[i.dataset.f] = i.value.trim(); });
    const account = { name: $("#ac-name").value.trim(), kind, purpose: $("#ac-purpose").value.trim(), fields: f, secret: $("#ac-secret").value, has_secret: false };
    try { await call("save_account", { account, oldName: isNew ? null : a.name }); } catch (err) { $("#ac-err").textContent = err; return; }
    closeSheet(); S.accounts = await call("list_accounts"); renderDetail(); toast(t("已保存"));
  };
  $("#ac-name").focus();
}
document.addEventListener("click", async (e) => {
  const x = e.target.closest("[data-acct]"), d = e.target.closest("[data-delacct]");
  if (x) acctSheet(S.accounts.find((a) => a.name === x.dataset.acct));
  if (d && confirm(t("删除账号「{x}」？", { x: d.dataset.delacct }))) { await call("delete_account", { name: d.dataset.delacct }).catch(fail); S.accounts = await call("list_accounts"); renderDetail(); toast(t("已删除")); }
});

// 「反馈问题」：设置页按钮和原生菜单「反馈问题…」都调这里，弹出 feedback-sdk 窗口（ui/vendor/p2a-feedback.js）
async function openFeedback() {
  const version = await T.app.getVersion().catch(() => "dev");
  window.P2AFeedback.open({ app: "100bot", version, lang: LANG, theme: "auto" });
}
T.event.listen("menu://feedback", () => openFeedback());
document.addEventListener("click", (e) => { if (e.target.closest("[data-feedback]")) openFeedback(); });

// 新版本提醒：启动 10 秒后、之后每 12 小时读一次官网的 latest.json（固定地址，不带任何用户信息），有新版就在左下角提示，点了打开下载页
const UPDATE_URL = "https://prompt2app.dev/apps/100bot/latest.json";
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function checkUpdate() {
  try {
    const cur = await T.app.getVersion();
    const l = await (await fetch(UPDATE_URL, { cache: "no-store" })).json();
    const el = $("#upd");
    if (!l.version || !newer(l.version, cur)) { el.hidden = true; return; }
    const notes = (l.notes?.[LANG] || l.notes?.zh || []).slice(0, 5);
    el.innerHTML = `<b>${t("有新版本 {v}", { v: esc(l.version) })}</b><small>${t("当前 {v} · 点这里下载", { v: esc(cur) })}</small>`;
    el.title = notes.length ? t("更新内容：") + "\n- " + notes.join("\n- ") : "";
    el.dataset.open = l.page?.[LANG] || l.page?.zh || "https://prompt2app.dev/apps/100bot/";
    el.hidden = false;
  } catch (_) { /* 没网或官网打不开就下次再查 */ }
}
setTimeout(checkUpdate, 10000);
setInterval(checkUpdate, 12 * 3600 * 1000);
