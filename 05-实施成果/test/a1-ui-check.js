/**
 * A1 界面实测：Edge 无头浏览器 + 本地静态服务器，驱动真实 DOM 完成导入流程
 * 运行：node 05-实施成果/test/a1-ui-check.js
 * 输出：预览汇总、逐行高亮标记、导入完成汇总（数据均为占位符）
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);

const ROOT = path.resolve(__dirname, "..");
const EDGE_CANDIDATES = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe"
];
const edge = EDGE_CANDIDATES.find(p => fs.existsSync(p));
if(!edge){ console.error("未找到 Edge"); process.exit(2); }

const MIME = {".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".css":"text/css; charset=utf-8"};
const srv = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "");
  const file = path.join(ROOT, rel);
  if(!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()){
    res.writeHead(404); res.end("not found"); return;
  }
  res.writeHead(200, {"Content-Type": MIME[path.extname(file)] || "application/octet-stream",
                      "Connection": "close", "Cache-Control": "no-store"});
  res.end(fs.readFileSync(file));
});

srv.listen(53921, "127.0.0.1", async () => {
  let out = "";
  try {
    const r = await execFileAsync(edge, ["--headless=new", "--disable-gpu", "--no-sandbox",
      "--virtual-time-budget=6000", "--dump-dom", "http://127.0.0.1:53921/test/a1-ui-harness.html"],
      {encoding:"utf8", maxBuffer: 32 * 1024 * 1024, timeout: 60000, killSignal:"SIGKILL"});
    out = typeof r === "string" ? r : (r.stdout || "");
  } catch(e){ out = (e.stdout && e.stdout.toString()) || ""; }
  const m = out.match(/<pre id="a1-result">([\s\S]*?)<\/pre>/);
  if(!m){ console.log("NO_RESULT"); process.exitCode = 1; }
  else {
    const text = m[1].replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&").replace(/&quot;/g,'"');
    console.log(text);
    const ok = text.includes("成功 5 行 / 跳过 4 行") && text.includes("导入汇总：成功 5 行 / 跳过 4 行");
    console.log("\n=== A1 界面实测 ===\n" + (ok ? "PASS" : "FAIL"));
    process.exitCode = ok ? 0 : 1;
  }
  srv.close();
});
