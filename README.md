# 任务脉搏（TaskPulse）— 个人与团队任务管理微信小程序

一款基于**原生微信小程序 + 微信云开发 / 本地 Mock 双模式**的任务管理小程序，支持个人任务、团队协作任务、到期前提醒、任务逾期自动提醒及微信订阅消息推送。

## 核心功能

1. **个人与团队任务工作台（`pages/index/index`）**
   - 顶部数据概览：待处理、即将到期、已逾期、已完成统计。
   - **逾期置顶警示横幅**：存在逾期任务时自动高亮提示，点击一键筛选。
   - 支持按「全部 / 个人 / 团队 / 已逾期 / 已完成」筛选及关键词搜索。
   - 列表支持一键勾选完成、查看优先级与倒计时/逾期时长。

2. **团队协作（`pages/teams/teams`、`pages/team-detail/team-detail`）**
   - 创建新团队、通过邀请码加入团队（内置演示邀请码：`DEV2026`、`MKT8888`）。
   - 查看团队成员、任务总览、完成率与逾期数统计。
   - 在团队内直接分配任务并指定负责人。

3. **任务创建、编辑与详情协作（`pages/task-form/task-form`、`pages/task-detail/task-detail`）**
   - 支持个人任务 / 团队任务切换、优先级（高/中/低）、截止日期与时间选择。
   - **到期前提醒**：不提醒 / 截止时 / 提前 15 分钟 / 30 分钟 / 1 小时 / 1 天。
   - **逾期自动提醒开关**：超期未完成自动触发逾期提醒。
   - 任务详情页支持状态流转（待办 → 进行中 → 已完成）与团队协作进度备注。

4. **提醒中心与云端定时推送（`pages/profile/profile`、`cloudfunctions/checkReminders`）**
   - 站内提醒收件箱（区分「到期提醒」「逾期提醒」「团队动态」），TabBar 自动展示未读角标。
   - 本地演示模式下，打开或切回前台自动扫描到期/逾期任务并生成提醒；也可点击「立即检查逾期」手动触发。
   - 云开发模式下，云函数 `checkReminders` 每 5 分钟定时扫描并发送微信订阅消息。

## 快速开始（本地演示模式，开箱即用）

1. 打开**微信开发者工具**，选择「导入项目」。
2. 项目目录选择本仓库根目录（包含 `project.config.json`）。
3. 默认 `miniprogram/config/env.js` 中 `useCloud: false`，无需配置 AppID 或云环境即可直接编译预览完整功能与演示数据。

## 切换至微信云开发模式（正式环境）

1. 在 `project.config.json` 中将 `appid` 替换为您的真实小程序 AppID。
2. 在微信开发者工具中开通「云开发」，创建云环境并获取环境 ID。
3. 在云开发控制台创建以下 4 个数据库集合：`users`、`tasks`、`teams`、`notifications`。
4. 右键 `cloudfunctions/taskManager` 和 `cloudfunctions/checkReminders`，分别选择「上传并部署：云端安装依赖」（`checkReminders` 会自动启用每 5 分钟执行一次的定时触发器）。
5. 在微信公众平台申请「任务到期提醒」「任务逾期提醒」订阅消息模板，并在 `miniprogram/config/env.js` 中：
   - 将 `useCloud` 设为 `true`
   - 填入 `cloudEnvId` 与 `subscribeTemplates` 模板 ID
   - 在云函数 `checkReminders` 的环境变量中配置 `TEMPLATE_REMINDER` 和 `TEMPLATE_OVERDUE`。
