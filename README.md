# 智学题库学习系统 V1.0

**面向软考中级「网络工程师」的自托管刷题系统**——题库、组卷、判分、错题本、记忆曲线复习，一个人的完整刷题闭环。

服务端模板直出，无前端框架、无打包、无 hydration。唯一第三方依赖是 Express，数据库用 Node 内置的 `node:sqlite`；核心代码 3800 行 JavaScript 加 486 行手写 CSS。

内置 43 份历年真题卷（上午卷 16 份共 1200 题、下午卷 27 份共 118 个案例），另附 160 道自编题与一个示例科目。

![学习台](docs/screenshot-dashboard.png)

![登录页](docs/screenshot-login.png)

## 它解决什么问题

刷题软件大多只做「刷」：做完给个分数，然后就没有然后了。这个系统把「做过什么、错了什么、什么时候该再看一遍」串成一条线：

- **试卷**分上午卷（75 道单选，每题 1 分）与下午卷（案例分析，按题给分），两种作答界面不同
- **交卷即判分**：单选/多选/判断自动判，填空按标准答案比对，简答按关键词给分
- **错题本**自动归档，标记「已攻克」后才离开列表
- **记忆曲线**按 1 / 2 / 4 / 7 / 15 / 30 天排下一次复习，掌握度低的排前面
- **学习报告**把得分率、知识点掌握度、薄弱环节摊开看

## 功能

| 模块 | 学生 | 管理员 |
| --- | --- | --- |
| 题库 | 浏览、按知识点筛选、看解析 | 增删改题目与知识点 |
| 我的题库 | 自建科目/知识点/题目，设为公开或私有 | 同左 |
| 试卷 | 按上午/下午卷作答、续答、查看成绩单 | 自动组卷（题型配额）、手工组卷 |
| 错题本 | 归档、标记攻克 | — |
| 今日复习 | 按记忆曲线到期的知识点清单 | — |
| 学习报告 | 得分率趋势、知识点掌握度 | — |
| 用户管理 | — | 封禁/解封/改角色/重置口令/删除 |

权限模型：题目归属科目，科目有 `owner_id` 与 `visibility`（public / private）。

- 公开题库所有人可见可用
- 私有题库只对**建者本人与管理员**开放，学生之间完全隔离：别人的私有库既不出现在列表里，直链也返回 403，加知识点、改可见性、删库这些写接口一律不生效
- 管理员可见可管全部题库（练习入口与后台都是），这是为了能处理违规内容

判断集中在 `lib/access.js` 的 `canView` / `canEdit` / `listVisibleSubjects`，路由里一律走这几个函数，没有各页各写一套。这条边界有测试锁住：`test/access.js` 里同时断言「乙同学读不到也写不进」与「管理员能打开能管理」。

### AI 错题讲解（可选）

配了 `XAI_API_KEY` 后，错题本里每道题会多一个「让 Grok 讲讲」按钮，点一下由服务端调 xAI 生成针对性讲解，结果写进 `question_explanations` 表，同一道题只请求一次。**没配 key 时按钮不渲染、路由直接 404**，功能对使用者完全隐形。

调用相关：单用户每天 30 次、全站每分钟 10 次，超限返回错题本页附提示；密钥只从环境变量读，失败日志里也会把它涂掉。

这部分代码（`lib/explain.js`、`test/explain.js` 与对应的路由、模板改动）由 **Grok Build** 编写，维护者负责 review、补测试与集成。

## 技术栈

- **运行时**：Node.js 24（线上实测；`engines` 要求 ≥ 22.5，因为用到内置 `node:sqlite`）
- **Web**：Express 5，唯一的第三方依赖
- **数据库**：SQLite（WAL 模式），`node:sqlite` 的 `DatabaseSync`
- **页面**：服务端模板字符串直出，无前端框架、无打包、无 hydration
- **样式**：一份手写 CSS（486 行），全站靠 CSS 变量控制
- **鉴权**：`crypto.scryptSync` + 每用户独立盐，HttpOnly Cookie 会话，7 天过期

没有 React，没有 Tailwind，没有构建产物。`npm start` 就是全部。

## 快速开始

需要先装 [Node.js](https://nodejs.org) 24（最低 22.5，因为用到内置 `node:sqlite`）。

最省事的方式是双击启动脚本，它会检查 Node 版本、首次运行时自动装依赖、再开浏览器：

- Windows：双击 `启动系统.bat`
- Linux / macOS：`./start.sh`

手动跑也一样：

```bash
git clone https://github.com/1hhh1-heyiqing/zhixue.git zhixue
cd zhixue
npm install
npm start
# → http://127.0.0.1:3081
```

首次启动会自动建库：一个示例科目（计算机网络，33 题）、网络工程师题库（13 个知识点、160 道自编题），再灌入 `lib/data/real/` 下的真题解析产物（上午卷 16 份 1200 题、下午卷 27 份 118 例），并创建两个账号：

- `admin / admin123`（管理员）
- `student / student123`（学生）

> 这两个只是**本地开发**的默认口令，且只在数据库为空、第一次初始化时写入。线上部署请在首次启动前设好 `SEED_ADMIN_PASSWORD` / `SEED_STUDENT_PASSWORD`，或者启动后立刻轮换：
>
> ```bash
> node tools/rotate-password.js admin student
> ```
>
> 新口令只打印一次到终端，不落盘。演示入口 `/demo?t=<DEMO_TOKEN>` 不依赖任何口令。

## 自检

```bash
npm run check
```

两段：纯函数单测（判分规则、题型配额、记忆曲线）+ 端到端（另起临时库与临时进程，真实走一遍登录 → 开卷 → 交卷 → 成绩单 → 错题本 → 复习 → 报告 → 管理后台）。当前 55 + 45 项全绿。

## 目录

```
server.js            路由与启动（单文件，按分区注释）
lib/
  db.js              SQLite 连接与建表
  auth.js            口令哈希、会话、中间件
  security.js        限流、CSRF 同源校验、安全响应头
  paper.js           组卷、判分、选项配额
  learn.js           记忆曲线、错题本、掌握度
  grade.js           逐题判分规则（单选/多选/判断/填空/简答）
  access.js          科目可见性（public + 私有归属）
  seed.js            示例数据
  bank_ne*.js        网络工程师题库与真题灌库（幂等）
  data/real/         真题解析产物（JSON）
views/               页面模板（pages.js / manage.js / layout.js）
assets/              手写 CSS 与真题配图
test/                自检脚本（run.js 跑规则与流程，access.js 跑权限隔离）
tools/               真题解析脚本（PDF → JSON）与口令轮换
deploy/              线上部署用的 systemd / nginx 配置与自检脚本
```

## 部署要点

`deploy/` 下有四个文件：`setup-server.sh`（装 Node 24、建用户与 systemd 单元）、`nginx-zhixue.conf`（HTTPS 反代到 127.0.0.1:3081）、`zhixue-proxy.inc`（各个 location 里复用的反代头）、`postdeploy-check.sh`（上线后自检证书、权限与页面）。

线上必须设的环境变量：

```
COOKIE_SECURE=1        # Cookie 加 Secure，只在 https 下回传
DEMO_TOKEN=<随机串>     # 演示直登令牌，不设则 /demo 返回 404
REGISTER_OFF=1         # 关闭自助注册（演示环境建议开）
XAI_API_KEY=<可选>      # 配了才会出现「让 Grok 讲讲」，不配则整块功能隐形
```

演示环境想让学习台一进去就有内容，可以给演示账号灌一批真实作答记录（走系统自己的判分与记忆曲线，不是手写假数据，可重复执行）：

```bash
node tools/seed-demo-activity.js demo
```

## 安全设计

**口令怎么存**：数据库里只有 `pass_hash` 与 `pass_salt` 两列，都不含明文。注册或改口令时生成 16 字节随机盐，算 `scrypt(口令, 盐, 64 字节)`，存 hex 散列；登录时用同一盐重算再用 `timingSafeEqual` 定长比较。拿到整个 `zhixue.db` 也算不回原始口令，只能逐账号硬撞，而 scrypt 就是为拖慢这件事设计的。前端从头到尾不保存口令：只有 `<input type="password">` 这一个浏览器自带遮罩，不落 localStorage，也没有任何前端变量持有它。登录之后浏览器 Cookie 里是 24 字节随机 `zx_sid`，`sessions` 表里只记它对应的用户与过期时间，跟口令无关。

其余防护：

- 登录限流：单 IP 10 次 / 10 分钟，同一账号 20 次 / 小时，超限锁定
- 所有 POST 做 Origin/Referer 同源校验，跨站请求直接 403
- Cookie：HttpOnly + SameSite=Lax（线上加 Secure）
- 响应头：CSP、X-Frame-Options、nosniff、Referrer-Policy、Permissions-Policy、COOP
- `X-Robots-Tag: noindex` + `robots.txt` 全禁，避免快照泄露
- 页面上不出现任何口令；演示入口走环境变量里的随机令牌
- 服务进程 `NoNewPrivileges` / `ProtectSystem=full`，只有数据目录可写

## 已知限制

- 下午卷案例分析的分值按每题统一 15 分计。部分年份真实卷面是 20/25 分不等，所以这些卷子的卷面总分（60）比官方（75）低，题目本身与答案不受影响
- 上午卷已入库 16 份，另有部分年份因原文选项是图片、没有文本层而未能入库，未做 OCR 补全
- 真题配图是原 PDF 的裁切图，个别年份整页图偏大
- 真题来自网络公开资源，仅用于学习；版权归原作者

## 许可

代码以 MIT 许可发布（见 [LICENSE](LICENSE)）。`lib/data/real/` 下的真题题目、`assets/figs/` 下的真题配图版权归原出题方，不在 MIT 覆盖范围内，仅作学习用途。
