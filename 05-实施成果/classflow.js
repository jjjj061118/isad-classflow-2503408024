/* ===========================================================
   ClassFlow · 《信息系统分析与设计》课堂悬浮条
   功能：名单导入 / 考勤状态标记 / 选课名单.json 生成 · 弹幕 · 练习入口
   依赖：无（原生 JS）；样式见 style.css 末尾 ClassFlow 段
   =========================================================== */
(function(){
  "use strict";

  var STORE_KEY  = "isad_classflow_roster_v1";
  var SESSION_KEY = "isad_classflow_prompted_v1";
  var ROSTER_URL = "../%E9%80%89%E8%AF%BE%E5%90%8D%E5%8D%95.json";
  var REPO_FILE = "选课名单.json";
  var XLSX_LIB = "../vendor/xlsx.full.min.js";
  var DB_NAME = "isad-classflow";
  var GH_API = "https://api.github.com/repos/DSDH-Python/ISAD";
  var GH_BRANCH = "main";
  var GH_TOKEN_KEY = "isad_classflow_github_token_v1";
  var STATUS = ["正常", "请假", "缺勤", "迟到", "早退", "其他"];
  var STATUS_CODE = {"正常":"normal", "请假":"leave", "缺勤":"absent", "迟到":"late", "早退":"early", "其他":"other"};
  var SEEDS = [
    "欢迎来到《信息系统分析与设计》课堂",
    "ClassFlow 弹幕已开启，请文明发言",
    "有疑问可以课后在课程仓库提 Issue",
    "第 1—9 章实验共用同一项目主线",
    "记得保存学习进度与练习证据"
  ];

  var state = {
    roster: {课程:"信息系统分析与设计", 更新时间:"", 学生:[]},
    modal: null,
    lastFocus: null,
    toastTimer: null,
    danmakuOn: false,
    danmakuTimer: null,
    rosterView: {filter:"全部", keyword:""},
    xlsxPromise: null,
    githubToken: "",
    preview: null,   /* A1 新增：保存当前解析结果与强制导入开关，列映射变更时实时重校验 */
    live: {dmStop:null, qStop:null, lastDm:0, lastQ:0, currentQ:0, dmList:[], questionMeta:{}},
    stats: {csv:"", filename:""}  /* A4 新增：当前统计面板对应的 CSV 文本与下载文件名 */
  };

  function cloud(){ return window.ClassFlowCloud || null; }

  /* ---------------- 通用工具 ---------------- */
  function esc(v){
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function byId(id){ return document.getElementById(id); }
  function baseHref(){
    try { return decodeURIComponent(location.pathname).indexOf("html教材") > -1 ? "" : "../html教材/"; }
    catch(e){ return ""; }
  }
  function isHomepage(){
    return /index\.html$/.test(location.pathname) && decodeURIComponentSafe(location.pathname).indexOf("html教材") > -1;
  }
  function decodeURIComponentSafe(s){
    try { return decodeURIComponent(s); } catch(e){ return s; }
  }
  function toast(msg, type){
    var t = byId("cfToast");
    if(!t){
      t = document.createElement("div");
      t.id = "cfToast";
      t.className = "cf-toast";
      t.setAttribute("role", "status");
      t.setAttribute("aria-live", "polite");
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = "cf-toast show" + (type ? " " + type : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function(){ t.className = "cf-toast"; }, 3200);
  }

  /* ---------------- 名单解析 ---------------- */
  function detectDelimiter(line){
    var s = String(line || "");
    var tabs = (s.match(/\t/g) || []).length;
    var commas = (s.match(/,/g) || []).length;
    var cn = (s.match(/，/g) || []).length;
    var semi = (s.match(/;/g) || []).length;
    var best = null, max = 0;
    if(tabs > max){ best = "\t"; max = tabs; }
    if(commas > max){ best = ","; max = commas; }
    if(cn > max){ best = "，"; max = cn; }
    if(semi > max){ best = ";"; max = semi; }
    return best;
  }
  function parseCsvLine(line){
    var out = [], cur = "", quoted = false;
    for(var i = 0; i < line.length; i++){
      var c = line.charAt(i);
      if(c === '"'){
        if(quoted && line.charAt(i + 1) === '"'){ cur += '"'; i++; }
        else quoted = !quoted;
      }else if(c === "," && !quoted){
        out.push(cur.trim()); cur = "";
      }else cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function splitLine(line, delim){
    if(delim === null) return line.trim().split(/\s{2,}/).map(trim);
    if(delim === ",") return parseCsvLine(line);
    return line.split(delim).map(trim);
  }
  function pick(o, keys){
    for(var i = 0; i < keys.length; i++){
      var v = o[keys[i]];
      if(v !== undefined && v !== null && v !== "") return v;
    }
    return "";
  }
  function normalizeData(data){
    var arr = Array.isArray(data) ? data : ((data && (data.学生 || data.students || data.data)) || []);
    if(!Array.isArray(arr)) return [];
    return arr.map(function(o){
      return {
        序号: pick(o, ["序号", "no", "NO", "index", "order"]),
        学号: pick(o, ["学号", "studentId", "student_id", "sid", "id", "ID"]),
        姓名: pick(o, ["姓名", "name", "Name"]),
        专业: pick(o, ["专业", "major", "Major", "院系"]),
        状态: pick(o, ["状态", "status", "statusText"]),
        备注: pick(o, ["备注", "note", "remark"])
      };
    });
  }
  function parseRosterText(text){
    var t = String(text || "").trim();
    if(!t) return {header:[], rows:[], hasHeader:false};
    if(t.charAt(0) === "[" || t.charAt(0) === "{"){
      var data;
      try { data = JSON.parse(t); }
      catch(e){ throw new Error("JSON 解析失败：" + e.message); }
      var arr = normalizeData(data);
      if(!arr.length) throw new Error("JSON 中没有读到学生记录");
      var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
      return {
        header: keys,
        rows: arr.map(function(s){ return keys.map(function(k){ return s[k] || ""; }); }),
        hasHeader: true,
        json: true,
        headerOffset: 0   /* A1 新增：JSON 数据行不对应物理行，行号统一按数据行 #N 显示 */
      };
    }
    var lines = t.split(/\r?\n/).filter(function(l){ return l.trim(); });
    var delim = detectDelimiter(lines[0]);
    var matrix = lines.map(function(l){ return splitLine(l, delim); });
    var width = 0;
    matrix.forEach(function(r){ if(r.length > width) width = r.length; });
    if(width > 12) width = 12;
    matrix.forEach(function(r){ while(r.length < width) r.push(""); });
    var hasHeader = matrix[0].some(function(c){
      return /学号|姓名|专业|序号|student|name|major|^id$|^no\.?$/i.test(trim(c));
    });
    var header = hasHeader ? matrix[0].slice(0, width) : [];
    if(!hasHeader){ for(var i = 0; i < width; i++) header.push("第" + (i + 1) + "列"); }
    var rows = hasHeader ? matrix.slice(1) : matrix;
    return {
      header:header, rows:rows, hasHeader:hasHeader, delimiter:delim,
      /* A1 新增：表头占 1 行时的物理行偏移（不含被过滤的空行）；行号口径见 D4 §4.3.2 */
      headerOffset: hasHeader ? 1 : 0
    };
  }
  function guessMapping(parsed){
    var g = {};
    var patterns = {
      学号: /学号|student\s*id|^id$|^sno$|^no\./i,
      姓名: /姓名|名字|^name$/i,
      专业: /专业|major|院系/i,
      状态: /状态|考勤|status/i,
      备注: /备注|说明|note|remark/i,
      序号: /序号|^no\.?$|编号|index|序/i
    };
    ["学号", "姓名", "专业", "状态", "备注", "序号"].forEach(function(k){
      for(var i = 0; i < parsed.header.length; i++){
        if(g[k] === undefined && patterns[k].test(trim(parsed.header[i]))) g[k] = i;
      }
    });
    if(!parsed.hasHeader){
      if(parsed.header.length >= 4){ g.序号 = 0; g.学号 = 1; g.姓名 = 2; g.专业 = 3; }
      else if(parsed.header.length === 3){ g.学号 = 0; g.姓名 = 1; g.专业 = 2; }
      else if(parsed.header.length === 2){ g.学号 = 0; g.姓名 = 1; }
    }
    return g;
  }

  /* ---------------- 存取与 JSON ---------------- */
  function loadLocal(){
    try {
      var raw = localStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      return data && Array.isArray(data.学生) ? data : null;
    } catch(e){ return null; }
  }
  function saveLocal(){
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.roster));
      return true;
    } catch(e){
      toast("本机存储不可用，状态可能无法保留", "warn");
      return false;
    }
  }
  function hasRoster(){ return state.roster.学生.length > 0; }
  function rosterJson(){
    return JSON.stringify({
      课程: state.roster.课程 || "信息系统分析与设计",
      更新时间: state.roster.更新时间 || "",
      学生: state.roster.学生.map(function(s){
        return {
          序号: Number(s.序号) || 0,
          学号: String(s.学号 || ""),
          姓名: String(s.姓名 || ""),
          专业: String(s.专业 || ""),
          状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          备注: String(s.备注 || "")
        };
      })
    }, null, 2);
  }
  function downloadJson(text){
    try {
      var blob = new Blob([text], {type:"application/json;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "选课名单.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch(e){ return false; }
  }
  /* ---- 导出到仓库：绑定目录后可一键写入 ---- */
  function openDb(){
    return new Promise(function(resolve, reject){
      if(!window.indexedDB){ reject(new Error("浏览器不支持目录记忆")); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function(){ req.result.createObjectStore("settings"); };
      req.onsuccess = function(){ resolve(req.result); };
      req.onerror = function(){ reject(req.error || new Error("数据库打开失败")); };
    });
  }
  function getRepoHandle(){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var req = db.transaction("settings", "readonly").objectStore("settings").get("repoDir");
        req.onsuccess = function(){ resolve(req.result || null); };
        req.onerror = function(){ reject(req.error); };
      });
    }).catch(function(){ return null; });
  }
  function setRepoHandle(handle){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var tx = db.transaction("settings", "readwrite");
        tx.objectStore("settings").put(handle, "repoDir");
        tx.oncomplete = function(){ resolve(true); };
        tx.onerror = function(){ reject(tx.error); };
      });
    }).catch(function(){ return false; });
  }
  function canWrite(handle){
    if(!handle || !handle.queryPermission) return Promise.resolve(false);
    return handle.queryPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function askWrite(handle){
    if(!handle || !handle.requestPermission) return Promise.resolve(false);
    return handle.requestPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function writeToDir(handle, text){
    return handle.getFileHandle(REPO_FILE, {create:true})
      .then(function(fh){ return fh.createWritable(); })
      .then(function(w){ return w.write(text).then(function(){ return w.close(); }); });
  }
  function updateRepoState(){
    var el = byId("cfRepoState");
    if(!el) return;
    if(!window.showDirectoryPicker){ el.textContent = "本地目录：当前浏览器不支持直接写入，可使用下载方式。"; return; }
    getRepoHandle().then(function(h){
      if(!h){ el.textContent = "本地目录：尚未绑定，点「写入本地目录」时选择 ISAD 仓库根目录。"; return; }
      canWrite(h).then(function(ok){
        el.textContent = ok ? "本地目录：已绑定，可一键写入 " + REPO_FILE + "。" : "本地目录：已绑定，写入时会请求重新授权。";
      });
    });
  }
  function saveToRepo(forcePick){
    var text = rosterJson();
    if(!hasRoster()){ openImport(); return; }
    if(!window.showDirectoryPicker){
      downloadJson(text);
      toast("当前浏览器不支持直接写入目录，已下载 " + REPO_FILE);
      return;
    }
    getRepoHandle().then(function(handle){
      if(forcePick || !handle) return null;
      return canWrite(handle).then(function(ok){
        if(ok) return handle;
        return askWrite(handle).then(function(ok2){ return ok2 ? handle : null; });
      });
    }).then(function(handle){
      if(handle) return handle;
      return window.showDirectoryPicker({id:"isad-repo", mode:"readwrite"}).then(function(picked){
        return setRepoHandle(picked).then(function(){ return picked; });
      });
    }).then(function(handle){
      if(!handle) return;
      return writeToDir(handle, text).then(function(){
        toast("已写入仓库目录：" + REPO_FILE);
        updateRepoState();
      });
    }).catch(function(e){
      if(e && e.name === "AbortError"){ toast("已取消导出", "warn"); return; }
      downloadJson(text);
      toast("直接写入失败，已改为下载 JSON", "warn");
    });
  }
  function loadXlsxLib(){
    if(window.XLSX) return Promise.resolve(window.XLSX);
    if(state.xlsxPromise) return state.xlsxPromise;
    state.xlsxPromise = new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = XLSX_LIB;
      s.onload = function(){ window.XLSX ? resolve(window.XLSX) : reject(new Error("解析库未就绪")); };
      s.onerror = function(){ state.xlsxPromise = null; reject(new Error("解析库加载失败")); };
      document.head.appendChild(s);
    });
    return state.xlsxPromise;
  }
  function loadFromRepo(silent){
    return fetch(ROSTER_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function(data){
        var arr = normalizeData(data);
        if(!arr.length) throw new Error("仓库名单为空");
        state.roster.学生 = arr.map(function(s, i){
          return {
            序号: s.序号 || (i + 1),
            学号: trim(s.学号),
            姓名: trim(s.姓名),
            专业: trim(s.专业),
            状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
            备注: trim(s.备注)
          };
        });
        state.roster.更新时间 = (data && data.更新时间) || new Date().toLocaleString("zh-CN");
        saveLocal();
        refreshRosterRows();
        if(!silent) toast("已从仓库载入 " + arr.length + " 人");
        return arr.length;
      })
      .catch(function(e){
        if(!silent) toast("读取仓库名单失败：" + e.message, "warn");
        throw e;
      });
  }

  /* ---------------- 上传到线上仓库（GitHub Contents API） ---------------- */
  function toBase64(str){
    if(window.TextEncoder){
      var bytes = new TextEncoder().encode(str), bin = "";
      for(var i = 0; i < bytes.length; i += 0x8000){
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(str)));
  }
  function ghHeaders(token){
    return {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    };
  }
  function ghPath(){ return encodeURIComponent(REPO_FILE); }
  function getOnlineSha(token){
    return fetch(GH_API + "/contents/" + ghPath() + "?ref=" + GH_BRANCH, {headers:ghHeaders(token)})
      .then(function(r){
        if(r.status === 200) return r.json().then(function(j){ return j.sha || null; });
        if(r.status === 404) return null;
        if(r.status === 401) throw new Error("令牌无效或已过期");
        if(r.status === 403) throw new Error("没有访问权限或请求过于频繁");
        throw new Error("HTTP " + r.status);
      });
  }
  function putOnline(token, text, sha){
    var payload = {message:"ClassFlow: 更新选课名单", content:toBase64(text), branch:GH_BRANCH};
    if(sha) payload.sha = sha;
    return fetch(GH_API + "/contents/" + ghPath(), {
      method:"PUT", headers:ghHeaders(token), body:JSON.stringify(payload)
    }).then(function(r){
      return r.json().then(function(j){
        var failed = (typeof r.status === "number") ? (r.status >= 400) : !r.ok;
        if(failed) throw new Error(j.message || ("HTTP " + (r.status || "")));
        return j;
      });
    });
  }
  function getToken(){
    if(state.githubToken) return state.githubToken;
    try { return sessionStorage.getItem(GH_TOKEN_KEY) || ""; } catch(e){ return ""; }
  }
  function openUploadModal(){
    var token = getToken();
    var body =
      '<p class="cf-sub">将当前名单直接提交到线上仓库 <code>DSDH-Python/ISAD</code> → <code>' + REPO_FILE + '</code>（<code>' + GH_BRANCH + '</code> 分支）。</p>' +
      '<label class="cf-field"><span>GitHub Personal Access Token</span>' +
        '<input type="password" id="cfToken" autocomplete="off" spellcheck="false" placeholder="ghp_… 或 github_pat_…" value="' + esc(token) + '">' +
      '</label>' +
      '<label class="cf-check"><input type="checkbox" id="cfRememberToken"' + (token ? " checked" : "") + '> 本次会话记住令牌（只存于浏览器会话，不写入本地文件）</label>' +
      '<p class="cf-sub">令牌需对该仓库有 Contents 写权限：经典 token 勾选 <code>repo</code>；fine-grained token 授予该仓库 <code>Contents: write</code>。' +
        '<a href="https://github.com/settings/tokens/new?scopes=repo&description=ISAD%20ClassFlow" target="_blank" rel="noopener noreferrer">创建令牌 →</a></p>' +
      '<p class="cf-sub" id="cfUploadStatus">令牌只用于调用 GitHub API，不会随名单内容上传。</p>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="doUpload">上传并提交</button>';
    openModal("上传到线上仓库", body, foot);
  }
  function performUpload(){
    var input = byId("cfToken");
    var token = input ? input.value.trim() : "";
    if(!token){ toast("请输入 GitHub 令牌", "warn"); return; }
    state.githubToken = token;
    try {
      if(byId("cfRememberToken").checked) sessionStorage.setItem(GH_TOKEN_KEY, token);
      else sessionStorage.removeItem(GH_TOKEN_KEY);
    } catch(e){}
    var status = byId("cfUploadStatus");
    status.textContent = "正在检查线上文件…";
    var text = rosterJson();
    getOnlineSha(token).then(function(sha){
      status.textContent = "正在提交到 GitHub…";
      return putOnline(token, text, sha);
    }).then(function(res){
      var url = res.html_url || ("https://github.com/DSDH-Python/ISAD/blob/" + GH_BRANCH + "/" + ghPath());
      status.innerHTML = '✓ 已上传并提交 · <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">查看线上文件 →</a>';
      status.className = "cf-sub cf-ok-inline";
      toast("已上传到线上仓库");
    }).catch(function(e){
      var msg = (e && e.message) || "未知错误";
      if(msg.indexOf("fetch") > -1 || msg.indexOf("Failed") > -1) msg = "网络请求失败，请检查网络后重试";
      status.textContent = "上传失败：" + msg;
      status.className = "cf-sub";
      toast("上传失败：" + msg, "warn");
    });
  }

  /* ---------------- 悬浮条 ---------------- */
  function initDock(){
    if(byId("cfDock")) return;
    var dock = document.createElement("aside");
    dock.id = "cfDock";
    dock.className = "cf-dock";
    dock.setAttribute("aria-label", "ClassFlow 课堂工具");
    dock.innerHTML =
      '<div class="cf-tools" id="cfTools" hidden>' +
        '<button type="button" class="cf-tool" data-cf="roster"><span class="cf-ico">名</span><span>名单</span></button>' +
        '<button type="button" class="cf-tool" data-cf="live"><span class="cf-ico">互</span><span>互动</span></button>' +
        '<button type="button" class="cf-tool" data-cf="danmaku" aria-pressed="false"><span class="cf-ico">弹</span><span>弹幕</span></button>' +
        '<button type="button" class="cf-tool" data-cf="practice"><span class="cf-ico">练</span><span>练习</span></button>' +
        '<button type="button" class="cf-tool" data-cf="export" title="上传到线上仓库（GitHub）"><span class="cf-ico">云</span><span>上传</span></button>' +
      '</div>' +
      '<button type="button" class="cf-toggle" id="cfToggle" aria-expanded="false" aria-controls="cfTools" aria-label="展开 ClassFlow 课堂工具">' +
        '<span class="cf-mark">CF</span><span class="cf-name">ClassFlow</span><span class="cf-arrow" aria-hidden="true">›</span>' +
      '</button>';
    document.body.appendChild(dock);

    byId("cfToggle").addEventListener("click", function(){
      var tools = byId("cfTools");
      var open = tools.hidden;
      tools.hidden = !open;
      dock.classList.toggle("open", open);
      this.setAttribute("aria-expanded", String(open));
      this.setAttribute("aria-label", (open ? "收起" : "展开") + " ClassFlow 课堂工具");
      if(open && !hasRoster() && isHomepage()){
        var prompted = false;
        try { prompted = sessionStorage.getItem(SESSION_KEY) === "1"; } catch(e){}
        if(!prompted){
          try { sessionStorage.setItem(SESSION_KEY, "1"); } catch(e){}
          openImport();
        }
      }
    });

    dock.addEventListener("click", function(e){
      var btn = e.target.closest ? e.target.closest(".cf-tool") : null;
      if(!btn) return;
      var action = btn.getAttribute("data-cf");
      if(action === "roster"){ hasRoster() ? openRoster() : openImport(); }
      else if(action === "live") openLiveEntry();
      else if(action === "danmaku") toggleDanmaku(btn);
      else if(action === "practice") openPractice();
      else if(action === "export") openUploadModal();
    });
  }

  /* ---------------- 弹窗 ---------------- */
  function ensureModal(){
    if(state.modal) return state.modal;
    var m = document.createElement("div");
    m.className = "cf-modal";
    m.id = "cfModal";
    m.hidden = true;
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "cfModalTitle");
    m.innerHTML =
      '<div class="cf-modal-card">' +
        '<header class="cf-modal-head"><h3 class="cf-modal-title" id="cfModalTitle"></h3>' +
        '<button type="button" class="cf-modal-close" data-cf-modal="close" aria-label="关闭弹窗">×</button></header>' +
        '<div class="cf-modal-body"></div><footer class="cf-modal-foot"></footer>' +
      '</div>';
    document.body.appendChild(m);
    state.modal = m;
    m.addEventListener("click", function(e){
      if(e.target === m) closeModal();
    });
    m.querySelector(".cf-modal-close").addEventListener("click", closeModal);
    document.addEventListener("keydown", function(e){
      if(!state.modal || state.modal.hidden) return;
      if(e.key === "Escape"){ closeModal(); return; }
      if(e.key !== "Tab") return;
      var f = state.modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]');
      if(!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    });
    return m;
  }
  function wireFoot(){
    var foot = state.modal.querySelector(".cf-modal-foot");
    function handle(e){
      var b = e.target.closest ? e.target.closest("[data-cf-modal]") : null;
      if(!b) return;
      var a = b.getAttribute("data-cf-modal");
      if(a === "close") closeModal();
      else if(a === "liveEnter") enterLive();
      else if(a === "liveSwitch"){ cloud().clearIdentity(); stopLiveSync(); closeModal(); openLiveEntry(); }
      else if(a === "livePublish"){
        var stem = byId("cfQStem"), opts = byId("cfQOpts"), ans = byId("cfQAnswer");
        if(!stem || !stem.value.trim()){ toast("请输入题干", "warn"); return; }
        var list = opts.value.split(/\r?\n/).map(function(x){ return x.trim(); }).filter(Boolean);
        if(list.length < 2){ toast("至少填写两个选项", "warn"); return; }
        cloud().publishQuestion({stem:stem.value, options:list, answer_index:ans.value}).then(function(){
          toast("题目已发布给学生端"); stem.value = ""; opts.value = ""; refreshTeacherList();
        }).catch(function(err){ toast(err.message, "warn"); });
      }
      else if(a === "liveSend") sendLive();
      else if(a === "liveBack") openTeacherPanel(liveIdentity());
      else if(a === "exportStats"){
        /* A4 / API-N4：导出当前题目统计 CSV（7 列聚合，不含个人标识） */
        var ok = exportStatsCsv(state.stats.csv, state.stats.filename);
        toast(ok ? "已导出 " + state.stats.filename : "导出失败，请重试", ok ? "" : "warn");
      }
      else if(a === "save") openUploadModal();
      else if(a === "doUpload") performUpload();
      else if(a === "localSave") saveToRepo();
      else if(a === "download"){ downloadJson(rosterJson()); toast("已下载 选课名单.json"); }
      else if(a === "roster") openRoster();
      else if(a === "import") openImport();
      else if(a === "reload") loadFromRepo(false).catch(function(){});
      else if(a === "rebind") saveToRepo(true);  /* 本地目录备用路径 */
      else if(a === "send"){
        var input = byId("cfDanmakuText");
        if(input && input.value.trim()){ shoot(input.value.trim()); input.value = ""; input.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
      else if(a === "stop"){
        var dockBtn = document.querySelector('#cfDock [data-cf="danmaku"]');
        closeModal();
        toggleDanmaku(dockBtn);
      }
      else if(a === "clear"){
        if(confirm("确定清空本机名单吗？仓库中的 JSON 文件不会被删除。")){
          state.roster.学生 = [];
          state.roster.更新时间 = "";
          saveLocal();
          closeModal();
          toast("名单已清空");
        }
      }
    }
    foot.onclick = handle;
    var mb = state.modal.querySelector(".cf-modal-body");
    if(mb) mb.addEventListener("click", handle);
  }
  function openModal(title, bodyHtml, footHtml){
    var m = ensureModal();
    state.lastFocus = document.activeElement;
    m.querySelector(".cf-modal-title").textContent = title;
    var oldBody = m.querySelector(".cf-modal-body");
    var freshBody = oldBody.cloneNode(false);
    oldBody.parentNode.replaceChild(freshBody, oldBody);
    freshBody.innerHTML = bodyHtml;
    m.querySelector(".cf-modal-foot").innerHTML = footHtml || "";
    m.hidden = false;
    document.body.classList.add("cf-lock");
    wireFoot();
    var f = m.querySelector(".cf-modal-body button, .cf-modal-body input, .cf-modal-body textarea, .cf-modal-body select");
    if(f) f.focus();
    return m;
  }
  function closeModal(){
    if(!state.modal || state.modal.hidden) return;
    state.modal.hidden = true;
    document.body.classList.remove("cf-lock");
    if(state.lastFocus && typeof state.lastFocus.focus === "function") state.lastFocus.focus();
    state.lastFocus = null;
  }

  /* ---------------- 导入名单 ---------------- */
  function openImport(){
    var body =
      '<p class="cf-sub">支持 Excel 复制粘贴（制表符分隔）、<b>.xls / .xlsx</b> 工作簿、CSV / TSV / TXT / JSON 文件；首行可以是表头。导入后生成 <code>选课名单.json</code>。</p>' +
      '<label class="cf-field"><span>粘贴名单</span><textarea id="cfInput" rows="8" spellcheck="false" placeholder="序号,学号,姓名,专业&#10;1,2503408001,张三,信息资源管理&#10;2,2503408002,李四,图书馆学"></textarea></label>' +
      '<label class="cf-field"><span>或选择文件（.xls / .xlsx / .csv / .tsv / .txt / .json）</span><input type="file" id="cfFile" accept=".xls,.xlsx,.csv,.tsv,.txt,.json,text/csv,application/json,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>' +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<div id="cfPreview" class="cf-preview" hidden></div>';
    var foot =
      '<label class="cf-check"><input type="radio" name="cfMode" value="replace" checked> 替换现有名单</label>' +
      '<label class="cf-check"><input type="radio" name="cfMode" value="append"' + (hasRoster() ? "" : " disabled") + '> 追加到现有名单</label>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" id="cfParse">解析并预览</button>';
    var m = openModal("导入选课名单", body, foot);
    updateRepoState();

    byId("cfFile").addEventListener("change", function(e){
      var file = e.target.files && e.target.files[0];
      if(!file) return;
      var name = file.name.toLowerCase();
      var reader = new FileReader();
      if(/\.(xls|xlsx)$/.test(name)){
        reader.onload = function(){
          loadXlsxLib().then(function(XLSX){
            var wb = XLSX.read(new Uint8Array(reader.result), {type:"array"});
            var sheet = wb.SheetNames[0];
            if(!sheet) throw new Error("工作簿中没有工作表");
            var csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheet], {blankrows:false});
            byId("cfInput").value = csv;
            toast("已读取工作表“" + sheet + "”，请点击“解析并预览”");
          }).catch(function(err){
            toast("Excel 读取失败：" + err.message + "；可另存为 CSV 后导入", "warn");
          });
        };
        reader.onerror = function(){ toast("文件读取失败", "warn"); };
        reader.readAsArrayBuffer(file);
        return;
      }
      reader.onload = function(){ byId("cfInput").value = String(reader.result || ""); toast("文件已读入，请点击“解析并预览”"); };
      reader.onerror = function(){ toast("文件读取失败", "warn"); };
      reader.readAsText(file, "UTF-8");
    });
    byId("cfParse").addEventListener("click", function(){
      var text = byId("cfInput").value;
      if(!text.trim()){ toast("请先粘贴名单或选择文件", "warn"); return; }
      var parsed;
      try { parsed = parseRosterText(text); }
      catch(err){ toast(err.message, "warn"); return; }
      if(!parsed.rows.length){ toast("没有读到数据行", "warn"); return; }
      renderPreview(parsed);
    });
  }
  /* ===== A1 新增纯函数（API-N2）：逐行校验，不依赖 DOM，可供 Node 单测 =====
   * 输入 rows/mapping/options：
   *   options = {force?:boolean, existingSids?:string[]}
   * 输出 {accepted, skipped}：
   *   accepted[i] = {index, row, normalized, notes}
   *   skipped[i]  = {index, row, reason, reasonCode}
   * index 为解析后数据行序号（自 1 起算，不含表头），口径见 D4 §4.3.2
   */
  function normalizeSid(sid){
    return String(sid || "").replace(/[\s-]/g, "");
  }
  function validateRosterRows(rows, mapping, options){
    var opt = options || {};
    var force = !!opt.force;
    var seen = {};
    (opt.existingSids || []).forEach(function(s){
      var k = normalizeSid(s);
      if(k) seen[k] = true;
    });
    var accepted = [], skipped = [];
    (rows || []).forEach(function(row, i){
      var index = i + 1;
      var sid = mapping.学号 !== undefined ? trim(row[mapping.学号]) : "";
      var name = mapping.姓名 !== undefined ? trim(row[mapping.姓名]) : "";
      var major = mapping.专业 !== undefined ? trim(row[mapping.专业]) : "";
      var rawStatus = mapping.状态 !== undefined ? trim(row[mapping.状态]) : "";
      var remark = mapping.备注 !== undefined ? trim(row[mapping.备注]) : "";
      var no = mapping.序号 !== undefined ? trim(row[mapping.序号]) : "";
      var sidKey = normalizeSid(sid);
      var notes = [];

      /* 1. 空行：任意模式下都跳过，避免产生占位记录 */
      if(!sid && !name){
        skipped.push({index:index, row:row, reason:"空行", reasonCode:"empty"});
        return;
      }
      /* 2. 学号格式非法（8–12 位纯数字；仅当映射了学号列且该行填了学号时判定） */
      var badFormat = !!sid && !/^\d{8,12}$/.test(sidKey);
      /* 3. 重复学号（含追加模式下已有名单的学号） */
      var duplicated = !!sidKey && !!seen[sidKey];
      var badSid = badFormat || duplicated;
      if(badSid && !force){
        skipped.push({
          index:index, row:row,
          reason: badFormat
            ? ("第 " + index + " 行学号格式错误（须 8–12 位纯数字）")
            : ("第 " + index + " 行学号重复（与已导入行重复）"),
          reasonCode: badFormat ? "invalid_sid" : "duplicate_sid"
        });
        return;
      }
      if(badSid && force){
        notes.push(badFormat ? "强制导入：学号格式非法" : "强制导入：学号重复");
      }
      /* 4. 专业为空时填「未填写」，并在 notes 中标注供预览高亮 */
      if(!major){
        major = "未填写";
        notes.push("专业缺省，已填「未填写」");
      }
      accepted.push({
        index:index, row:row, notes:notes,
        normalized:{
          /* A1 新增：落库学号统一去空格与连字符，避免与无分隔符版本重复 */
          序号: no, 学号: sidKey || sid, 姓名: name || "（未填）", 专业: major,
          状态: STATUS.indexOf(rawStatus) > -1 ? rawStatus : "正常", 备注: remark
        }
      });
      if(sidKey) seen[sidKey] = true;
    });
    return {accepted:accepted, skipped:skipped};
  }
  /* A1 新增：读取当前列映射与强制导入开关（renderPreview 与 confirmImport 共用） */
  function readPreviewMapping(){
    var mapping = {};
    var box = byId("cfPreview");
    if(!box) return mapping;
    var sels = box.querySelectorAll("select[data-col]");
    Array.prototype.forEach.call(sels, function(s){
      if(s.value) mapping[s.value] = parseInt(s.getAttribute("data-col"), 10);
    });
    return mapping;
  }
  /* A1 新增：按校验结果渲染预览表与汇总（全部数据行 + 逐行高亮标记） */
  function renderPreviewBody(){
    var box = byId("cfPreview");
    var pv = state.preview;
    if(!box || !pv) return;
    var parsed = pv.parsed;
    var mapping = readPreviewMapping();
    var force = !!(byId("cfForceImport") && byId("cfForceImport").checked);
    var mode = "replace";
    var checked = document.querySelector('input[name="cfMode"]:checked');
    if(checked) mode = checked.value;
    var existingSids = [];
    if(mode === "append" && hasRoster()){
      state.roster.学生.forEach(function(s){ existingSids.push(String(s.学号 || "")); });
    }
    var result = validateRosterRows(parsed.rows, mapping, {force:force, existingSids:existingSids});
    var byIndex = {};
    result.accepted.forEach(function(a){ byIndex[a.index] = a; });
    var skipByIndex = {};
    result.skipped.forEach(function(s){ skipByIndex[s.index] = s; });

    var head =
      '<tr>' + parsed.header.map(function(h, i){
        return '<th><select data-col="' + i + '" aria-label="第' + (i + 1) + '列映射">' +
          '<option value="">不使用</option>' +
          ["序号","学号","姓名","专业","状态","备注"].map(function(k){
            return '<option value="' + k + '"' + (mapping[k] === i ? " selected" : "") + '>' + k + "</option>";
          }).join("") + "</select></th>";
      }).join("") + '<th>校验结论</th></tr>' +
      '<tr>' + parsed.header.map(function(h){ return "<th>" + esc(h) + "</th>"; }).join("") + "<th>行号 / 标记</th></tr>";

    /* 逐行渲染：不同异常用不同底色与文字标记；用户文本一律 esc() 转义 */
    var body = parsed.rows.map(function(row, i){
      var index = i + 1;
      var acc = byIndex[index], skip = skipByIndex[index];
      var bg = "", tag = "", tagColor = "";
      if(skip){
        if(skip.reasonCode === "duplicate_sid"){ bg = "#fff1f0"; tagColor = "#c0392b"; tag = "重复学号"; }
        else if(skip.reasonCode === "invalid_sid"){ bg = "#fff8e6"; tagColor = "#b96a00"; tag = "学号格式非法"; }
        else { bg = "#f2f4f5"; tagColor = "#5a6b73"; tag = "空行"; }
        tag += " · " + skip.reason;
      } else if(acc && acc.notes.length){
        var hasMajor = acc.notes.some(function(n){ return n.indexOf("专业缺省") > -1; });
        var hasForce = acc.notes.some(function(n){ return n.indexOf("强制导入") > -1; });
        bg = hasForce ? "#fff1f0" : "#eaf4ff";
        tagColor = hasForce ? "#c0392b" : "#0f6e8c";
        tag = acc.notes.join("；");
      } else {
        bg = index % 2 ? "#ffffff" : "#fbfdfe";
        tagColor = "#2e8b57";
        tag = "通过";
      }
      var cells = row.map(function(c){ return "<td>" + esc(c) + "</td>"; }).join("");
      return '<tr style="background:' + bg + '">' + cells +
        '<td style="white-space:normal;min-width:220px;font-size:12px;color:' + tagColor + ';font-weight:600">' +
        "数据行 #" + index + " · " + esc(tag) + "</td></tr>";
    }).join("");

    var majorCount = result.accepted.filter(function(a){
      return a.notes.some(function(n){ return n.indexOf("专业缺省") > -1; });
    }).length;
    var reasonText = [];
    ["duplicate_sid", "invalid_sid", "empty"].forEach(function(code){
      var n = result.skipped.filter(function(s){ return s.reasonCode === code; }).length;
      var label = {duplicate_sid:"重复学号", invalid_sid:"学号格式非法", empty:"空行"}[code];
      if(n) reasonText.push(label + " " + n);
    });
    var sum = '<div id="cfPreviewSummary" class="cf-preview-head" role="status">' +
      "识别到 " + parsed.rows.length + " 行 · <b>成功 " + result.accepted.length + " 行 / 跳过 " + result.skipped.length + " 行</b>" +
      (reasonText.length ? "（" + reasonText.join(" · ") + "）" : "") +
      (majorCount ? " · 专业缺省已填「未填写」" + majorCount + " 行" : "") +
      (force ? " · <b style=\"color:#c0392b\">已开启强制导入</b>" : "") +
      "</div>";
    var oldHead = box.querySelector("table thead");
    var oldBody = box.querySelector("table tbody");
    var oldSum = byId("cfPreviewSummary");
    if(oldSum) oldSum.outerHTML = sum;
    else box.insertAdjacentHTML("afterbegin", sum);
    if(oldHead) oldHead.innerHTML = head;
    if(oldBody) oldBody.innerHTML = body;
  }
  function renderPreview(parsed){
    var box = byId("cfPreview");
    if(!box) return;
    var guess = guessMapping(parsed);
    state.preview = {parsed:parsed};   /* A1 新增：保留解析结果供列映射变更时重校验 */
    var headCells = parsed.header.map(function(h, i){
      return '<th><select data-col="' + i + '" aria-label="第' + (i + 1) + '列映射">' +
        '<option value="">不使用</option>' +
        ["序号","学号","姓名","专业","状态","备注"].map(function(k){
          return '<option value="' + k + '"' + (guess[k] === i ? " selected" : "") + '>' + k + "</option>";
        }).join("") + "</select></th>";
    }).join("");
    box.innerHTML =
      '<div id="cfPreviewSummary" class="cf-preview-head" role="status">识别到 ' + parsed.rows.length + " 行</div>" +
      '<div class="cf-table-scroll"><table class="cf-table cf-preview-table"><thead><tr>' + headCells +
        '<th>校验结论</th></tr></thead><tbody></tbody></table></div>' +
      '<label class="cf-check"><input type="checkbox" id="cfForceImport"> 强制导入（跳过学号格式与重复校验，仅用于历史特殊学号）</label>' +
      '<button type="button" class="cf-btn" id="cfConfirm">确认导入</button>';
    box.hidden = false;
    renderPreviewBody();
    /* 列映射或强制开关变化时实时重算校验标记，不丢失当前选择 */
    Array.prototype.forEach.call(box.querySelectorAll("select[data-col]"), function(s){
      s.addEventListener("change", renderPreviewBody);
    });
    byId("cfForceImport").addEventListener("change", renderPreviewBody);
    byId("cfConfirm").addEventListener("click", function(){ confirmImport(parsed); });
    box.scrollIntoView({behavior:"smooth", block:"nearest"});
  }
  function confirmImport(parsed){
    var mapping = readPreviewMapping();
    if(mapping.学号 === undefined && mapping.姓名 === undefined){
      toast("请至少指定“学号”或“姓名”列", "warn"); return;
    }
    var mode = "replace";
    var checked = document.querySelector('input[name="cfMode"]:checked');
    if(checked) mode = checked.value;
    if(mode === "append" && !hasRoster()) mode = "replace";

    var list = mode === "append" ? state.roster.学生.slice() : [];
    var existingSids = mode === "append" ? list.map(function(s){ return String(s.学号 || ""); }) : [];
    var force = !!(byId("cfForceImport") && byId("cfForceImport").checked);
    /* A1 新增：复用预览校验结果，保证预览与最终入库口径完全一致 */
    var result = validateRosterRows(parsed.rows, mapping, {force:force, existingSids:existingSids});
    result.accepted.forEach(function(a){
      var n = a.normalized;
      list.push({
        序号: n.序号 || (list.length + 1),
        学号: n.学号 || ("—" + (list.length + 1)),
        姓名: n.姓名,
        专业: n.专业,
        状态: n.状态,
        备注: n.备注
      });
    });
    var added = result.accepted.length, skipped = result.skipped.length;
    if(!added){ toast("没有可导入的有效行，请检查列映射", "warn"); return; }
    list.forEach(function(s, i){ s.序号 = i + 1; });
    state.roster.学生 = list;
    state.roster.更新时间 = new Date().toLocaleString("zh-CN");
    saveLocal();
    var json = rosterJson();
    downloadJson(json);
    showImportSuccess(added, skipped, json);
  }
  function showImportSuccess(added, skipped, json){
    /* A1 增量：skipped 为可选参数，兼容旧调用；新增「成功 N 行 / 跳过 M 行」汇总 */
    if(typeof skipped === "string"){ json = skipped; skipped = 0; }
    skipped = skipped || 0;
    var m = state.modal;
    m.querySelector(".cf-modal-title").textContent = "导入完成";
    m.querySelector(".cf-modal-body").innerHTML =
      '<div class="cf-ok"><b>✓ 导入汇总：成功 ' + added + " 行 / 跳过 " + skipped + " 行</b>" +
      "<p>已生成 <code>选课名单.json</code>，包含序号、学号、姓名、专业（另含状态、备注），并自动下载了一份。</p>" +
      (skipped ? '<p class="cf-sub">跳过原因已在预览表中逐行标注（重复学号 / 学号格式非法 / 空行）；修正源文件后可重新导入。</p>' : "") +
      '<p class="cf-sub">点击下方「上传到线上仓库」，用有写权限的 GitHub 令牌即可把 <code>选课名单.json</code> 直接提交到线上仓库；也可写入本地目录或下载后手动提交。</p></div>' +
      '<pre class="cf-json-preview">' + esc(json.slice(0, 1200)) + (json.length > 1200 ? "\n…" : "") + "</pre>";
    m.querySelector(".cf-modal-foot").innerHTML =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">重新下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="roster">查看全班名单</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    wireFoot();
  }

  /* ---------------- 全班名单与考勤状态 ---------------- */
  function statsHtml(){
    var c = {全部:state.roster.学生.length};
    STATUS.forEach(function(s){ c[s] = 0; });
    state.roster.学生.forEach(function(s){
      var k = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      c[k]++;
    });
    var keys = ["全部"].concat(STATUS);
    return '<div class="cf-stats">' + keys.map(function(k){
      return '<span class="cf-stat">' + k + " <b>" + c[k] + "</b></span>";
    }).join("") + "</div>";
  }
  function rowsHtml(){
    var kw = state.rosterView.keyword.toLowerCase();
    var filter = state.rosterView.filter;
    var rows = [];
    state.roster.学生.forEach(function(s, i){
      if(filter !== "全部" && (STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常") !== filter) return;
      var hay = [s.序号, s.学号, s.姓名, s.专业, s.备注].join(" ").toLowerCase();
      if(kw && hay.indexOf(kw) < 0) return;
      rows.push({i:i, s:s});
    });
    if(!rows.length) return '<tr><td colspan="6" class="cf-empty">没有符合条件的学生</td></tr>';
    return rows.map(function(r){
      var s = r.s, st = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      return "<tr>" +
        "<td>" + esc(s.序号) + "</td>" +
        "<td>" + esc(s.学号) + "</td>" +
        "<td><b>" + esc(s.姓名) + "</b></td>" +
        "<td>" + esc(s.专业) + "</td>" +
        '<td><select class="cf-status cf-s-' + STATUS_CODE[st] + '" data-status="' + r.i + '" aria-label="' + esc(s.姓名) + '的考勤状态">' +
          STATUS.map(function(k){ return '<option value="' + k + '"' + (k === st ? " selected" : "") + ">" + k + "</option>"; }).join("") +
        "</select></td>" +
        '<td><input class="cf-remark" data-remark="' + r.i + '" value="' + esc(s.备注) + '" placeholder="备注" aria-label="' + esc(s.姓名) + '的备注"></td>' +
      "</tr>";
    }).join("");
  }
  function refreshRosterRows(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var body = m.querySelector(".cf-modal-body");
    var tbody = byId("cfRosterRows");
    if(!body || !tbody) return;
    tbody.innerHTML = rowsHtml();
    var stats = byId("cfStats");
    if(stats) stats.innerHTML = statsHtml();
    Array.prototype.forEach.call(body.querySelectorAll(".cf-chip"), function(chip){
      chip.classList.toggle("on", chip.getAttribute("data-filter") === state.rosterView.filter);
    });
  }
  function openRoster(){
    state.rosterView = {filter:"全部", keyword:""};
    var body =
      '<div id="cfStats">' + statsHtml() + "</div>" +
      '<div class="cf-toolbar"><input id="cfSearch" class="cf-search" type="search" placeholder="搜索学号 / 姓名 / 专业" aria-label="搜索名单">' +
      '<div class="cf-chips">' + ["全部"].concat(STATUS).map(function(k){
        return '<button type="button" class="cf-chip' + (k === "全部" ? " on" : "") + '" data-filter="' + k + '">' + k + "</button>";
      }).join("") + "</div></div>" +
      '<div class="cf-table-scroll"><table class="cf-table"><thead><tr>' +
        "<th>序号</th><th>学号</th><th>姓名</th><th>专业</th><th>状态</th><th>备注</th>" +
      "</tr></thead><tbody id=\"cfRosterRows\">" + rowsHtml() + "</tbody></table></div>" +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<p class="cf-sub">状态与备注保存在本机浏览器；上传到线上仓库后全班可见。更新时间：' + esc(state.roster.更新时间 || "—") + "</p>";
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="rebind">换本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="reload">从仓库载入</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="import">重新导入</button>' +
      '<button type="button" class="cf-btn danger" data-cf-modal="clear">清空名单</button>';
    var m = openModal("全班名单 · 考勤标记", body, foot);
    updateRepoState();
    var mb = m.querySelector(".cf-modal-body");
    mb.addEventListener("input", function(e){
      if(e.target.id === "cfSearch"){
        state.rosterView.keyword = e.target.value.trim();
        refreshRosterRows();
      }
      if(e.target.matches && e.target.matches("[data-remark]")){
        var i = parseInt(e.target.getAttribute("data-remark"), 10);
        if(state.roster.学生[i]){
          state.roster.学生[i].备注 = e.target.value;
          state.roster.更新时间 = new Date().toLocaleString("zh-CN");
          saveLocal();
        }
      }
    });
    mb.addEventListener("change", function(e){
      if(!e.target.matches || !e.target.matches("[data-status]")) return;
      var i = parseInt(e.target.getAttribute("data-status"), 10);
      var s = state.roster.学生[i];
      if(!s) return;
      s.状态 = e.target.value;
      s.备注 = s.备注 || "";
      state.roster.更新时间 = new Date().toLocaleString("zh-CN");
      saveLocal();
      e.target.className = "cf-status cf-s-" + (STATUS_CODE[s.状态] || "other");
      refreshRosterRows();
      toast(s.姓名 + " 已标记为“" + s.状态 + "”");
    });
    mb.addEventListener("click", function(e){
      var chip = e.target.closest ? e.target.closest("[data-filter]") : null;
      if(!chip) return;
      state.rosterView.filter = chip.getAttribute("data-filter");
      refreshRosterRows();
    });
  }

  /* ---------------- 云端师生互动 ---------------- */
  function hasCloud(){ return !!cloud(); }
  function liveIdentity(){ return hasCloud() ? cloud().getIdentity() : null; }

  function openLiveEntry(){
    if(!hasCloud()){ toast("互动模块未加载", "warn"); return; }
    var id = liveIdentity();
    if(id){ openLivePanel(); return; }
    var body =
      '<p class="cf-sub">输入课堂号与昵称即可进入；同一课堂号内学生弹幕与答题实时汇聚到教师端（约 2 秒同步）。</p>' +
      '<label class="cf-field"><span>身份</span><select id="cfLiveRole">' +
        '<option value="student">学生（发弹幕 / 答题）</option>' +
        '<option value="teacher">教师（发布题目 / 管理弹幕）</option>' +
      '</select></label>' +
      '<label class="cf-field"><span>课堂号</span><input id="cfLiveRoom" type="text" maxlength="24" value="' + esc(cloud().config.defaultRoom) + '" placeholder="ISAD"></label>' +
      '<label class="cf-field"><span>昵称 / 姓名</span><input id="cfLiveName" type="text" maxlength="40" placeholder="例如：张三"></label>' +
      '<div id="cfTeacherGate" hidden><label class="cf-field"><span>教师口令</span><input id="cfTeacherCode" type="password" autocomplete="off" placeholder="教师演示口令"></label>' +
      '<p class="cf-sub">教师口令仅用于本机切换演示角色，不写入云端、不作安全鉴权。</p></div>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveEnter">进入课堂</button>';
    openModal("进入课堂互动", body, foot);
    var role = byId("cfLiveRole");
    role.addEventListener("change", function(){ byId("cfTeacherGate").hidden = role.value !== "teacher"; });
  }
  function enterLive(){
    var role = byId("cfLiveRole").value;
    var room = byId("cfLiveRoom").value.trim();
    var name = byId("cfLiveName").value.trim();
    if(!name){ toast("请输入昵称", "warn"); return; }
    if(role === "teacher" && !cloud().checkTeacherCode(byId("cfTeacherCode").value)){
      toast("教师口令不正确", "warn"); return;
    }
    cloud().setIdentity(role, room, name);
    startLiveSync();
    openLivePanel();
    toast("已进入课堂：" + (room || cloud().config.defaultRoom));
  }
  function stopLiveSync(){
    if(state.live.dmStop){ state.live.dmStop(); state.live.dmStop = null; }
    if(state.live.qStop){ state.live.qStop(); state.live.qStop = null; }
  }
  function startLiveSync(){
    stopLiveSync();
    var id = liveIdentity();
    if(!id || !hasCloud()) return;
    state.live.lastDm = 0;
    state.live.lastQ = 0;
    state.live.dmStop = cloud().poll(function(){
      return cloud().fetchDanmaku(state.live.lastDm).then(function(rows){
        if(!rows.length) return;
        rows.forEach(function(r){
          state.live.lastDm = Math.max(state.live.lastDm, r.id);
          if(r.visible !== false && (id.role === "teacher" || r.nickname !== id.nickname)) shoot(r.content);
        });
        if(id.role === "teacher") refreshTeacherList();
      });
    });
    state.live.qStop = cloud().poll(function(){
      return cloud().fetchQuestions(state.live.lastQ).then(function(rows){
        if(!rows.length) return;
        rows.forEach(function(r){ state.live.lastQ = Math.max(state.live.lastQ, r.id); });
        if(id.role === "student") showIncomingQuestion(rows[rows.length - 1]);
        else refreshTeacherList();
      });
    });
  }
  function refreshTeacherList(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var box = byId("cfLiveDmList");
    if(box){
      cloud().fetchDanmaku(0, 100).then(function(rows){
        box.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
            '<span class="cf-dm-text">' + esc(r.content) + "</span>" +
            (r.visible !== false ? '<button type="button" class="cf-dm-hide" data-hide="' + r.id + '">隐藏</button>' : '<span class="cf-dm-hidden">已隐藏</span>') +
            "</div>";
        }).join("") : '<div class="cf-empty">暂无弹幕</div>';
      }).catch(function(){});
    }
    var qbox = byId("cfLiveQuestionList");
    if(qbox){
      /* A4 / API-N1 角色分支：教师端只读取 answer_index 并缓存题目元数据供 showStats() 计算正确率 */
      cloud().fetchQuestions(0, true).then(function(rows){
        rows.forEach(function(r){ state.live.questionMeta[String(r.id)] = r; });
        qbox.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          var opts = parseOptions(r.options);
          return '<div class="cf-q-row"><b>#' + r.id + " " + esc(r.stem) + "</b>" +
            '<span class="cf-sub">' + opts.map(function(o, i){ return "ABCD"[i] + ". " + esc(o); }).join(" · ") + "</span>" +
            '<button type="button" class="cf-btn ghost" data-stats="' + r.id + '">答题统计</button>' +
            '<button type="button" class="cf-btn ghost" data-withdraw="' + r.id + '">撤回</button></div>';
        }).join("") : '<div class="cf-empty">暂无已发布题目</div>';
      }).catch(function(){});
    }
  }
  function parseOptions(raw){
    if(Array.isArray(raw)) return raw;
    try { var a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch(e){ return []; }
  }
  function openLivePanel(){
    var id = liveIdentity();
    if(!id) return openLiveEntry();
    if(id.role === "teacher") openTeacherPanel(id);
    else openStudentPanel(id);
  }
  function openTeacherPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge teacher">教师端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<h4 class="cf-h4">发布随堂题</h4>' +
      '<label class="cf-field"><span>题干</span><textarea id="cfQStem" rows="2" maxlength="500" placeholder="例如：需求分析阶段的核心产出是什么？"></textarea></label>' +
      '<label class="cf-field"><span>选项（每行一个，A/B/C/D）</span><textarea id="cfQOpts" rows="4" placeholder="需求规格说明书&#10;项目计划&#10;测试报告&#10;用户手册"></textarea></label>' +
      '<label class="cf-field"><span>正确答案</span><select id="cfQAnswer"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="livePublish">发布题目</button>' +
      '<h4 class="cf-h4">弹幕管理</h4><div id="cfLiveDmList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">已发布题目</h4><div id="cfLiveQuestionList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>';
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("课堂互动 · 教师端", body, foot);
    refreshTeacherList();
    var mb = state.modal.querySelector(".cf-modal-body");
    mb.addEventListener("click", function(e){
      var t = e.target;
      if(t.matches && t.matches("[data-hide]")){
        cloud().hideDanmaku(t.getAttribute("data-hide")).then(function(){ toast("已隐藏该弹幕"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-withdraw]")){
        cloud().withdrawQuestion(t.getAttribute("data-withdraw")).then(function(){ toast("题目已撤回"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-stats]")) showStats(t.getAttribute("data-stats"));
    });
  }
  /* ==================== A4 答题统计增强（FR-05…FR-08、FR-11…FR-14 / API-N3、API-N4） ====================
     改动点（相对 v1.0 showStats()）：
     ① 选项桶数由 parseOptions(q.options) 决定，不再固定 4 桶，避免 ≥5 选项时 "ABCD"[choice] 为 undefined；
     ② 通过 fetchQuestions(0, true) 教师角色分支只读取回 cf_questions.answer_index，与 cf_answers.choice 比对算正确率；
     ③ 抽出不依赖 DOM 的纯函数 buildStatsCsv()，输出 7 列 UTF-8 BOM CSV（零个人标识），并新增 exportStatsCsv()；
     ④ rows.length===0 时显示明确空状态而非空白列表或异常；
     ⑤ 收敛 v1.0 的「最近 20 条 display_name + choice」明细，改为重复作答提示（仅作教学参考，SEC-P4）。
  --------------------------------------------------------------------------------------------------------- */
  function round1(n){ return Math.round(n * 10) / 10; }
  function csvCell(v){
    var s = String(v == null ? "" : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /* 最大余数法：把各桶占比调整到 1 位小数且总和恰为 100.0%（FR-05 AC-01） */
  function roundPercents(counts, total){
    if(!total) return counts.map(function(){ return 0; });
    var raw = counts.map(function(c){ return c * 1000 / total; });
    var floors = raw.map(function(x){ return Math.floor(x); });
    var diff = 1000 - floors.reduce(function(a, b){ return a + b; }, 0);
    var order = raw.map(function(x, i){ return {i:i, frac:x - floors[i]}; })
      .sort(function(a, b){ return b.frac - a.frac || a.i - b.i; });
    for(var k = 0; k < diff; k++) floors[order[k % order.length].i]++;
    return floors.map(function(x){ return x / 10; });
  }
  /* API-N3：统计与 CSV 生成纯函数（不依赖 DOM，Node 端可直接断言） */
  function buildStatsCsv(rows, options, meta){
    var list = Array.isArray(rows) ? rows : [];
    var opts = Array.isArray(options) ? options : [];
    var m = meta || {};
    var qid = m.questionId != null ? m.questionId : "";
    var stem = String(m.stem || "");
    var total = list.length;
    var maxChoice = -1, i;
    list.forEach(function(r){
      var c = Number(r && r.choice);
      if(isFinite(c) && Math.floor(c) === c && c > maxChoice) maxChoice = c;
    });
    /* 桶数优先取题目实际选项数；题目元数据缺失时退化为 4 桶或最大下标 + 1 */
    var bucketCount = opts.length || Math.max(4, maxChoice + 1);
    var counts = [];
    for(i = 0; i < bucketCount; i++) counts.push(0);
    var invalidCount = 0;
    list.forEach(function(r){
      var c = Number(r && r.choice);
      if(!isFinite(c) || Math.floor(c) !== c || c < 0 || c >= bucketCount) invalidCount++;
      else counts[Math.floor(c)]++;
    });
    var percentsAll = roundPercents(counts.concat([invalidCount]), total);
    var percents = percentsAll.slice(0, bucketCount);
    var invalidPercent = percentsAll[bucketCount];
    /* 标准答案下标合法性校验：缺失或越界时 correctRate = null，不臆造正确率 */
    var ai = Number(m.answerIndex);
    var answerKnown = m.answerIndex !== null && m.answerIndex !== undefined && m.answerIndex !== ""
      && isFinite(ai) && Math.floor(ai) === ai && ai >= 0 && ai < bucketCount;
    var correctCount = answerKnown ? counts[ai] : 0;
    var correctRate = (total > 0 && answerKnown) ? round1(correctCount * 100 / total) : null;
    /* 重复作答提示（FR-13）：按 display_name 聚合，仅作教学参考，不写入 CSV */
    var nameCounts = {};
    list.forEach(function(r){
      var n = trim(r && r.display_name) || "（未填昵称）";
      nameCounts[n] = (nameCounts[n] || 0) + 1;
    });
    var dupRows = 0, dupNames = 0;
    Object.keys(nameCounts).forEach(function(n){
      if(nameCounts[n] >= 2){ dupNames++; dupRows += nameCounts[n]; }
    });
    /* 固定 7 列：题号 / 题干 / 选项 / 选择人数 / 占比 / 是否正确 / 作答总数；UTF-8 BOM；零个人标识 */
    var head = ["题号", "题干", "选项", "选择人数", "占比", "是否正确", "作答总数"];
    var lines = [head.map(csvCell).join(",")];
    if(total === 0){
      lines.push([qid, stem, "（暂无作答）", 0, "0.0%", "", 0].map(csvCell).join(","));
    }else{
      var letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      for(i = 0; i < bucketCount; i++){
        var letter = letters[i] || ("选项" + (i + 1));
        var optText = opts[i] ? (letter + ". " + opts[i]) : letter;
        lines.push([qid, stem, optText, counts[i], percents[i].toFixed(1) + "%",
          answerKnown ? (i === ai ? "是" : "否") : "标准答案未设置", total].map(csvCell).join(","));
      }
      if(invalidCount > 0){
        lines.push([qid, stem, "越界作答", invalidCount, invalidPercent.toFixed(1) + "%", "否", total].map(csvCell).join(","));
      }
    }
    return {
      summary: {
        questionId: qid, stem: stem, options: opts, counts: counts, percents: percents,
        total: total, invalidCount: invalidCount, invalidPercent: invalidPercent,
        answerIndex: answerKnown ? ai : null, answerKnown: answerKnown,
        correctCount: correctCount, correctRate: correctRate,
        published: m.published, duplicateNames: dupNames, duplicateRows: dupRows
      },
      csv: "\ufeff" + lines.join("\r\n") + "\r\n"
    };
  }
  /* API-N4：导出 CSV（Blob + <a download> 真实触发浏览器下载；校验 URL 有效性，失败不谎报成功） */
  function exportStatsCsv(csvText, filename){
    var name = filename || "统计.csv";
    var a = null, url = "", ownBlobUrl = false;
    try {
      if(typeof Blob === "undefined" || !window.URL || typeof URL.createObjectURL !== "function") return false;
      var blob = new Blob([csvText], {type:"text/csv;charset=utf-8"});
      url = URL.createObjectURL(blob);
      /* 防御：若外部环境覆写了 createObjectURL 却返回非 blob: 的假地址，回退到 data: URI，保证仍能下载 */
      if(typeof url !== "string" || url.indexOf("blob:") !== 0){
        url = "data:text/csv;charset=utf-8," + encodeURIComponent(csvText);
      } else {
        ownBlobUrl = true;
      }
      a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      a = null;
      /* 延迟撤销：避免浏览器在下载确认前撤销 blob URL 导致静默失败 */
      if(ownBlobUrl && typeof URL.revokeObjectURL === "function"){
        setTimeout(function(){ URL.revokeObjectURL(url); }, 60000);
      }
      return true;
    } catch(e){
      if(a && a.parentNode) a.parentNode.removeChild(a);
      return false;
    }
  }
  function showStats(qid){
    /* 教师端题目列表已缓存带 answer_index 的元数据；未命中时按需只读补拉一次 */
    var meta = state.live.questionMeta[String(qid)] || null;
    var metaTask = meta ? Promise.resolve([meta])
      : (cloud().fetchQuestions ? cloud().fetchQuestions(0, true).catch(function(){ return []; }) : Promise.resolve([]));
    Promise.all([cloud().fetchAnswers(qid), metaTask]).then(function(res){
      var rows = res[0] || [];
      var qList = res[1] || [];
      var q = meta, k;
      for(k = 0; k < qList.length; k++){
        if(String(qList[k].id) === String(qid)){ q = qList[k]; break; }
      }
      if(q) state.live.questionMeta[String(qid)] = q;
      var opts = parseOptions(q ? q.options : "[]");
      var built = buildStatsCsv(rows, opts, {
        questionId: qid, stem: q ? q.stem : "（题目信息未加载）",
        answerIndex: q ? q.answer_index : null, published: q ? q.published : undefined
      });
      var s = built.summary;
      state.stats = {csv: built.csv, filename: "统计-题目" + qid + ".csv"};

      var expected = state.roster.学生.length;
      var rateLabel = s.answerKnown
        ? (s.total > 0 ? s.correctRate.toFixed(1) + "%" : "暂无作答")
        : "标准答案未设置";
      var keyLine = s.answerKnown
        ? "标准答案：" + "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[s.answerIndex] + " · 正确率 = 选中标准答案的答卷数 ÷ 作答总数"
        : "标准答案未设置（cf_questions.answer_index 未取回或越界），正确率暂不可计算";
      var headHtml =
        '<div class="cf-live-head"><span class="cf-badge teacher">答题统计</span>题目 #' + esc(qid) + " · 共 " + s.total + " 份作答" +
        (s.published === false ? ' <span class="cf-badge">题目已撤回</span>' : "") +
        (expected ? ' <span class="cf-sub">参与人数 ' + s.total + " / 应到人数 " + expected + "</span>"
                  : ' <span class="cf-sub">名单为空，暂无法计算参与率</span>') + "</div>" +
        '<p class="cf-sub"><b>题干：</b>' + esc(s.stem) + "</p>" +
        '<p class="cf-sub"><b>选项：</b>' + (s.options.length
          ? s.options.map(function(o, i){ return ("ABCDEFGHIJKLMNOPQRSTUVWXYZ"[i] || ("选项" + (i + 1))) + ". " + esc(o); }).join(" · ")
          : "（题目选项未加载，按默认 A–D 展示）") + "</p>" +
        '<p class="cf-sub">' + esc(keyLine) + "</p>";

      var body;
      if(s.total === 0){
        /* FR-08：空状态明确可见，不报错、不出现空白列表或 undefined */
        body = headHtml +
          '<div class="cf-live-list"><div class="cf-empty" role="status" aria-live="polite">' +
          "本题暂无作答，请等待学生提交；暂不计算占比与正确率</div></div>" +
          '<p class="cf-sub">学生提交后，统计将在下一次点击「答题统计」时更新（当前轮询间隔 2 秒）。</p>';
      }else{
        var letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        var rowsHtml = s.counts.map(function(c, i){
          var letter = letters[i] || ("选项" + (i + 1));
          var pct = s.percents[i].toFixed(1) + "%";
          var isKey = s.answerKnown && i === s.answerIndex;
          return "<tr" + (isKey ? ' style="background:#eef8f4"' : "") + ">" +
            "<td><b>" + esc(letter) + "</b>" + (isKey ? ' <span class="cf-badge">标准答案</span>' : "") + "</td>" +
            "<td>" + esc(s.options[i] || "") + "</td>" +
            "<td><b>" + c + "</b> 人</td><td>" + pct + "</td>" +
            '<td style="min-width:120px"><div style="height:6px;background:#eef3f5;border-radius:999px">' +
            '<div style="height:6px;width:' + pct + ';background:#3FA796;border-radius:999px"></div></div></td>' +
            "<td>" + (s.answerKnown ? (isKey ? "正确" : "—") : "—") + "</td></tr>";
        }).join("");
        if(s.invalidCount > 0){
          rowsHtml += '<tr><td>越界作答</td><td>选项下标超出题目实际选项数</td><td><b>' + s.invalidCount +
            "</b> 人</td><td>" + s.invalidPercent.toFixed(1) + "%</td><td></td><td>不计入正确</td></tr>";
        }
        body = headHtml +
          '<div class="cf-table-scroll"><table class="cf-table"><thead><tr>' +
          "<th>选项</th><th>选项内容</th><th>选择人数</th><th>占比</th><th>分布</th><th>判定</th>" +
          "</tr></thead><tbody>" + rowsHtml + "</tbody></table></div>" +
          '<div class="cf-stats"><span class="cf-stat">正确率<b>' + rateLabel + "</b></span>" +
          '<span class="cf-stat">答对人数<b>' + (s.answerKnown ? s.correctCount + " 人" : "—") + "</b></span>" +
          '<span class="cf-stat">作答总数<b>' + s.total + " 份</b></span></div>" +
          (s.duplicateRows > 0
            ? '<p class="cf-sub">重复作答提示：检测到 ' + s.duplicateRows + " 条重复作答记录（涉及 " + s.duplicateNames +
              " 个昵称），仅作教学参考，不作评分或处分依据。</p>"
            : "");
      }
      openModal("答题统计", body,
        '<button type="button" class="cf-btn" data-cf-modal="exportStats">导出统计 CSV</button>' +
        '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>');
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  function openStudentPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge">学生端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<label class="cf-field"><span>发送弹幕到教师端</span><input id="cfLiveDmText" type="text" maxlength="200" placeholder="输入弹幕，回车发送"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveSend">发送弹幕</button>' +
      '<h4 class="cf-h4">当前题目</h4><div id="cfLiveQuestion" class="cf-q-card"><div class="cf-empty">等待教师发布题目…</div></div>' +
      '<p class="cf-sub">弹幕与题目每 2 秒自动同步；无需刷新页面。</p>';
    openModal("课堂互动 · 学生端", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
    var f = byId("cfLiveDmText");
    f.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); sendLive(); } });
  }
  function sendLive(){
    var f = byId("cfLiveDmText");
    if(!f || !f.value.trim()){ toast("请输入弹幕内容", "warn"); return; }
    var text = f.value.trim();
    cloud().sendDanmaku(text).then(function(){ f.value = ""; shoot(text); f.focus(); }).catch(function(err){ toast(err.message, "warn"); });
  }
  function showIncomingQuestion(q){
    var box = byId("cfLiveQuestion");
    if(!box) return;
    if(state.live.currentQ === q.id) return;
    state.live.currentQ = q.id;
    var opts = parseOptions(q.options);
    box.innerHTML = '<div class="cf-q-stem">#' + q.id + " " + esc(q.stem) + "</div>" +
      opts.map(function(o, i){
        return '<button type="button" class="cf-q-opt" data-answer="' + q.id + ":" + i + '">' + "ABCD"[i] + ". " + esc(o) + "</button>";
      }).join("");
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(!mb) return;
    mb.onclick = function(e){
      var b = e.target.closest ? e.target.closest("[data-answer]") : null;
      if(!b) return;
      var parts = b.getAttribute("data-answer").split(":");
      cloud().submitAnswer(parts[0], parts[1]).then(function(){
        toast("已提交答案 " + "ABCD"[parseInt(parts[1], 10)]);
        Array.prototype.forEach.call(box.querySelectorAll(".cf-q-opt"), function(x){ x.classList.remove("picked"); });
        b.classList.add("picked");
      }).catch(function(err){ toast(err.message, "warn"); });
    };
  }

  /* ---------------- 弹幕 ---------------- */
  function shoot(text){
    var layer = byId("cfDanmaku");
    if(!layer || layer.hidden || !text) return;
    var item = document.createElement("span");
    item.className = "cf-danmaku-item";
    item.textContent = text;
    item.style.top = (6 + Math.random() * 76) + "%";
    item.style.animationDuration = (10 + Math.random() * 5) + "s";
    layer.appendChild(item);
    item.addEventListener("animationend", function(){ item.remove(); });
  }
  function toggleDanmaku(btn){
    state.danmakuOn = !state.danmakuOn;
    var layer = byId("cfDanmaku");
    if(!layer){
      layer = document.createElement("div");
      layer.id = "cfDanmaku";
      layer.className = "cf-danmaku";
      layer.hidden = true;
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    layer.hidden = !state.danmakuOn;
    if(btn){
      btn.classList.toggle("on", state.danmakuOn);
      btn.setAttribute("aria-pressed", String(state.danmakuOn));
    }
    if(state.danmakuOn){
      shoot("ClassFlow 弹幕已开启");
      state.danmakuTimer = setInterval(function(){
        shoot(SEEDS[Math.floor(Math.random() * SEEDS.length)]);
      }, 2800);
      openDanmakuInput();
    }else{
      clearInterval(state.danmakuTimer);
      state.danmakuTimer = null;
      layer.innerHTML = "";
      toast("弹幕已关闭");
    }
  }
  function openDanmakuInput(){
    var body =
      '<p class="cf-sub">弹幕仅在本机显示，不上传、不共享。输入内容后点击发送。</p>' +
      '<label class="cf-field"><span>弹幕内容</span><input id="cfDanmakuText" type="text" maxlength="60" placeholder="例如：这道题我选 B，对吗？"></label>';
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="send">发送弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="stop">关闭弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭面板</button>';
    openModal("课堂弹幕", body, foot);
    var f = byId("cfDanmakuText");
    f.addEventListener("keydown", function(e){
      if(e.key === "Enter"){
        e.preventDefault();
        if(f.value.trim()){ shoot(f.value.trim()); f.value = ""; f.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
    });
  }

  /* ---------------- 练习入口 ---------------- */
  function openPractice(){
    var titles = [
      "信息系统与智能体概述", "规划与可行性", "需求分析", "总体设计与架构",
      "知识库与提示词", "记忆与多模态", "工作流与多智能体", "低代码与 AI 编程", "实施测试与项目管理"
    ];
    var cards = titles.map(function(t, i){
      var n = i + 1 < 10 ? "0" + (i + 1) : String(i + 1);
      return '<a class="cf-practice-card" href="' + baseHref() + 'ch' + n + '.html"><b>第 ' + n + " 章</b>" + esc(t) + "</a>";
    }).join("");
    var body =
      '<p class="cf-sub">九章练习与实验入口均来自教材现有页面，点击即可打开。</p>' +
      '<div class="cf-practice-grid">' + cards +
        '<a class="cf-practice-card" href="' + baseHref() + 'lab-redesign.html"><b>实验体系</b>抗 AI 代做四机制</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + 'project-packs.html"><b>场景项目包</b>三套贯穿式项目</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + '课程实验环境.html"><b>实验环境</b>平台与工具说明</a>' +
      "</div>";
    openModal("练习入口", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
  }

  /* ---------------- 启动 ---------------- */
  document.addEventListener("DOMContentLoaded", function(){
    var local = loadLocal();
    if(local) state.roster = local;
    else loadFromRepo(true).catch(function(){});
    initDock();
    if(cloud() && cloud().getIdentity()){
      cloud().ready().then(startLiveSync).catch(function(){});
    }
  });

  /* 供自动化检查使用 */
  window.ClassFlow = {
    parseText: parseRosterText,
    guessMapping: guessMapping,
    validateRosterRows: validateRosterRows,   /* A1 新增：纯函数测试入口（FR-14 / NFR-07） */
    buildStatsCsv: buildStatsCsv,             /* A4 新增：统计与 CSV 纯函数入口（FR-14 / API-N3） */
    exportStatsCsv: exportStatsCsv,           /* A4 新增：CSV 下载入口（FR-07 / API-N4） */
    rosterJson: rosterJson,
    getRoster: function(){ return state.roster; }
  };
})();
