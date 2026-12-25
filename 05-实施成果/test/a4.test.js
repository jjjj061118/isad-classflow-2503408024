/**
 * A4 答题统计增强 · 纯函数与接口契约自动化验证（FR-14 / NFR-02 / NFR-08 / NFR-10）
 * 运行：node 05-实施成果/test/a4.test.js
 * 说明：昵称均为占位符（同学A / 同学B…），不含任何真实学号或姓名。
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
function loadClassflow(){
  const sandbox = {
    document: { addEventListener: function(){} },
    localStorage: { getItem: function(){ return null; }, setItem: function(){} },
    sessionStorage: { getItem: function(){ return null; }, setItem: function(){} },
    console: console
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "classflow.js"), "utf8"), sandbox, { filename: "classflow.js" });
  return sandbox.window.ClassFlow;
}
const CF = loadClassflow();

let pass = 0, fail = 0;
function assert(cond, label, detail){
  if(cond){ pass++; console.log("PASS  " + label); }
  else { fail++; console.log("FAIL  " + label + (detail ? "  -> " + detail : "")); }
}
function csvRows(text){
  return text.replace(/^\ufeff/, "").trim().split("\r\n");
}
function sumPct(percents){
  return Math.round(percents.reduce(function(a, b){ return a + b; }, 0) * 10) / 10;
}

/* ---------- 1. 四选项基础统计（FR-05 / FR-06） ---------- */
const opts4 = ["需求规格说明书", "项目计划", "测试报告", "用户手册"];
const rows4 = [
  {choice:0, display_name:"同学A"}, {choice:0, display_name:"同学B"},
  {choice:1, display_name:"同学C"}, {choice:2, display_name:"同学D"},
  {choice:3, display_name:"同学E"}
];
const b4 = CF.buildStatsCsv(rows4, opts4, {questionId:12, stem:"需求分析阶段的核心产出是什么？", answerIndex:0});
const s4 = b4.summary;
assert(s4.counts.join(",") === "2,1,1,1", "T01 各选项人数 = 2,1,1,1", s4.counts.join(","));
assert(s4.percents.join(",") === "40,20,20,20", "T02 各选项占比 = 40/20/20/20", s4.percents.join(","));
assert(sumPct(s4.percents) === 100, "T03 各选项占比之和 = 100.0%", sumPct(s4.percents));
assert(s4.total === 5 && s4.correctRate === 40, "T04 正确率 = 40.0%（2 ÷ 5）", s4.correctRate);
assert(s4.answerIndex === 0 && s4.answerKnown === true, "T05 标准答案下标 = 0");

/* ---------- 2. CSV 固定 7 列、BOM、零个人标识（FR-07 / NFR-10） ---------- */
const c4 = csvRows(b4.csv);
assert(b4.csv.charCodeAt(0) === 0xFEFF, "T06 CSV 以 UTF-8 BOM 开头");
assert(c4[0] === "题号,题干,选项,选择人数,占比,是否正确,作答总数", "T07 CSV 表头固定 7 列", c4[0]);
assert(c4.length === 5, "T08 CSV = 1 行表头 + 4 行选项", c4.length);
assert(c4[1] === '12,需求分析阶段的核心产出是什么？,A. 需求规格说明书,2,40.0%,是,5', "T09 CSV 首行数值与正确标记一致", c4[1]);
assert(!/同学A|同学B|display_name|学号|姓名/.test(b4.csv), "T10 CSV 不含任何个人标识列或昵称");

/* ---------- 3. 5 选项动态桶数（FR-05 / P-04 越界修复） ---------- */
const opts5 = ["A项", "B项", "C项", "D项", "E项"];
const rows5 = [{choice:4, display_name:"同学A"}, {choice:2, display_name:"同学B"}, {choice:4, display_name:"同学C"}];
const b5 = CF.buildStatsCsv(rows5, opts5, {questionId:13, stem:"多选一（五选项）", answerIndex:4});
assert(b5.summary.counts.length === 5, "T11 5 选项生成 5 个桶", b5.summary.counts.length);
assert(b5.summary.counts.join(",") === "0,0,1,0,2", "T12 选项 E 得 2 票且不再 undefined", b5.summary.counts.join(","));
assert(b5.summary.correctRate === 66.7, "T13 正确率 = 66.7%（2 ÷ 3）", b5.summary.correctRate);
assert(sumPct(b5.summary.percents) === 100, "T14 5 选项占比之和 = 100.0%", sumPct(b5.summary.percents));
assert(b5.csv.indexOf("E. E项,2,66.7%,是,3") > -1, "T15 CSV 含 E 选项行");

/* ---------- 4. 最大余数法：避免四舍五入导致占比之和 ≠ 100% ---------- */
const rows3 = [{choice:0}, {choice:1}, {choice:2}];
const b3 = CF.buildStatsCsv(rows3, opts4, {questionId:14, stem:"三份作答", answerIndex:0});
assert(sumPct(b3.summary.percents) === 100, "T16 1/3 三桶占比之和恰为 100.0%", b3.summary.percents.join(","));

/* ---------- 5. 空状态（FR-08） ---------- */
const b0 = CF.buildStatsCsv([], opts4, {questionId:15, stem:"无人作答", answerIndex:1});
assert(b0.summary.total === 0 && b0.summary.correctRate === null, "T17 无作答时不报错、正确率为 null");
assert(csvRows(b0.csv).length === 2 && b0.csv.indexOf("（暂无作答）") > -1, "T18 空状态 CSV 含表头与空状态说明");
assert(b0.csv.charCodeAt(0) === 0xFEFF, "T19 空状态 CSV 仍带 BOM");

/* ---------- 6. 标准答案缺失 / 越界（FR-06 / FR-11） ---------- */
const bNoKey = CF.buildStatsCsv(rows4, opts4, {questionId:16, stem:"无标准答案", answerIndex:null});
assert(bNoKey.summary.correctRate === null && bNoKey.summary.answerKnown === false, "T20 答案缺失时 correctRate = null");
assert(bNoKey.csv.indexOf("标准答案未设置") > -1, "T21 CSV 标注「标准答案未设置」");
const bBadKey = CF.buildStatsCsv(rows4, opts4, {questionId:17, stem:"答案越界", answerIndex:9});
assert(bBadKey.summary.correctRate === null, "T22 answer_index 越界时不臆造正确率");

/* ---------- 7. 越界作答与重复作答提示（FR-05 / FR-13） ---------- */
const rowsDup = [
  {choice:0, display_name:"同学A"}, {choice:0, display_name:"同学A"},
  {choice:1, display_name:"同学B"}, {choice:9, display_name:"同学C"}
];
const bDup = CF.buildStatsCsv(rowsDup, opts4, {questionId:18, stem:"含重复与越界", answerIndex:0});
assert(bDup.summary.invalidCount === 1 && bDup.summary.total === 4, "T23 越界 choice=9 计入 total 但不计入选项桶");
assert(sumPct(bDup.summary.percents.concat([bDup.summary.invalidPercent])) === 100, "T24 含越界桶时占比之和仍为 100.0%");
assert(bDup.csv.indexOf("越界作答,1,25.0%,否,4") > -1, "T25 CSV 输出越界作答行");
assert(bDup.summary.duplicateRows === 2 && bDup.summary.duplicateNames === 1, "T26 重复作答提示计数 = 2 条 / 1 昵称");
assert(!/同学A/.test(bDup.csv), "T27 重复作答昵称不进入 CSV");

/* ---------- 8. CSV 特殊字符转义 ---------- */
const bEsc = CF.buildStatsCsv([{choice:0}], ["含,逗号", '含"引号'], {questionId:19, stem:"标题,含逗号", answerIndex:0});
assert(bEsc.csv.indexOf('"19,标题,含逗号"') === -1 && bEsc.csv.indexOf('"标题,含逗号"') > -1, "T28 含逗号题干被正确加引号转义");
assert(bEsc.csv.indexOf('"B. 含""引号"') > -1, "T29 含双引号选项被正确转义");

/* ---------- 9. 性能（NFR-02：≤ 2 秒 / 500 条答卷） ---------- */
const big = [];
for(let i = 0; i < 500; i++) big.push({choice:i % 4, display_name:"同学" + (i % 40)});
const t0 = Date.now();
const bBig = CF.buildStatsCsv(big, opts4, {questionId:20, stem:"500 份答卷基准", answerIndex:0});
const cost = Date.now() - t0;
assert(bBig.summary.total === 500 && cost <= 2000, "T30 500 条答卷统计 + CSV <= 2000ms", cost + "ms");

/* ---------- 10. classflow-cloud.js：API-N1 角色分支与只读约束（NFR-08 / SEC-P3） ---------- */
function loadCloud(){
  const captured = [];
  const sandbox = {
    document: { createElement: function(){ return {}; }, head: { appendChild: function(){} } },
    localStorage: { getItem: function(){ return null; }, setItem: function(){}, removeItem: function(){} },
    console: console,
    Promise: Promise,
    WorkBuddyCloud: {
      createWorkBuddyCloud: function(){
        return { database: { from: function(table){
          return {
            select: function(cols){ captured.push({table:table, op:"select", cols:cols}); return this; },
            eq: function(){ return this; }, gt: function(){ return this; },
            order: function(){ return this; }, limit: function(){ return Promise.resolve({data:[]}); }
          };
        }}};
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.__captured = captured;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "classflow-cloud.js"), "utf8"), sandbox, { filename: "classflow-cloud.js" });
  return sandbox;
}
(async function(){
  const c1 = loadCloud();
  c1.window.ClassFlowCloud.setIdentity("student", "ISAD", "同学A");
  await c1.window.ClassFlowCloud.fetchQuestions(0);
  await c1.window.ClassFlowCloud.fetchQuestions(0, true);
  assert(c1.__captured.length === 2 && c1.__captured.every(x => x.table === "cf_questions" && x.op === "select"),
    "T31 学生端仅触发 cf_questions 只读 select");
  assert(c1.__captured.every(x => x.cols.indexOf("answer_index") === -1),
    "T32 学生端即使请求 includeAnswer=true 也拿不到 answer_index", JSON.stringify(c1.__captured.map(x=>x.cols)));

  const c2 = loadCloud();
  c2.window.ClassFlowCloud.setIdentity("teacher", "ISAD", "教师A");
  await c2.window.ClassFlowCloud.fetchQuestions(0, true);
  assert(c2.__captured[0].cols.indexOf("answer_index") > -1,
    "T33 教师端显式请求可只读取回 answer_index", c2.__captured[0].cols);
  const cloudSrc = fs.readFileSync(path.join(ROOT, "classflow-cloud.js"), "utf8");
  const fnBody = cloudSrc.slice(cloudSrc.indexOf("function fetchQuestions"), cloudSrc.indexOf("function withdrawQuestion"));
  assert(!/\.insert\(|\.update\(|\.delete\(/.test(fnBody), "T34 fetchQuestions 分支未新增任何云端写调用（NFR-08）");

  console.log("\n=== A4 汇总 ===\n断言 " + (pass + fail) + " 条，通过 " + pass + "，失败 " + fail);
  process.exitCode = fail ? 1 : 0;
})();
