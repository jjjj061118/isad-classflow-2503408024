# D2 §1.2 用例图 · Mermaid 源码留档

> 本文件是 `../02-需求分析.md` §1.2 用例图 Mermaid 源码的**独立留档**，内容与正文**逐字一致**。
> 留档目的：即使正文被单独复制到其他环境，本源码仍可独立渲染与比对；也可直接粘贴进 <https://mermaid.live> 在线预览。
> **实测状态**：Mermaid v11.17.2 ✔ PASS ／ Mermaid v13.x ✔ PASS（详见 `03-渲染验证日志.md`）

---

```mermaid
flowchart LR
    S(["学生 Student"])
    T(["教师 Teacher"])
    A(["系统管理员 Admin"])

    subgraph CF["ClassFlow 系统边界（静态站 + 云端三表）"]
        direction LR
        subgraph G1["A1 名单与考勤（本期重点）"]
            UC01("UC-01<br/>导入选课名单")
            UC02("UC-02<br/>确认列映射与数据校验")
            UC19("UC-19<br/>强制导入跳过校验")
            UC03("UC-03<br/>标记考勤状态")
            UC04("UC-04<br/>生成并导出名单 JSON")
            UC05("UC-05<br/>提交名单到代码仓库")
            UC17("UC-17<br/>校验仓库写入凭据")
        end
        subgraph G2["课堂互动"]
            UC06("UC-06<br/>进入课堂互动")
            UC21("UC-21<br/>切换课堂身份")
            UC16("UC-16<br/>校验教师身份")
            UC07("UC-07<br/>发送弹幕")
            UC08("UC-08<br/>发布随堂题目")
            UC20("UC-20<br/>设置题目解析说明")
            UC12("UC-12<br/>管理弹幕与题目")
        end
        subgraph G3["A4 答题统计（本期重点）"]
            UC09("UC-09<br/>提交作答")
            UC22("UC-22<br/>识别重复作答")
            UC10("UC-10<br/>查看答题统计")
            UC18("UC-18<br/>读取题目标准答案")
            UC11("UC-11<br/>导出统计 CSV")
        end
        subgraph G4["管理与运维"]
            UC13("UC-13<br/>维护云端表结构与接口配置")
            UC14("UC-14<br/>发布站点版本")
            UC15("UC-15<br/>管理仓库写入凭据")
        end
    end

    S --> UC06
    S --> UC07
    S --> UC09

    T --> UC01
    T --> UC03
    T --> UC04
    T --> UC05
    T --> UC06
    T --> UC08
    T --> UC10
    T --> UC11
    T --> UC12

    A --> UC13
    A --> UC14
    A --> UC15

    UC01 -. 包含 include .-> UC02
    UC01 -. 扩展 extend .-> UC19
    UC05 -. 包含 include .-> UC17
    UC06 -. 包含 include .-> UC16
    UC06 -. 扩展 extend .-> UC21
    UC08 -. 包含 include .-> UC16
    UC08 -. 扩展 extend .-> UC20
    UC10 -. 包含 include .-> UC18
    UC10 -. 扩展 extend .-> UC22
    UC11 -. 包含 include .-> UC10
    UC12 -. 包含 include .-> UC16
```
