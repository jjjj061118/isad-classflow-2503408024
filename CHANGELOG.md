# CHANGELOG

> ClassFlow v1.0 → v1.1.0 增量优化改动记录（对应 D5「任务 C 版本管理与数据留存」）。
> 基线：教师发放的 ClassFlow v1.0（静态站 + 原生 JS + 云端三表，`DSDH-Python/ISAD` main 分支）。本次在自建仓库增量开发，未改线上生产分支。

---

## [v1.1.0] - 2026-12-25

**主题**：主选改进项 **A1 名单导入健壮性 + A4 答题统计增强**（各 8 分），并保留 v1.0 五类原有功能（名单导入 / 考勤标记 / 上传 / 弹幕 / 练习）。

### Added（新增）

| 位置 | 内容 |
| --- | --- |
| `classflow.js` | `validateRosterRows(rows, mapping, options)` 纯函数（API-N2）：重复学号检测、学号格式校验、专业缺省、强制导入开关 |
| `classflow.js` | `normalizeSid()`：学号去空格与连字符规范化（修复 BUG-03 口径） |
| `classflow.js` | `renderPreviewBody()`：预览表逐行渲染（含「校验结论」列） |
| `classflow.js` | `buildStatsCsv(rows, options, meta)` 纯函数（API-N3）：动态选项桶数、最大余数法占比、正确率、7 列 UTF-8 BOM CSV、零个人标识 |
| `classflow.js` | `exportStatsCsv()`（API-N4）：复用 `downloadJson()` 的 Blob 方案，含 `blob:` 校验与回退 |
| `style.css` | 校验高亮样式：通过 / 专业缺省 / 重复学号 / 学号非法四种底色，复用 `.cf-*` 既有体系 |
| `test/` | `classflow.test.js`（A1 纯函数 20 断言）、`a4.test.js`（A4 纯函数与 API-N1 角色分支契约 34 断言）、`a1-ui-harness.html`、`a4-ui-harness.html`、`a1-ui-check.js`、`a4-ui-check.js`（Edge 无头 DOM 实测） |
| `05-实施成果/教师验收演示.html` | 单页统一演示（A1+A4 整合，本地 mock 云端层，一键跑通 / 重置） |

### Changed（变更）

| 位置 | 内容 |
| --- | --- |
| `classflow.js` | `parseRosterText()` 增量返回 `headerOffset`（表头物理行偏移），其余解析逻辑不变 |
| `classflow.js` | `confirmImport()` 复用 `validateRosterRows` 校验结果，预览与入库口径不可能分歧 |
| `classflow.js` | `showImportSuccess(added, skipped, json)` 增 `skipped` 可选参数，兼容旧调用 |
| `classflow.js` | `showStats()`：由固定 4 桶改为 `parseOptions()` 动态桶数，新增正确率、空状态与重复作答教学提示 |
| `classflow.js` | `wireFoot()` 增 `exportStats` 分支 |
| `classflow-cloud.js` | `fetchQuestions(sinceId, includeAnswer)`（API-N1）：仅 `includeAnswer === true && role === "teacher"` 时 `select` 补 `answer_index`；学生端返回列与 v1.0 完全一致；**不新增任何 insert/update/delete，云端写调用保持 0** |

### Fixed（修复）

| 编号 | 缺陷 | 修复方式 |
| --- | --- | --- |
| BUG-01 | CSV 导出有「已导出」提示但浏览器未落盘 | `exportStatsCsv()` 增 `blob:` 校验、非 blob 回退 `data:text/csv;charset=utf-8,...`、revoke 延迟 60000 ms、异常清理 DOM 返回 false；`a4-ui-harness.html` 改为包装原生 `URL.createObjectURL` |
| BUG-03 | 带连字符 / 空格学号以原始形态落库，重复判定失效 | `validateRosterRows` 将 `normalized.学号` 统一为 `sidKey || sid` 后复验 |

### 已知未修复（如实披露，登记留后续）

| 编号 | 缺陷 | 处置 |
| --- | --- | --- |
| BUG-02 | 教师端题目列表与学生端选项按钮在 ≥5 选项时显示 `undefined`（`"ABCD"[i]` 固定映射） | 不在本期 A1+A4 范围，未修复 |
| BUG-04 | 非法考勤状态被静默归为「正常」，与 D2 TC-05 预期不一致 | 待确认方案 A（改代码跳过）或 B（改需求口径） |

---

## 验证命令与结果

> 工作目录：`05-实施成果/`。六条命令全部退出码 0。

| 命令 | 结果 |
| --- | --- |
| `node --check classflow.js` | PASS（退出码 0） |
| `node --check classflow-cloud.js` | PASS（退出码 0） |
| `node test/classflow.test.js` | 20/20 PASS（含 T13 规范化学号、T16 追加模式、T20 500 行 ≤1000 ms） |
| `node test/a4.test.js` | 34/34 PASS（含 500 条 ≤2000 ms、学生端拿不到 `answer_index`、无新增写调用） |
| `node test/a1-ui-check.js` | PASS（9 行、成功 5 / 跳过 4：重复 2 · 非法 1 · 空行 1，专业缺省 2 行） |
| `node test/a4-ui-check.js` | PASS（#12 正确率 40.0%、#13 五选项 66.7%、#99 空状态、`CSV_BOM=YES`） |

**附加验证**：`教师验收演示.html` CDP 真机 9 截图 + 断言全部通过；敏感值 / 乱码扫描 0 命中；Mermaid 图经 `核验记录/01-mermaid-render-check.js` 在 v11.17.2 与 v13.x 双版本渲染 PASS。

---

## 命名一致性检查

- 编号体系全链路一致：痛点 `P-xx`、目标 `G-xx`、范围 `S/W-xx`、可行性 `F-xx`、风险 `R-xx`、里程碑 `M-xx`、需求 `FR-01~16`、非功能 `NFR-01~10`、用例 `UC-01~22`、测试用例 `TC-01~18`、缺陷 `BUG-01~04`、回归 `REG-01~07`。
- 新增契约 `API-N1`（`fetchQuestions` 扩列）、`API-N2`（`validateRosterRows`）、`API-N3`（`buildStatsCsv`）、`API-N4`（`exportStatsCsv`）与 D3 §3.4、D4 §4.1.4 定义一致。

## 调试输出清理

- 交付代码 `classflow.js` / `classflow-cloud.js` 无遗留 `console.log` 调试输出；测试脚本的输出为断言 / 实测结果，属预期输出。

## 过程化课堂数据入仓说明

- **本期未实施**课堂数据全量自动入仓（对应 D1 的 S-18 为 Could、W-04 为 Won't）。
- 现状链路：`选课名单.json` 经 GitHub Contents API 手动上传（`getOnlineSha()` → `putOnline()`）。
- 建议口径（写入 D4 §4.1.4，供教师决策）：学号脱敏、提交个人自建仓库分支、PAT 最小 scope、按课堂节点手动提交。

---

## 版本基线对照

| 文件 | v1.0 基线 | v1.1.0 |
| --- | --- | --- |
| `classflow.js` | 1143 行 | 1496 行（A1 后 1311 行，A4 后 1496 行） |
| `classflow-cloud.js` | 208 行 | 214 行（仅 `fetchQuestions` 角色分支） |
| `style.css` | 基线副本 | 新增校验高亮样式 |
| `test/` | — | 新增 6 个测试文件 |
| `教师验收演示.html` | — | 新增 835 行 |
