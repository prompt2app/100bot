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

const timeOf = (iso) => (iso ? new Date(iso).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const dur = (r) => {
  const ms = (r.end ? new Date(r.end) : new Date()) - new Date(r.start);
  const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60;
  return m ? `${m} 分 ${s} 秒` : `${s} 秒`;
};
const STATUS = { running: ["run", "处理中"], ok: ["ok", "已完成"], failed: ["bad", "失败"], timeout: ["bad", "超时"], stopped: ["off", "已停止"] };
// Markdown → HTML：用 marked；内容来自 AI 和外部，原始 HTML 一律转义，链接只放行 http(s)
marked.use({
  gfm: true, breaks: true,
  renderer: {
    html: (t) => esc(t.text || ""),
    link(t) { const h = /^https?:\/\//.test(t.href) ? t.href : "#"; return `<a href="#" data-open="${esc(h)}">${this.parser.parseInline(t.tokens)}</a>`; },
    image: (t) => esc(t.text || ""),
  },
});
const md = (t) => {
  // 末尾「## 讨论」做成对话气泡：每条以 **我**（时间）： 或 **AI**（时间）： 开头
  t = String(t || "");
  const d = t.search(/^##\s*讨论\s*$/m);
  if (d < 0) return mdBody(t);
  // 讨论后面如果还有别的 ## 小节（如「## 更新」），照普通正文显示在气泡下面
  const all = t.slice(d).replace(/^##\s*讨论\s*$/m, ""), nx = all.search(/^##\s/m);
  const s = nx < 0 ? all : all.slice(0, nx), after = nx < 0 ? "" : all.slice(nx);
  const msgs = [], re = /^\*\*(我|AI)\*\*\s*[（(]([^）)]*)[）)]\s*[：:]\s*/gm;
  let x, last = null, pre = "";
  while ((x = re.exec(s))) {
    if (last) last.text = s.slice(last.end, x.index); else pre = s.slice(0, x.index);
    last = { who: x[1], at: x[2], end: re.lastIndex }; msgs.push(last);
  }
  if (last) last.text = s.slice(last.end); else pre = s;
  const chat = msgs.map((m) => `<div class="msg ${m.who === "我" ? "me" : "ai"}"><div class="msg-h">${m.who === "我" ? "我" : "AI"} · ${esc(m.at)}</div><div class="msg-b">${marked.parse(m.text.trim())}</div></div>`).join("");
  return mdBody(t.slice(0, d)) + `<section class="chat"><h3>讨论</h3>${pre.trim() ? marked.parse(pre) : ""}${chat}</section>` + (after ? mdBody(after) : "");
};
const mdBody = (t) => {
  // 「技术细节」小节默认折叠：给人看的是前面的大白话
  const m = String(t || "").match(/^(#{2,3})\s*技术细节.*$/m);
  if (!m) return marked.parse(String(t || ""));
  const i = m.index, rest = t.slice(i + m[0].length);
  const end = rest.search(new RegExp("^#{2," + m[1].length + "}\\s", "m"));
  const tech = end < 0 ? rest : rest.slice(0, end), after = end < 0 ? "" : rest.slice(end);
  return marked.parse(t.slice(0, i)) + `<details class="tech"><summary>技术细节</summary>${marked.parse(tech)}</details>` + marked.parse(after);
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
  const tag = (t) => {
    if (t.state === "run") return `<span class="st run">运行中</span>`;
    if (t.state === "queued") return `<span class="st run">排队中</span>`;
    if (t.state === "off") return `<span class="st off">已暂停</span>`;
    if (ov.paused) return `<span class="st off">总开关关</span>`;
    if (t.schedule_error) return `<span class="st bad">定时有误</span>`;
    if (t.state === "bad") return `<span class="st bad">失败</span>`;
    return t.next ? `<span class="count">${esc(t.next.slice(-5))}</span>` : "";
  };
  const tasks = S.tasks.map((t) => `<div class="nav-item ${S.view === "task:" + t.id ? "on" : ""} ${t.state === "off" ? "dim" : ""}" tabindex="0" data-view="task:${esc(t.id)}"
    title="${t.state === "off" ? "已暂停" : t.next ? "下次运行 " + esc(t.next) : ""}">
    <span class="ico"><span class="dot ${t.state}"></span></span><span class="name">${esc(t.name)}</span>${tag(t)}</div>`).join("");
  $("#nav").innerHTML = `
    <div class="nav-group">
      ${item("confirm", "◇", "待确认", S.pendingAll.confirm.length, true)}
      ${ov.accept_on || S.pendingAll.accept.length ? item("accept", "◉", "待验收", S.pendingAll.accept.length, true) : ""}
      ${item("running", "▶", "正在运行", (ov.current ? 1 : 0) + (ov.queue?.length || 0))}
      ${item("recent", "☰", "运行记录", 0)}
    </div>
    <div class="nav-group"><h6>任务</h6>${tasks}
      <div class="nav-item" tabindex="0" data-act="newtask"><span class="ico">＋</span><span class="name" style="color:var(--text-2)">新任务</span></div></div>
    <div class="nav-group"><h6>工作区</h6>${item("project", "▤", "项目", 0)}${item("trash", "⌫", "回收站", 0)}</div>`;
  $("#auto").checked = !ov.paused;
  $("#brand").classList.toggle("on", S.view === "settings");
  $("#autoSub").textContent = ov.paused ? "已暂停，正在跑的会跑完" : "按各任务的定时执行";
}

function runRow(r, showTask) {
  const [cls, label] = STATUS[r.status] || ["off", r.status];
  return `<div class="row ${S.runId === r.id ? "on" : ""}" tabindex="0" data-run="${r.id}">
    <span class="lead"><span class="dot ${cls}"></span></span>
    <span class="t">${showTask ? esc(r.task) + " · " : ""}${timeOf(r.start)}</span><span class="m"><span class="st ${cls}">${label}</span> ${dur(r)}</span>
    <span class="s">${esc((r.summary || (r.status === "running" ? "正在处理…" : label)).replace(/[#*`>-]/g, "").trim().split("\n")[0])}</span></div>`;
}

function renderList() {
  const v = S.view;
  let title = "", html = "";
  if (v === "accept" || v === "confirm") {
    title = v === "accept" ? "待验收" : "待确认";
    html = S.pending.length ? S.pending.map((p) => `
      <div class="row ${S.sel === p.file ? "on" : ""}" tabindex="0" data-sel="${esc(p.file)}">
        <input type="checkbox" data-chk="${esc(p.file)}" ${S.checked.has(p.file) ? "checked" : ""} aria-label="勾选">
        <span class="t">${esc(p.title)}</span><span></span>
        <span class="s">${esc(p.task)} · ${timeOf(new Date(p.modified * 1000).toISOString())}</span></div>`).join("")
      : v === "accept" ? `<div class="empty">没有等你验收的。<br>AI 做完并发布上线一件事，就会出现在这里。</div>`
        : `<div class="empty">没有要你确认的。<br>AI 遇到复杂、可能影响现有结构的任务，会先放在这里等你批量确认。</div>`;
  } else if (v === "running") {
    title = "正在运行";
    const ov = S.ov || {};
    html = (ov.current ? runRow(ov.current, true) : "") +
      (ov.queue || []).map((q) => `<div class="row"><span class="lead"><span class="dot off"></span></span><span class="t">${esc(q)}</span><span class="m">排队中</span></div>`).join("") ||
      `<div class="empty">现在没有任务在跑。</div>`;
  } else if (v === "recent") {
    title = "运行记录";
    html = S.runs.map((r) => runRow(r, true)).join("") || `<div class="empty">还没有运行过。</div>`;
  } else if (v.startsWith("task:")) {
    const t = task();
    title = t ? t.name : "";
    html = S.runs.map((r) => runRow(r, false)).join("") || `<div class="empty">还没有运行过。<br>点右上角「立即执行」试一次。</div>`;
  } else if (v === "trash") {
    title = "回收站";
    const tr = S.trash || [];
    if (S.sel && !tr.some((x) => x.id === S.sel)) S.sel = null;
    if (!S.sel && tr.length) S.sel = tr[0].id;
    html = tr.map((x) => `<div class="row ${S.sel === x.id ? "on" : ""}" tabindex="0" data-sel="${esc(x.id)}">
        <span class="lead kind-lead"><span class="kind-tag ${x.kind}">${x.kind === "task" ? "任务" : "项目"}</span></span><span class="t">${esc(x.name)}</span><span></span>
        <span class="s">${esc(x.deleted)} 删除</span></div>`).join("") ||
      `<div class="empty">回收站是空的。<br>删除的任务和项目会先放在这里，可以恢复。</div>`;
  } else if (v === "project") {
    title = "项目";
    if (!S.sel && S.projects.length) S.sel = S.projects[0].id; // 默认打开第一个，直接就能改
    html = S.projects.map((p) => `<div class="row ${S.sel === p.id ? "on" : ""}" tabindex="0" data-sel="${esc(p.id)}">
        <span class="lead"><span class="ico" style="color:var(--text-3)">▤</span></span><span class="t">${esc(p.name)}</span><span></span>
        <span class="s">${esc(p.body.split("\n")[0])}</span></div>`).join("") +
      `<div class="row" tabindex="0" data-act="newproj"><span class="lead">＋</span><span class="t" style="color:var(--text-2);font-weight:400">新项目</span><span></span></div>`;
  }
  $("#listTitle").textContent = title;
  $("#listBody").innerHTML = html;
}

const modeSeg = (id, m) => `<div class="seg" id="${id}" data-mode="${m}"><button type="button" class="${m === "auto" ? "on" : ""}" data-setmode="auto">全自动</button><button type="button" class="${m !== "auto" ? "on" : ""}" data-setmode="confirm">敏感的需确认</button></div>`;
const MODE_HINT = "全自动：什么都直接做，不写待确认｜敏感的需确认：删数据、计费、安全权限、对外不可撤回的才等你确认";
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
      actions = p.link ? `<button class="btn" data-open="${esc(p.link)}">打开原始链接</button>` : "";
      body = `<div class="decide">
          <span class="hint">${n > 1 ? `对勾选的 ${n} 条：` : ""}</span>
          ${p.options.map((o, i) => `<button class="btn ${i === 0 ? "primary" : o.includes("不") ? "danger" : ""}" data-dec="${esc(o)}">${esc(o)}</button>`).join("")}
          <input id="note" placeholder="${v === "accept" ? "不通过时写清楚哪里不对，AI 会照着改" : "补充要求或不做的原因（可不填）"}">
        </div>
        <article class="doc"><h2>${esc(p.title)}</h2>
        <div class="meta"><span>来自「${esc(p.task)}」</span><span>${timeOf(new Date(p.modified * 1000).toISOString())} ${v === "accept" ? "提交验收" : "等你确认"}</span></div>
        ${md(p.body)}</article>
        <div class="ask">${S.asking === p.file
          ? `<div class="cli-row"><span class="cli-p">❯</span><div class="cli-busy"><span class="spin"></span>Claude Code 正在处理…（回复会显示在上面「讨论」里，做完会更新单子）</div></div>`
          : `<div class="cli-row"><span class="cli-p">❯</span><textarea id="ask" rows="1" placeholder="跟 Claude Code 说话：提问、改方案，或直接下指令，例如「现在就发布」"></textarea></div>`}
          <div class="cli-hint">Enter 发送 · Shift+Enter 换行 · 直接交给本机 Claude Code 执行</div></div>`;
    } else body = `<div class="empty" style="margin-top:80px">${v === "accept" ? "都验收完了。" : "没有要确认的。"}</div>`;
  } else if (v.startsWith("task:") || ((v === "running" || v === "recent") && S.runId)) {
    const t = task();
    if (t) {
      const running = S.ov?.current?.task_id === t.id;
      actions = `${running ? `<button class="btn danger" data-act="stop">停止并暂停</button>` : `<button class="btn primary" data-act="runnow">立即执行</button>`}
        <button class="btn" data-act="toggle">${t.enabled ? "暂停此任务" : "恢复此任务"}</button>`;
      const tabs = `<div class="seg" style="margin:16px 28px 4px"><button class="${S.tab === "runs" ? "on" : ""}" data-tab="runs">运行过程</button><button class="${S.tab === "edit" ? "on" : ""}" data-tab="edit">任务内容</button></div>`;
      body = tabs + (S.tab === "edit" ? editTask(t) : transcript(t));
    } else {
      actions = S.ov?.current?.id === S.runId ? `<button class="btn danger" data-act="stop">停止并暂停</button>` : "";
      body = transcript(null);
    }
  } else if (v === "running" || v === "recent") {
    body = `<div class="empty" style="margin-top:80px">在左边选一次运行查看过程。</div>`;
  } else if (v === "project") {
    const p = S.projects.find((x) => x.id === S.sel);
    if (p || S.sel === "__new") {
      actions = `${p ? `<button class="btn danger" data-act="delproj">删除</button>` : ""} <button class="btn primary" data-act="saveproj">保存</button>`;
      body = `<div class="doc"><label class="field-label">项目名称</label><input id="pj-name" class="name-input" placeholder="例如：JeecgBoot" value="${esc(p?.name || "")}">${p ? `<div class="hint" style="margin-top:6px">ID <code class="idtag">${esc(p.id)}</code>　固定不变，改名后任务里的「相关项目」照样对得上</div>` : ""}
        <label class="field-label">说明（提示词）</label>
        <div class="tip"><b>这就是一段提示词。</b>里面写几件事、几个项目都可以，用自然语言描述就行：代码在哪、项目之间什么关系、怎么测试发版部署、哪些文件别动。没有固定格式，每次运行原样交给 AI，细节它会自己去仓库里看。</div>
        <textarea id="pj-body" class="editor" style="min-height:300px" placeholder="例如：github.com/你的组织/你的仓库，本地 ~/Code/你的仓库，后端 mvn、前端 pnpm……">${esc(p?.body || "")}</textarea></div>`;
    } else body = `<div class="empty" style="margin-top:80px">选一个项目，或者新建一个。</div>`;
  } else if (v === "trash") {
    const x = (S.trash || []).find((i) => i.id === S.sel);
    if (x) {
      actions = `<button class="btn danger" data-act="purge">彻底删除</button> <button class="btn primary" data-act="restore">恢复</button>`;
      body = `<article class="doc"><h2>${esc(x.name)}</h2><div class="meta"><span>${x.kind === "task" ? "任务" : "项目"}</span><span>${esc(x.deleted)} 删除</span></div>
        <pre class="trash-body">${esc(x.body)}</pre></article>`;
    } else body = `<div class="empty" style="margin-top:80px">回收站是空的。</div>`;
    if ((S.trash || []).length) actions = `<button class="btn" data-act="purgeall">清空回收站</button> ` + actions;
  } else if (v === "settings") {
    const ov = S.ov || {};
    const KIND = { git: "Git", svn: "SVN", ssh: "SSH", apikey: "API Key", custom: "自定义" };
    const where = (a) => a.kind === "apikey" ? a.fields.var : a.kind === "ssh" ? `${a.fields.user || ""}@${a.fields.host || ""}${a.fields.port ? ":" + a.fields.port : ""}` : a.kind === "custom" ? "多个变量" : a.fields.url;
    body = `<div class="doc" style="max-width:860px"><h2>设置</h2>
      <div class="form" style="margin-top:18px">
        <label>工作区</label><div class="val"><span>${esc(ov.root)}</span><button class="btn" data-act="pickroot">更换…</button><button class="btn" data-open="${esc(ov.root)}">${IS_WIN ? "在资源管理器中打开" : "在访达中打开"}</button></div>
        <label>Claude Code</label><div class="val">${ov.claude ? `${esc(ov.claude)} <span class="ok-text">✓ 已找到</span>` : `<span style="color:var(--bad)">没找到 claude 命令，请先安装 Claude Code</span>`}</div>
        <label>人工验收</label><div class="val"><label class="switch-row" style="padding:0"><input type="checkbox" id="acceptOn" ${ov.accept_on ? "checked" : ""}><i class="switch"></i></label>
          <span class="hint">${ov.accept_on ? "开：AI 发布后写验收单，你在左侧「待验收」里点通过 / 不通过。" : "关：在原平台验收。AI 发布后把状态改成已完成（TB「已解决」、GitHub 关闭 issue），你测试后关闭；有问题就重新打开并留言，AI 接着改。"}</span></div>
      </div>
      <h3>账号（可选，所有任务通用）</h3>
      <p class="hint">本机已经配好的 git、svn、ssh 不用填。需要时在这里加：密码、令牌加密存在${IS_WIN ? "Windows 凭据管理器" : "系统钥匙串"}，界面上不显示；运行时自动交给 AI，日志里显示为 ***。</p>
      ${S.accounts.length ? `<table class="table"><tr><th>名字 / 用途</th><th>类型</th><th>地址 / 变量名</th><th></th></tr>
        ${S.accounts.map((a) => `<tr><td>${esc(a.name)}${a.purpose ? `<div class="hint">${esc(a.purpose)}</div>` : ""}</td><td><span class="pill">${KIND[a.kind] || a.kind}</span></td>
          <td class="hint">${esc(where(a) || "")}${a.has_secret ? "" : ' <span style="color:var(--warn)">（没填密码）</span>'}</td>
          <td style="text-align:right;white-space:nowrap"><button class="btn" data-acct="${esc(a.name)}">修改…</button> <button class="btn danger" data-delacct="${esc(a.name)}">删除</button></td></tr>`).join("")}</table>`
        : `<p class="hint" style="margin:10px 0">还没有账号。</p>`}
      <p style="margin-top:10px"><button class="btn" data-acct="">＋ 新账号…</button></p></div>`;
  }
  $("#detailActions").innerHTML = actions;
  $("#detailBody").innerHTML = body;
  if (S.view.startsWith("task:") && S.tab === "runs") { const b = $(".detail-body"); if (b && S.follow) b.scrollTop = b.scrollHeight; }
}

function transcript(t) {
  if (!S.runId) {
    return `<div class="doc"><div class="meta">${t ? `${esc(t.schedule)}${t.next ? " · 下次 " + esc(t.next) : ""}` : ""}</div>
      <p class="hint">${t && S.runs.length ? "在左边选一次运行查看过程。" : "还没有运行过。"}</p></div>`;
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
  return `<div class="doc" style="padding-bottom:0;flex:0 0 auto"><div class="meta">${r ? `${esc(r.task)} · ${timeOf(r.start)} 开始 · ${dur(r)}` : ""}</div></div>
    <div class="transcript">${steps}${live ? `<div class="step live"><span class="time"></span><span class="k">●</span><span class="body"><span class="caret"></span></span></div>` : ""}</div>`;
}

function editTask(t) {
  const projects = S.projects.map((p) => `<label class="chk"><input type="checkbox" name="tp" value="${esc(p.id)}" ${t.projects.includes(p.id) || t.projects.includes(p.name) ? "checked" : ""}> ${esc(p.name)}</label>`).join("");
  return `<div class="doc">
    <div class="form">
      <label>名称</label><div class="val"><input id="tk-name" class="field" value="${esc(t.name)}"></div>
      <label>ID</label><div class="val"><code class="idtag">${esc(t.id)}</code><span class="hint">固定不变，改名不影响定时、运行记录和待确认单</span></div>
      <label>多久跑一次</label><div class="val"><input id="tk-sched" class="field" style="width:180px" value="${esc(t.schedule)}"><span class="hint" style="${t.schedule_error ? "color:var(--bad)" : ""}">${esc(t.schedule_error || "每 N 分钟 / 每 N 小时 / 每天 09:00 / 工作日 每天 18:30")}</span></div>
      <label>超时</label><div class="val"><input id="tk-timeout" class="field" style="width:80px" value="${t.timeout_min}"> 分钟</div>
      <label>模式</label><div class="val">${modeSeg("tk-mode", t.mode)}<span class="hint">${MODE_HINT}</span></div>
      <label>相关项目</label><div class="val" style="flex-wrap:wrap">${projects}<span class="hint">不选 = 全部</span></div>
    </div>
    <div class="tip"><b>任务内容也是一段提示词。</b>写清楚去哪里找新任务、做完怎么发布、报告发给谁。AI 会自己分流：不明确的直接回复对方补充；能重现的 bug 和清楚的需求直接做完上线，${S.ov?.accept_on ? "交到「待验收」" : "在原平台改成已完成，等人测试关闭"}；复杂、可能影响现有结构的先放「待确认」，等你确认了再做。</div>
    <textarea id="tk-body" class="editor">${esc(t.body)}</textarea>
    <p style="margin-top:12px"><button class="btn primary" data-act="savetask">保存</button> <button class="btn danger" data-act="deltask" style="margin-left:6px">删除任务</button></p></div>`;
}

const TPL = {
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

function openSheet() {
  const projects = S.projects.map((p) => `<label class="chk"><input type="checkbox" name="np" value="${esc(p.id)}"> ${esc(p.name)}</label>`).join("");
  document.body.insertAdjacentHTML("beforeend", `<div class="scrim" id="sheet"><div class="sheet" role="dialog" aria-label="新任务">
    <h2>新任务</h2>
    <div class="tpls" style="grid-template-columns:repeat(3,1fr)">
      <button class="tpl on" data-tpl="blank"><b>空白</b><span>自己写</span></button>
      <button class="tpl" data-tpl="issue"><b>处理 GitHub issue</b><span>自动修复发版</span></button>
      <button class="tpl" data-tpl="tb"><b>处理 TB 任务</b><span>自动修复发版</span></button>
    </div>
    <div class="form">
      <label>名称</label><div class="val"><input id="nt-name" class="field" placeholder="例如：处理积木报表 issue"></div>
      <label>多久跑一次</label><div class="val"><input id="nt-sched" class="field" style="width:180px" value="每天 09:00"><span class="hint">每 N 分钟 / 每 N 小时 / 每天 09:00</span></div>
      <label>模式</label><div class="val">${modeSeg("nt-mode", "confirm")}<span class="hint">${MODE_HINT}</span></div>
      <label>相关项目</label><div class="val" style="flex-wrap:wrap">${projects}<span class="hint">不选 = 全部</span></div>
    </div>
    <textarea id="nt-body" class="editor" style="min-height:180px" placeholder="用大白话写：去哪找新任务、做完怎么发布、通知谁。"></textarea>
    <div class="sheet-foot"><span id="nt-err" style="color:var(--bad);margin-right:auto"></span><button class="btn" data-act="sheet-cancel">取消</button><button class="btn primary" data-act="sheet-create">创建</button></div>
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
  const t = $("#ask"); const msg = t && t.value.trim(); if (!msg || S.asking) return;
  const file = S.sel, kind = S.view;
  S.asking = file; t.value = "";
  // 先把自己的话显示出来，不用等 AI
  const p = S.pending.find((x) => x.file === file);
  if (p) { const hh = new Date().toTimeString().slice(0, 5); p.body = (p.body.includes("\n## 讨论") ? p.body : p.body.trimEnd() + "\n\n## 讨论\n") + `\n\n**我**（${hh}）：${msg}\n`; }
  renderDetail(); const bb = $(".detail-body"); if (bb) bb.scrollTop = bb.scrollHeight;
  try { await call("discuss", { kind, file, message: msg }); toast("AI 回复了"); }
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
      const t = TPL[x.dataset.tpl]; $("#nt-name").value = t.name; $("#nt-sched").value = t.sched; $("#nt-body").value = t.body; return;
    }
    if ((x = el("[data-dec]"))) {
      const d = x.dataset.dec, note = $("#note")?.value || "";
      if (d === "不通过" && !note.trim()) { const n = $("#note"); n.classList.add("need"); n.placeholder = "先写一句哪里不对，再点「不通过」"; n.focus(); n.addEventListener("input", () => n.classList.remove("need"), { once: true }); return toast("写一句哪里不对，AI 才知道怎么改"); }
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
      toast(`已记录「${d}」${tasks.length ? "，已让「" + tasks.join("、") + "」接着处理" : ""}`);
      return refresh();
    }
    if (!(x = el("[data-act]"))) return;
    const a = x.dataset.act, t = task();
    if (a === "newtask") { S.projects = await call("list_projects"); return openSheet(); }
    if (a === "sheet-cancel") return closeSheet();
    if (a === "sheet-create") {
      const tk = { name: $("#nt-name").value.trim(), schedule: $("#nt-sched").value.trim(), enabled: true, timeout_min: 60, mode: $("#nt-mode").dataset.mode,
        projects: [...document.querySelectorAll("input[name=np]:checked")].map((i) => i.value), body: $("#nt-body").value };
      let nid; try { nid = await call("save_task", { task: { ...tk, id: "" } }); } catch (err) { $("#nt-err").textContent = err; return; }
      closeSheet(); await go("task:" + nid); S.tab = "edit"; renderDetail(); return toast(`已创建「${tk.name}」`);
    }
    if (a === "runnow") { const ok = await call("run_now", { id: t.id }); toast(ok ? "已开始，稍等几秒就能看到过程" : "已经在跑或在排队了"); setTimeout(async () => { await refresh(); if (S.runs[0]) openRun(S.runs[0].id); }, 1500); return; }
    if (a === "stop") { await stopAndPause(t?.id || S.ov?.current?.task_id); return; }
    if (a === "toggle") { await call("set_enabled", { id: t.id, enabled: !t.enabled }); toast(t.enabled ? "已暂停此任务" : "已恢复"); return refresh(); }
    if (a === "savetask") {
      const tk = { name: $("#tk-name").value.trim(), schedule: $("#tk-sched").value.trim(), enabled: t.enabled,
        timeout_min: Number($("#tk-timeout").value) || 60, mode: $("#tk-mode").dataset.mode,
        projects: [...document.querySelectorAll("input[name=tp]:checked")].map((i) => i.value), body: $("#tk-body").value };
      await call("save_task", { task: { ...tk, id: t.id } }); S.dirty = false; toast("已保存"); return refresh();
    }
    if (a === "deltask") { if (!confirm(`删除任务「${t.name}」？可在回收站恢复。`)) return; await call("delete_item", { kind: "task", id: t.id }); toast("已删除，可在回收站恢复"); return go("confirm"); }
    if (a === "ask") return ask();
    if (a === "restore") {
      const x = S.trash.find((i) => i.id === S.sel);
      try { await call("restore_trash", { id: S.sel }); } catch (er) { return toast(String(er)); }
      toast(`已恢复「${x.name}」`); S.sel = null; S.projects = await call("list_projects"); return refresh();
    }
    if (a === "purge") { const x = S.trash.find((i) => i.id === S.sel); if (!confirm(`彻底删除「${x.name}」？删了就找不回来了。`)) return; await call("purge_trash", { id: S.sel }); S.sel = null; toast("已彻底删除"); return refresh(); }
    if (a === "purgeall") { if (!confirm(`清空回收站（${S.trash.length} 个）？删了就找不回来了。`)) return; await call("purge_trash", { id: "" }); S.sel = null; toast("回收站已清空"); return refresh(); }
    if (a === "newproj") { S.sel = "__new"; S.dirty = false; renderList(); return renderDetail(); }
    if (a === "saveproj") {
      const name = $("#pj-name").value.trim();
      const pid = await call("save_project", { id: S.sel === "__new" ? null : S.sel, name, body: $("#pj-body").value });
      S.dirty = false; S.sel = pid; S.projects = await call("list_projects"); toast("已保存"); return render();
    }
    if (a === "delproj") { const pn = S.projects.find((x) => x.id === S.sel)?.name; if (!confirm(`删除项目「${pn}」？可在回收站恢复。`)) return; await call("delete_item", { kind: "project", id: S.sel }); toast("已删除，可在回收站恢复"); S.sel = null; S.projects = await call("list_projects"); return render(); }
    if (a === "pickroot") {
      const dir = await T.dialog.open({ directory: true, title: "选择工作区文件夹" });
      if (dir) { await call("set_root", { path: dir }); toast("已切换工作区"); return go("confirm"); }
    }
  } catch (err) { fail(err); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[tabindex]")) e.target.click(); if (e.key === "Escape") closeSheet(); });
document.addEventListener("change", async (e) => { if (e.target.id !== "acceptOn") return; await call("set_accept", { on: e.target.checked }); toast(e.target.checked ? "已打开人工验收" : "已关闭人工验收，改在原平台验收"); await refresh(); renderDetail(); });
$("#auto").addEventListener("change", async (e) => { await call("set_paused", { paused: !e.target.checked }); toast(e.target.checked ? "自动运行已打开" : "自动运行已暂停"); refresh(); });

go("confirm");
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
    const t = S.tasks.find((x) => "task:" + x.id === nav.dataset.view);
    if (!t) return;
    const running = S.ov?.current?.task_id === t.id;
    items = [
      running ? ["停止并暂停", () => stopAndPause(t.id)] : ["立即执行", () => call("run_now", { id: t.id }).then((ok) => toast(ok ? "已开始" : "已经在跑或在排队了"))],
      [t.enabled ? "暂停此任务" : "恢复此任务", () => call("set_enabled", { id: t.id, enabled: !t.enabled }).then(() => { toast(t.enabled ? "已暂停" : "已恢复"); refresh(); })],
      ["编辑任务内容", async () => { await go("task:" + t.id); S.tab = "edit"; S.projects = await call("list_projects"); renderDetail(); }],
      null,
      ["删除任务…", async () => { if (confirm(`删除任务「${t.name}」？可在回收站恢复。`)) { await call("delete_item", { kind: "task", id: t.id }); toast("已删除，可在回收站恢复"); go("confirm"); } }, "danger"],
    ];
  } else if (run && S.ov?.current?.id === Number(run.dataset.run)) {
    items = [["停止并暂停", () => stopAndPause(S.ov.current.task)]];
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
  toast("已停止并暂停，要继续点「恢复此任务」");
  refresh();
}

// 账号编辑面板
const ACCT_FIELDS = {
  git: [["url", "地址", "https://github.com 或 http://code.guojusoft.com"], ["user", "用户名", ""]],
  svn: [["url", "仓库地址", "svn://10.0.0.5/repo"], ["user", "用户名", ""]],
  ssh: [["host", "主机", "43.x.x.x"], ["port", "端口", "22"], ["user", "用户", "root"]],
  apikey: [["var", "变量名", "GEMINI_API_KEY"]],
  custom: [],
};
const SECRET_LABEL = { git: "令牌或密码", svn: "密码", ssh: "密码或私钥（整段粘贴）", apikey: "值", custom: "每行一个：变量名=值" };
function acctSheet(a) {
  const isNew = !a;
  a = a || { name: "", kind: "apikey", purpose: "", fields: {}, has_secret: false };
  const kinds = [["git", "Git"], ["svn", "SVN"], ["ssh", "SSH 服务器"], ["apikey", "API Key"], ["custom", "自定义"]];
  const fields = (k) => ACCT_FIELDS[k].map(([f, l, ph]) => `<label>${l}</label><div class="val"><input class="field" data-f="${f}" placeholder="${esc(ph)}" value="${esc(a.fields[f] || "")}"></div>`).join("");
  const secret = (k) => {
    const multi = k === "ssh" || k === "custom";
    const ph = a.has_secret ? "已保存，不改就留空" : "";
    return `<label>${SECRET_LABEL[k]}</label><div class="val">${multi ? `<textarea id="ac-secret" class="field" style="height:90px;padding:6px 9px;font-family:ui-monospace,Menlo,monospace" placeholder="${ph}"></textarea>` : `<input id="ac-secret" type="password" class="field" placeholder="${ph}">`}</div>`;
  };
  document.body.insertAdjacentHTML("beforeend", `<div class="scrim" id="sheet"><div class="sheet" role="dialog" aria-label="账号">
    <h2>${isNew ? "新账号" : "修改账号"}</h2>
    <div class="seg" id="ac-kind">${kinds.map(([k, l]) => `<button class="${a.kind === k ? "on" : ""}" data-kind="${k}">${l}</button>`).join("")}</div>
    <div class="form" id="ac-form"></div>
    <div class="sheet-foot"><span id="ac-err" style="color:var(--bad);margin-right:auto"></span><button class="btn" data-act="sheet-cancel">取消</button><button class="btn primary" id="ac-save">保存</button></div>
  </div></div>`);
  let kind = a.kind;
  const draw = () => {
    $("#ac-form").innerHTML = `<label>名字</label><div class="val"><input id="ac-name" class="field" value="${esc(a.name)}" placeholder="例如 公司 GitLab"></div>
      ${fields(kind)}${secret(kind)}
      <label>用途</label><div class="val"><input id="ac-purpose" class="field" value="${esc(a.purpose)}" placeholder="例如 积木报表内部源码（会告诉 AI）"></div>`;
  };
  draw();
  $("#ac-kind").onclick = (e) => { const b = e.target.closest("[data-kind]"); if (!b) return; a.name = $("#ac-name").value; a.purpose = $("#ac-purpose").value; kind = b.dataset.kind; document.querySelectorAll("#ac-kind button").forEach((x) => x.classList.toggle("on", x === b)); draw(); };
  $("#ac-save").onclick = async () => {
    const f = {}; document.querySelectorAll("#ac-form [data-f]").forEach((i) => { f[i.dataset.f] = i.value.trim(); });
    const account = { name: $("#ac-name").value.trim(), kind, purpose: $("#ac-purpose").value.trim(), fields: f, secret: $("#ac-secret").value, has_secret: false };
    try { await call("save_account", { account, oldName: isNew ? null : a.name }); } catch (err) { $("#ac-err").textContent = err; return; }
    closeSheet(); S.accounts = await call("list_accounts"); renderDetail(); toast("已保存");
  };
  $("#ac-name").focus();
}
document.addEventListener("click", async (e) => {
  const x = e.target.closest("[data-acct]"), d = e.target.closest("[data-delacct]");
  if (x) acctSheet(S.accounts.find((a) => a.name === x.dataset.acct));
  if (d && confirm(`删除账号「${d.dataset.delacct}」？`)) { await call("delete_account", { name: d.dataset.delacct }).catch(fail); S.accounts = await call("list_accounts"); renderDetail(); toast("已删除"); }
});

// 新版本提醒：启动 10 秒后、之后每 12 小时读一次官网的 latest.json（固定地址，不带任何用户信息），有新版就在左下角提示，点了打开下载页
const UPDATE_URL = "https://prompt2app.dev/apps/100bot/latest.json";
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function checkUpdate() {
  try {
    const cur = await T.app.getVersion();
    const l = await (await fetch(UPDATE_URL, { cache: "no-store" })).json();
    const el = $("#upd");
    if (!l.version || !newer(l.version, cur)) { el.hidden = true; return; }
    const notes = (l.notes?.zh || []).slice(0, 5);
    el.innerHTML = `<b>有新版本 ${esc(l.version)}</b><small>当前 ${esc(cur)} · 点这里下载</small>`;
    el.title = notes.length ? "更新内容：\n- " + notes.join("\n- ") : "";
    el.dataset.open = l.page?.zh || "https://prompt2app.dev/apps/100bot/";
    el.hidden = false;
  } catch (_) { /* 没网或官网打不开就下次再查 */ }
}
setTimeout(checkUpdate, 10000);
setInterval(checkUpdate, 12 * 3600 * 1000);
