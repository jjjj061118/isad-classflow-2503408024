/**
 * A4 界面实测：Edge 无头浏览器 + 本地静态服务器 + 本地 mock，驱动真实 DOM 完成统计与导出
 * 运行：node 05-实施成果/test/a4-ui-check.js
 * 输出：每题人数/占比/正确率/空状态与 CSV 导出首两行（数据均为占位符）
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

srv.listen(53922, "127.0.0.1", async () => {
  let out = "";
  try {
    const r = await execFileAsync(edge, ["--headless=new", "--disable-gpu", "--no-sandbox",
      "--virtual-time-budget=8000", "--dump-dom", "http://127.0.0.1:53922/test/a4-ui-harness.html"],
      {encoding:"utf8", maxBuffer: 32 * 1024 * 1024, timeout: 60000, killSignal:"SIGKILL"});
    out = typeof r === "string" ? r : (r.stdout || "");
  } catch(e){ out = (e.stdout && e.stdout.toString()) || ""; }
  const m = out.match(/<pre id="a4-result">([\s\S]*?)<\/pre>/);
  if(!m){ console.log("NO_RESULT"); process.exitCode = 1; }
  else {
    const text = m[1].replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&").replace(/&quot;/g,'"');
    console.log(text);
    const ok = text.includes("TEACHER_Q_COUNT=3")
      && text.includes("Q12_TABLE_ROWS=4") && text.includes("Q12_HAS_RATE=40.0%")
      && text.includes("Q12_HAS_KEY=A") && text.includes("Q12_HAS_DUP=YES")
      && text.includes("CSV_HEAD=题号,题干,选项,选择人数,占比,是否正确,作答总数")
      && text.includes("CSV_FIRST=12,需求分析阶段的核心产出是什么？,A. 需求规格说明书,2,40.0%,是,5")
      && text.includes("CSV_BOM=YES") && text.includes("统计-题目12.csv")
      && text.includes("Q13_TABLE_ROWS=5") && text.includes("Q13_HAS_RATE=66.7%") && text.includes("Q13_UNDEFINED=NO")
      && text.includes("Q99_EMPTY=YES") && text.includes("Q99_WITHDRAWN=YES") && text.includes("Q99_ERROR=NO");
    console.log("\n=== A4 界面实测 ===\n" + (ok ? "PASS" : "FAIL"));
    process.exitCode = ok ? 0 : 1;
  }
  srv.close();
});
