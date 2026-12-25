/**
 * Mermaid 真机渲染验证脚本
 * ------------------------------------------------------------------
 * 用途：把 .md 文档中的 ```mermaid 代码块逐个喂给**真实的 Mermaid 渲染器**，
 *       判定「老师打开文档时能不能看到图」。
 *
 * 为什么要真机渲染：Mermaid 的「图类型识别」发生在渲染阶段而非语法检查阶段。
 *       一段源码即使括号、引号、别名全部配平，若当前版本不认识它的图类型关键字，
 *       仍会抛出 `No diagram type detected`。**结构校验 ≠ 可渲染性。**
 *
 * 用法：
 *   node 01-mermaid-render-check.js <mermaid库路径> <目标.md> [更多.md ...]
 *   node 01-mermaid-render-check.js vendor/mermaid-v11.17.2.min.js ../01-规划与可行性.md
 *
 * 依赖：
 *   - 本机存在 Microsoft Edge（或 Chrome）：默认路径见 EDGE_CANDIDATES
 *   - Mermaid 的 UMD 单文件构建，见同目录 vendor/
 *
 * 退出码：0 = 全部通过；1 = 存在失败图；2 = 参数 / 环境错误
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const os = require("os");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);

const EDGE_CANDIDATES = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
];

function findEdge() {
  for (const p of EDGE_CANDIDATES) if (fs.existsSync(p)) return p;
  throw new Error("未找到 Edge / Chrome，请修改脚本内 EDGE_CANDIDATES");
}

// ---- 自带静态服务器（避免依赖任何 IDE 预览端口，保证可复现）----
function serve(rootDir, port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "");
      const file = path.join(rootDir, rel);
      if (!file.startsWith(rootDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end("not found"); return;
      }
      const ext = path.extname(file).toLowerCase();
      const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                     ".mjs": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" }[ext] || "application/octet-stream";
      // 必须关闭 keep-alive：否则 Edge --dump-dom 会一直等待连接结束而不退出
      res.writeHead(200, { "Content-Type": mime, "Connection": "close", "Cache-Control": "no-store" });
      res.end(fs.readFileSync(file));
    });
    srv.on("error", reject);
    srv.listen(port, "127.0.0.1", () => resolve(srv));
  });
}

function pageFor(code, libName) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<style>body{margin:0;padding:16px;font-family:system-ui,"Microsoft YaHei",sans-serif;background:#fff}
#err{font-family:ui-monospace,Consolas,monospace;font-size:13px;white-space:pre-wrap;background:#fdecea;color:#a4262c;border:1px solid #f3b4ae;border-radius:8px;padding:12px;margin-bottom:12px}
#err.ok{background:#e8f5e9;color:#1b5e20;border-color:#a5d6a7}
.mermaid{font-size:13px}</style></head><body>
<div id="err">loading</div>
<div class="mermaid" id="d">
${code}
</div>
<script src="./${libName}"></script>
<script>
(async()=>{const eb=document.getElementById('err');try{
if(typeof mermaid==='undefined'){eb.textContent='LIB_LOAD_FAIL';return;}
mermaid.initialize({startOnLoad:false,theme:'base',securityLevel:'loose',
 fontFamily:'system-ui,"Microsoft YaHei",sans-serif',
 themeVariables:{primaryColor:'#eef4ff',primaryTextColor:'#16305c',primaryBorderColor:'#7aa2d6',
 lineColor:'#7a8194',edgeLabelBackground:'#ffffff',fontSize:'13px',
 clusterBkg:'#f7f9fd',clusterBorder:'#c9d4e6',actorBkg:'#eef4ff',actorBorder:'#7aa2d6',
 actorTextColor:'#16305c',actorLineColor:'#55607a',usecaseBkg:'#ffffff',usecaseBorder:'#b9c4d6',
 usecaseTextColor:'#1a1a1a'}});
await mermaid.run({querySelector:'#d'});
const svg=document.querySelector('#d svg');
if(!svg){eb.textContent='NO_SVG';return;}
const t=[...svg.querySelectorAll('text, foreignObject div, foreignObject span')].map(x=>x.textContent.trim());
const uniq=[...new Set(t)];
eb.className='ok';
eb.textContent='RENDER_OK|svg='+(svg.getAttribute('viewBox')||'-')
 +'|labels(去重)='+uniq.length+'|labels(元素数)='+t.length
 +'|paths='+svg.querySelectorAll('path,line').length
 +'|nodes='+svg.querySelectorAll('.node').length
 +'|含包含(次)='+t.filter(x=>x.includes('包含')).length
 +'|含扩展(次)='+t.filter(x=>x.includes('扩展')).length
 +'|UC(去重)='+uniq.filter(x=>/^UC-/.test(x)).length
 +'|关系标签文本='+uniq.filter(x=>/包含|扩展/.test(x)).join(' / ');
}catch(e){eb.textContent='RENDER_FAIL|'+(e&&e.message?e.message:String(e));}})();
</script></body></html>`;
}

function extractBlocks(mdPath) {
  const t = fs.readFileSync(mdPath, "utf8");
  return [...t.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m, i) => ({ idx: i + 1, code: m[1] }));
}

(async function main() {
  const [libArg, ...targets] = process.argv.slice(2);
  if (!libArg || targets.length === 0) {
    console.error("用法: node 01-mermaid-render-check.js <mermaid库路径> <目标.md> [...]");
    process.exit(2);
  }
  const edge = findEdge();
  const libPath = path.resolve(libArg);
  if (!fs.existsSync(libPath)) { console.error("找不到 mermaid 库: " + libPath); process.exit(2); }
  const libName = path.basename(libPath);

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mermaid-check-"));
  fs.copyFileSync(libPath, path.join(workDir, libName));
  const PORT = 53917;
  const srv = await serve(workDir, PORT);
  const BASE = `http://127.0.0.1:${PORT}/`;

  let total = 0, passed = 0;
  for (const md of targets) {
    const blocks = extractBlocks(md);
    for (const b of blocks) {
      total++;
      const htmlName = `block_${b.idx}.html`;
      fs.writeFileSync(path.join(workDir, htmlName), pageFor(b.code, libName));
      let out = "";
      try {
        // 必须用异步 execFile：execFileSync 会阻塞本进程的事件循环，
        // 导致同一进程内的静态服务器无法响应请求，Edge 一直等待直至超时。
        const r = await execFileAsync(edge, ["--headless=new", "--disable-gpu", "--no-sandbox",
          "--virtual-time-budget=25000", "--dump-dom", BASE + htmlName],
          { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120000,
            killSignal: "SIGKILL" });
        out = typeof r === "string" ? r : (r.stdout || "");
      } catch (e) {
        out = typeof e.stdout === "string" ? e.stdout : (e.stdout && e.stdout.toString()) || "";
      }
      const m = out.match(/<div id="err"[^>]*>([\s\S]*?)<\/div>/);
      const status = m ? m[1].replace(/<[^>]+>/g, "").trim() : "NO_ERR_DIV";
      const ok = status.startsWith("RENDER_OK");
      if (ok) passed++;
      console.log(`${ok ? "PASS" : "FAIL"}  ${path.basename(md)}  图${b.idx}  ${status.slice(0, 400)}`);
    }
  }
  srv.close();
  fs.rmSync(workDir, { recursive: true, force: true });
  console.log(`\n=== 汇总 ===\n总图数 ${total}，通过 ${passed}，失败 ${total - passed}`);
  process.exit(total === passed ? 0 : 1);
})();
