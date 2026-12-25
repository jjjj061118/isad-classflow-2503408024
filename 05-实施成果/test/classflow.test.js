/**
 * A1 名单导入健壮性 · 纯函数自动化验证（FR-14 / NFR-07 载体，D6 可扩展）
 * 运行：node 05-实施成果/test/classflow.test.js
 * 说明：示例学号均为占位符 2503408xxx，不含任何真实学号或姓名。
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.resolve(__dirname, "..", "classflow.js");
const sandbox = {
  document: { addEventListener: function(){} },
  localStorage: { getItem: function(){ return null; }, setItem: function(){} },
  sessionStorage: { getItem: function(){ return null; }, setItem: function(){} },
  console: console
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(SRC, "utf8"), sandbox, { filename: "classflow.js" });
const CF = sandbox.window.ClassFlow;

let pass = 0, fail = 0;
function assert(cond, label, detail){
  if(cond){ pass++; console.log("PASS  " + label); }
  else { fail++; console.log("FAIL  " + label + (detail ? "  -> " + detail : "")); }
}

/* 构造测试数据：序号,学号,姓名,专业；含重复、非法、空专业、空行、带连字符学号 */
const CSV = [
  "序号,学号,姓名,专业",
  "1,2503408001,张三,信息资源管理",
  "2,2503408002,李四,",
  "3,2503408001,王五,档案学",
  "4,123,赵六,图书馆学",
  "5,2503408003,钱七,信息资源管理",
  "6,,,",
  "7,2503408004- ,孙八,",
  "8,2503408002,周九,档案学",
  "9,2503408005,吴十,图书馆学"
].join("\n");

const parsed = CF.parseText(CSV);
const mapping = CF.guessMapping(parsed);
assert(parsed.rows.length === 9, "T01 解析后数据行 = 9（不含表头）", parsed.rows.length);
assert(parsed.headerOffset === 1, "T02 表头偏移 headerOffset = 1", parsed.headerOffset);
assert(mapping.学号 === 1 && mapping.姓名 === 2 && mapping.专业 === 3, "T03 列映射自动识别正确", JSON.stringify(mapping));

const r = CF.validateRosterRows(parsed.rows, mapping, {});
assert(r.accepted.length === 5, "T04 成功 5 行", "accepted=" + r.accepted.length);
assert(r.skipped.length === 4, "T05 跳过 4 行", "skipped=" + r.skipped.length);
assert(r.skipped.filter(s => s.reasonCode === "duplicate_sid").length === 2, "T06 重复学号跳过 2 行");
assert(r.skipped.filter(s => s.reasonCode === "invalid_sid").length === 1, "T07 学号格式非法跳过 1 行");
assert(r.skipped.filter(s => s.reasonCode === "empty").length === 1, "T08 空行跳过 1 行");
assert(r.skipped.some(s => s.index === 4 && s.reason.indexOf("第 4 行学号格式错误") === 0), "T09 非法学号给出第 4 行行号提示");
assert(r.skipped.some(s => s.index === 3 && s.reason.indexOf("第 3 行学号重复") === 0), "T10 重复学号给出第 3 行行号提示");

const defaulted = r.accepted.filter(a => a.normalized.专业 === "未填写");
assert(defaulted.length === 2 && defaulted.map(a => a.index).join(",") === "2,7", "T11 专业为空填「未填写」并标注 2 行",
  defaulted.map(a => a.index).join(","));
assert(defaulted.every(a => a.notes.some(n => n.indexOf("专业缺省") > -1)), "T12 专业缺省在 notes 中可标注供预览高亮");
assert(r.accepted.some(a => a.index === 7 && /^\d{8,12}$/.test(a.normalized.学号)), "T13 去空格/连字符后合法学号不误判");

const rf = CF.validateRosterRows(parsed.rows, mapping, {force:true});
assert(rf.accepted.length === 8 && rf.skipped.length === 1, "T14 强制导入接受 8 行、仅跳过空行");
assert(rf.accepted.some(a => a.index === 4 && a.notes.some(n => n.indexOf("强制导入") > -1)), "T15 强制导入保留警告标记");

const ra = CF.validateRosterRows(parsed.rows, mapping, {existingSids:["2503408001"]});
assert(ra.accepted.length === 4 && ra.skipped.length === 5, "T16 追加模式与已有学号重复被拦截");

/* 回归基线：仅映射姓名列时不得误判 */
const nameOnly = CF.parseText("姓名,专业\n张三,档案学\n李四,图书馆学");
const nm = CF.guessMapping(nameOnly);
const rn = CF.validateRosterRows(nameOnly.rows, nm, {});
assert(rn.accepted.length === 2 && rn.skipped.length === 0, "T17 仅姓名列映射不误判正常数据");

/* 回归基线：JSON 与无表头 CSV 解析 */
const jsonParsed = CF.parseText(JSON.stringify({课程:"信息系统分析与设计", 更新时间:"", 学生:[{序号:1,学号:"2503408xxx",姓名:"张三",专业:"档案学",状态:"正常",备注:""}]}));
assert(jsonParsed.rows.length === 1 && jsonParsed.headerOffset === 0, "T18 JSON 名单解析兼容");
const noHeader = CF.parseText("1,2503408001,张三,信息资源管理");
assert(noHeader.hasHeader === false && noHeader.headerOffset === 0, "T19 无表头数据兼容");

/* NFR-01 性能：500 行解析 + 校验 <= 1000ms */
const bigRows = [];
for(let i = 1; i <= 500; i++) bigRows.push([i, "250340" + (8000 + i), "学生" + i, "信息资源管理"]);
const t0 = Date.now();
const rb = CF.validateRosterRows(bigRows, {序号:0, 学号:1, 姓名:2, 专业:3}, {});
const cost = Date.now() - t0;
assert(rb.accepted.length === 500 && cost <= 1000, "T20 500 行校验耗时 <= 1000ms", cost + "ms");

console.log("\n=== A1 汇总 ===\n断言 " + (pass + fail) + " 条，通过 " + pass + "，失败 " + fail);
process.exit(fail === 0 ? 0 : 1);
