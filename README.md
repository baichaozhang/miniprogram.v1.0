# 任务脉搏（TaskPulse）— 个人与团队任务管理微信小程序

一款基于**原生微信小程序 + 微信云开发（当前默认运行模式）**的任务管理小程序，支持个人任务、团队协作、任务状态管理、到期提醒、逾期提醒和微信订阅消息。

> **当前项目配置说明**
>
> 仓库当前配置启用微信云开发：`miniprogram/config/env.js` 中 `useCloud: true`，并已配置云环境 ID 和两种订阅消息模板 ID。请以仓库中的实际配置为准，不要按照旧版本地 Mock 默认模式的说明操作，也不要随意覆盖现有环境配置。

## 核心功能

1. **个人与团队任务工作台（`pages/index/index`）**
   - 展示待处理、即将到期、已逾期和已完成任务统计。
   - 存在逾期任务时显示提示，并支持快速筛选。
   - 支持按全部、个人、团队、已逾期、已完成筛选及关键词搜索。
   - 支持查看任务优先级、截止时间和倒计时，并可更新任务状态。

2. **团队协作（`pages/teams/teams`、`pages/team-detail/team-detail`）**
   - 创建团队、通过邀请码加入团队。
   - 查看团队成员和团队任务情况。
   - 在团队任务中指定负责人。

3. **任务创建、编辑与详情（`pages/task-form/task-form`、`pages/task-detail/task-detail`）**
   - 支持个人任务和团队任务。
   - 支持优先级、截止日期和时间设置。
   - 支持不提醒、截止时提醒、提前 15 分钟、30 分钟、1 小时或 1 天提醒。
   - 支持逾期提醒开关、任务状态流转和团队任务协作备注。

4. **提醒中心与订阅消息（`pages/profile/profile`、`cloudfunctions/checkReminders`）**
   - 提供站内提醒列表和未读角标。
   - 云函数 `checkReminders` 配置为每 5 分钟定时执行，扫描未完成任务并生成站内提醒。
   - 配置订阅消息模板后，云函数会尝试发送任务到期和逾期订阅消息。

## 当前运行环境

项目使用原生微信小程序和微信云开发：

- 小程序代码目录：`miniprogram/`（由 `project.config.json` 中的 `miniprogramRoot` 指定）。
- 云函数目录：`cloudfunctions/`（由 `project.config.json` 中的 `cloudfunctionRoot` 指定）。
- 微信小程序 AppID 已配置在 `project.config.json`。
- 云开发环境 ID 和订阅消息模板 ID 配置在 `miniprogram/config/env.js`。
- 小程序启动时通过 `wx.cloud.init` 初始化配置的云环境。
- `taskManager` 云函数处理用户、任务、团队及通知相关业务。
- `checkReminders` 云函数负责定时提醒；其订阅消息模板 ID 通过云函数环境变量 `TEMPLATE_REMINDER` 和 `TEMPLATE_OVERDUE` 读取。

仓库还保留本地 Mock/Storage 兼容实现，但它不是当前默认运行模式。只有在明确需要本地演示或排查时，才考虑将 `miniprogram/config/env.js` 中的 `useCloud` 临时设为 `false`。切换后会使用本地 Storage 和示例数据，不会访问当前云端任务数据。不要将这种临时切换作为正式部署配置提交。

## 微信开发者工具运行

1. 使用微信开发者工具选择「导入项目」。
2. 选择仓库根目录（其中包含 `project.config.json`）。
3. 确认使用项目中已配置的小程序 AppID；不要用无关 AppID 覆盖现有配置。
4. 确认 `miniprogram/config/env.js` 中的 `useCloud` 为 `true`，且 `cloudEnvId` 指向预期的云开发环境。
5. 在微信开发者工具中编译和预览。若云开发环境、数据库权限或云函数尚未部署完成，相关云端功能将无法正常工作。

## 云开发部署与配置

如果需要在新的云环境部署本项目，或重新部署云函数，请按以下步骤检查：

1. 在微信开发者工具中开通或选择目标云开发环境，并确认其环境 ID。
2. 检查 `miniprogram/config/env.js` 中的 `cloudEnvId` 是否指向该环境。不要把真实环境配置随意改成占位值。
3. 在目标云开发环境中准备以下数据库集合：
   - `users`
   - `tasks`
   - `teams`
   - `notifications`
4. 部署 `cloudfunctions/taskManager` 云函数。
5. 部署 `cloudfunctions/checkReminders` 云函数，并确认其定时触发器已创建。触发器配置位于 `cloudfunctions/checkReminders/config.json`，当前配置为每 5 分钟执行一次。
6. 在微信公众平台申请并核对任务到期提醒、任务逾期提醒两种订阅消息模板。前端模板 ID 配置在 `miniprogram/config/env.js` 的 `subscribeTemplates` 中。
7. 在云函数 `checkReminders` 的运行环境中配置：
   - `TEMPLATE_REMINDER`：任务到期提醒模板 ID。
   - `TEMPLATE_OVERDUE`：任务逾期提醒模板 ID。
8. 重新编译小程序，并分别验证登录、任务读写、团队协作、站内通知和订阅消息提醒。

> 注意：前端配置中的模板 ID 与云函数环境变量是两处独立配置，需要分别核对。用户是否收到微信订阅消息，还取决于用户授权状态及微信平台规则。部署云函数或配置数据库前，请确认目标云环境，避免误操作现有正式数据。

## 本地 Mock 模式（可选）

项目保留本地 Storage 和示例数据，供开发排查或演示使用。需要临时使用时，可将 `miniprogram/config/env.js` 中的 `useCloud` 设为 `false`，再重新编译。

- 本地模式使用本地存储，不会读取或更新云端任务、团队和通知数据。
- 示例数据由本地 Storage 初始化逻辑提供；本地演示邀请码不代表云端团队邀请码。
- 切回云开发时，将 `useCloud` 恢复为 `true`，并确认 `cloudEnvId`、模板 ID 和云函数部署状态正确。

## 项目结构

```
.
├── miniprogram/                 # 微信小程序前端
│   ├── config/env.js            # 云开发/本地模式及前端模板配置
│   ├── pages/                   # 任务、团队、任务详情、提醒等页面
│   ├── services/                # 任务、用户、提醒、存储等业务服务
│   └── utils/                   # 日期等工具
├── cloudfunctions/
│   ├── taskManager/             # 用户、任务、团队和通知业务
│   └── checkReminders/          # 定时提醒与订阅消息
├── project.config.json          # 微信开发者工具项目配置
└── README.md
```
