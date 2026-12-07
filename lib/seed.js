'use strict';
/**
 * 智学题库学习系统 V1.0 —— 初始数据
 *
 * 幂等：库里已有科目就直接跳过，不会重复灌数据。
 * 科目「计算机网络」：5 章 8 节知识点，28 道题覆盖五种题型，另附两张预设试卷。
 * 账号：admin / admin123（管理员）、student / student123（学生，带学习目标）
 *
 * 用法：npm run seed   或   node lib/seed.js
 */

const { get } = require('./db');
const auth = require('./auth');
const paper = require('./paper');

/** 知识点树：code, 名称, 权重, 章节标记 */
const TOPICS = [
  { code: 'net-arch', name: '第 1 章 网络体系结构', weight: 20 },
  { code: 'net-arch-osi', name: '1.1 OSI 七层参考模型', weight: 12, parent: 'net-arch' },
  { code: 'net-arch-tcpip', name: '1.2 TCP/IP 协议栈与封装', weight: 10, parent: 'net-arch' },
  { code: 'net-dll', name: '第 2 章 数据链路层', weight: 15 },
  { code: 'net-dll-eth', name: '2.1 以太网与交换机', weight: 10, parent: 'net-dll' },
  { code: 'net-net', name: '第 3 章 网络层', weight: 20 },
  { code: 'net-net-ip', name: '3.1 IP 地址与子网划分', weight: 15, parent: 'net-net' },
  { code: 'net-net-route', name: '3.2 路由与路由协议', weight: 10, parent: 'net-net' },
  { code: 'net-tp', name: '第 4 章 传输层', weight: 20 },
  { code: 'net-tp-tcp', name: '4.1 TCP 与 UDP', weight: 15, parent: 'net-tp' },
  { code: 'net-app', name: '第 5 章 应用层', weight: 15 },
  { code: 'net-app-http', name: '5.1 HTTP、HTTPS 与 DNS', weight: 12, parent: 'net-app' }
];

/** 题目：t=知识点 code，y=题型，s=题干，o=选项，a=答案，x=解析，d=难度，p=分值 */
const QUESTIONS = [
  // ── 1.1 OSI 七层模型 ─────────────────────────────────
  { t: 'net-arch-osi', y: 'single', d: 2, s: '在 TCP/IP 四层模型中，IP 协议工作在（ ）。', o: ['网络接口层', '网际层', '传输层', '应用层'], a: ['B'], x: 'IP 是网际层（Internet Layer）的核心协议，负责寻址与路由转发。' },
  { t: 'net-arch-osi', y: 'single', d: 2, s: 'OSI 参考模型中负责端到端可靠传输的是（ ）。', o: ['会话层', '传输层', '网络层', '数据链路层'], a: ['B'], x: '传输层（4 层）为两台主机的进程之间提供端到端传输，TCP 在其上实现可靠交付。' },
  { t: 'net-arch-osi', y: 'judge', d: 1, s: 'OSI 参考模型共分为七层，自下而上依次为物理层、数据链路层、网络层、传输层、会话层、表示层和应用层。', o: ['对', '错'], a: ['对'], x: '这就是 OSI 的七层划分，常记作「物数网传会表应」。' },
  { t: 'net-arch-osi', y: 'fill', d: 1, s: 'OSI 参考模型自下而上的第一层是____层，它负责比特流的透明传输。', o: [], a: ['物理'], x: '物理层处理电压、接口、传输介质等，单位是比特。' },
  { t: 'net-arch-osi', y: 'multi', d: 3, s: '关于 OSI 参考模型，下列说法正确的有（ ）。', o: ['网络层负责分组转发与路由选择', '数据链路层的协议数据单元是帧', '传输层提供的是主机到主机的传输', '表示层负责数据格式转换与加解密'], a: ['A', 'B', 'D'], x: '传输层提供的是「进程到进程」（端到端）的传输，主机到主机是网络层的范围，故 C 错。' },

  // ── 1.2 TCP/IP 协议栈与封装 ──────────────────────────
  { t: 'net-arch-tcpip', y: 'multi', d: 2, s: '下列属于应用层协议的有（ ）。', o: ['HTTP', 'DNS', 'TCP', 'UDP'], a: ['A', 'B'], x: 'HTTP、DNS 属于应用层；TCP、UDP 属于传输层。' },
  { t: 'net-arch-tcpip', y: 'single', d: 3, s: '数据从应用层向下传递到物理层的过程中，每经过一层通常会（ ）。', o: ['删除本层首部', '增加本层首部（封装）', '不做任何处理', '重新计算整个报文'], a: ['B'], x: '发送方向是逐层封装、逐层加首部；接收方向才是逐层解封装。' },
  { t: 'net-arch-tcpip', y: 'judge', d: 2, s: 'TCP/IP 协议栈中的网际层与 OSI 的网络层在功能上基本对应。', o: ['对', '错'], a: ['对'], x: '网际层对应 OSI 网络层，主要协议是 IP、ICMP、ARP 等。' },
  { t: 'net-arch-tcpip', y: 'short', d: 4, s: '简述 TCP/IP 四层模型与 OSI 七层模型的主要区别，并说明工程实践中为什么更常用 TCP/IP 模型。', o: [], a: ['TCP/IP 分为网络接口层、网际层、传输层、应用层四层，把 OSI 的会话层、表示层、应用层合并为应用层，把物理层与数据链路层合并为网络接口层；层次更少、划分更贴近实际协议实现，且它本身就是互联网事实标准，因此工程与教学中更常用。'], x: '答出「层数合并关系」与「贴近实现/事实标准」两点即可给分。' },
  { t: 'net-arch-tcpip', y: 'fill', d: 3, s: '在 TCP/IP 中，负责把 IP 地址解析为 MAC 地址的协议是____。', o: [], a: ['ARP'], x: 'ARP（Address Resolution Protocol）做 IP → MAC 的解析；反向解析用 RARP。' },

  // ── 2.1 以太网与交换机 ───────────────────────────────
  { t: 'net-dll-eth', y: 'single', d: 2, s: '以太网的 MAC 地址长度为（ ）位。', o: ['32', '48', '64', '128'], a: ['B'], x: 'MAC 地址 48 位，通常写成 6 组十六进制，如 00-1A-2B-3C-4D-5E。' },
  { t: 'net-dll-eth', y: 'judge', d: 2, s: '交换机工作在数据链路层，根据 MAC 地址表转发数据帧。', o: ['对', '错'], a: ['对'], x: '二层交换机依据 MAC 地址表转发，集线器只是物理层设备。' },
  { t: 'net-dll-eth', y: 'fill', d: 3, s: '传统以太网的最小帧长为____字节，小于该值的帧视为冲突碎片被丢弃。', o: [], a: ['64'], x: '最小帧长 64 字节，目的是保证冲突能被检测到（与 CSMA/CD 的争用期对应）。' },
  { t: 'net-dll-eth', y: 'multi', d: 3, s: '与集线器相比，交换机具有的优点包括（ ）。', o: ['每个端口独享带宽', '支持全双工通信', '隔离冲突域', '隔离广播域'], a: ['A', 'B', 'C'], x: '普通二层交换机不能隔离广播域，隔离广播域需要 VLAN 或三层设备，故 D 错。' },

  // ── 3.1 IP 地址与子网划分 ────────────────────────────
  { t: 'net-net-ip', y: 'single', d: 2, s: '网络 192.168.1.0/24 中可分配给主机的地址共有（ ）个。', o: ['254', '255', '256', '512'], a: ['A'], x: '256 个地址减去网络地址与广播地址，剩 254 个可用主机地址。' },
  { t: 'net-net-ip', y: 'single', d: 3, s: '子网掩码 255.255.255.192 对应的前缀长度是（ ）。', o: ['/24', '/25', '/26', '/27'], a: ['C'], x: '192 = 1100 0000，占 2 位，24 + 2 = 26。' },
  { t: 'net-net-ip', y: 'fill', d: 2, s: 'IP 地址 10.0.0.0/8 属于____类地址（填字母）。', o: [], a: ['A'], x: '首字节 1–126 为 A 类；10.0.0.0/8 同时是私有地址段。' },
  { t: 'net-net-ip', y: 'multi', d: 3, s: '下列属于 IPv4 私有地址段的有（ ）。', o: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '224.0.0.0/4'], a: ['A', 'B', 'C'], x: '224.0.0.0/4 是组播地址段，不是私有地址。' },
  { t: 'net-net-ip', y: 'short', d: 4, s: '什么是子网划分？简述子网划分的主要目的，并举一个把 192.168.1.0/24 划分为两个可用子网的例子。', o: [], a: ['子网划分是借用主机号的高若干位作为子网号，把一个大的网络划分成多个较小逻辑网络。目的是减少广播域规模、提高网络性能与安全性、节省地址并便于管理。借用 1 位主机位（掩码 255.255.255.128）可得 192.168.1.0/25 与 192.168.1.128/25 两个子网，各含 126 个可用主机地址。'], x: '要点：借位、目的（缩广播域/便于管理/省地址）、例子掩码与两个子网段。' },

  // ── 3.2 路由与路由协议 ───────────────────────────────
  { t: 'net-net-route', y: 'single', d: 2, s: 'RIP 协议允许的最大跳数是（ ）。', o: ['15', '16', '32', '255'], a: ['A'], x: 'RIP 以 16 跳表示不可达，故有效最大跳数为 15。' },
  { t: 'net-net-route', y: 'judge', d: 2, s: 'OSPF 是一种基于距离向量算法的内部网关协议。', o: ['对', '错'], a: ['错'], x: 'OSPF 是链路状态（Link State）协议，用 Dijkstra 算法算最短路径；RIP 才是距离向量。' },
  { t: 'net-net-route', y: 'fill', d: 3, s: 'OSPF 使用____算法计算到各目的地的最短路径。', o: [], a: ['Dijkstra', '迪杰斯特拉'], x: 'OSPF 每台路由器维护链路状态数据库，用 Dijkstra 的 SPF 算法生成最短路径树。' },
  { t: 'net-net-route', y: 'multi', d: 3, s: '关于路由表与转发，下列说法正确的有（ ）。', o: ['最长前缀匹配优先', '默认路由的前缀长度为 0', '管理距离越小越优先', '同一目标网段只能有一条路由'], a: ['A', 'B', 'C'], x: '同一目标网段可以存在多条路由（如静态与动态并存），靠管理距离与度量值选优，故 D 错。' },

  // ── 4.1 TCP 与 UDP ───────────────────────────────────
  { t: 'net-tp-tcp', y: 'single', d: 2, s: 'TCP 三次握手中，第二个报文段的标志位是（ ）。', o: ['SYN', 'ACK', 'SYN + ACK', 'FIN'], a: ['C'], x: '第二次握手服务端同时置 SYN 与 ACK，既确认客户端序号又通告自身初始序号。' },
  { t: 'net-tp-tcp', y: 'judge', d: 1, s: 'UDP 提供面向连接的可靠数据传输服务。', o: ['对', '错'], a: ['错'], x: 'UDP 是无连接、不可靠的数据报服务，开销小、时延低，靠上层自行保证可靠性。' },
  { t: 'net-tp-tcp', y: 'multi', d: 3, s: 'TCP 用于保证可靠传输的机制包括（ ）。', o: ['序号与确认', '超时重传', '滑动窗口流量控制', '广播寻址'], a: ['A', 'B', 'C'], x: '广播寻址是网络层/链路层概念，与 TCP 的可靠传输机制无关。' },
  { t: 'net-tp-tcp', y: 'fill', d: 3, s: 'TCP 首部的最小长度是____字节。', o: [], a: ['20'], x: 'TCP 固定首部 20 字节，加上可选项最多 60 字节。' },
  { t: 'net-tp-tcp', y: 'short', d: 5, s: '简述 TCP 三次握手的过程，并说明如果改为两次握手可能带来什么问题。', o: [], a: ['第一次：客户端发送 SYN=1、seq=x，进入 SYN-SENT；第二次：服务端回复 SYN=1、ACK=1、seq=y、ack=x+1，进入 SYN-RCVD；第三次：客户端发送 ACK=1、ack=y+1，双方进入 ESTABLISHED。两次握手时服务端无法确认客户端已收到自己的 SYN，也无法可靠确认客户端序号，历史上滞留的重复 SYN 可能让服务端建立无效连接并长期占用资源。'], x: '要点：三次报文各自的标志位与序号变化 + 「无法确认客户端接收能力/旧连接请求导致资源浪费」。' },

  // ── 5.1 HTTP、HTTPS 与 DNS ───────────────────────────
  { t: 'net-app-http', y: 'single', d: 1, s: 'HTTP 状态码 404 表示（ ）。', o: ['请求成功', '资源未找到', '服务器内部错误', '需要身份认证'], a: ['B'], x: '4xx 表示客户端错误，404 即请求的资源在服务器上不存在。' },
  { t: 'net-app-http', y: 'judge', d: 2, s: 'DNS 查询默认主要使用 UDP 的 53 端口。', o: ['对', '错'], a: ['对'], x: '普通查询用 UDP 53；区域传送与响应过大时改用 TCP 53。' },
  { t: 'net-app-http', y: 'fill', d: 1, s: '浏览器访问 https:// 站点时默认使用的端口是____。', o: [], a: ['443'], x: 'HTTP 默认 80，HTTPS 默认 443。' },
  { t: 'net-app-http', y: 'multi', d: 2, s: '下列属于 HTTP 请求方法的有（ ）。', o: ['GET', 'POST', 'PUT', 'SEND'], a: ['A', 'B', 'C'], x: 'SEND 不是 HTTP 标准方法；常见方法还有 DELETE、HEAD、PATCH、OPTIONS。' },
  { t: 'net-app-http', y: 'single', d: 4, s: 'HTTPS 相比 HTTP 增加的核心能力主要来自（ ）。', o: ['在 TCP 与 HTTP 之间加入 TLS 层', '改用 UDP 传输', '压缩报文体积', '增加缓存机制'], a: ['A'], x: 'HTTPS = HTTP over TLS，靠 TLS 提供加密、完整性校验与服务端身份认证。' }
];

/** 建科目与知识点，返回 code → id 映射 */
function seedTopics(db, subjectId) {
  const now = Date.now();
  const map = {};
  const ins = db.prepare(
    'INSERT INTO topics (subject_id, parent_id, name, code, weight, ord, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  // 先建章（无 parent），再建节，两遍走完才能填 parent_id
  TOPICS.filter((t) => !t.parent).forEach((t, i) => {
    const info = ins.run(subjectId, null, t.name, t.code, t.weight, i * 10, now);
    map[t.code] = Number(info.lastInsertRowid);
  });
  TOPICS.filter((t) => t.parent).forEach((t, i) => {
    const info = ins.run(subjectId, map[t.parent], t.name, t.code, t.weight, i + 1, now);
    map[t.code] = Number(info.lastInsertRowid);
  });
  return map;
}

/** 灌题库 */
function seedQuestions(db, topicMap) {
  const now = Date.now();
  const ins = db.prepare(
    'INSERT INTO questions (topic_id, type, stem, options, answer, analysis, difficulty, score, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const q of QUESTIONS) {
    const topicId = topicMap[q.t];
    if (!topicId) continue;
    ins.run(topicId, q.y, q.s, JSON.stringify(q.o || []), JSON.stringify(q.a || []),
      q.x || '', q.d || 3, q.p || 5, now);
  }
}

/** 主入口：幂等灌数据 */
function ensureSeed(db) {
  const dbh = db || get();
  const exists = dbh.prepare('SELECT id FROM subjects LIMIT 1').get();
  if (exists) return { seeded: false };

  const now = Date.now();
  const sub = dbh.prepare(
    'INSERT INTO subjects (name, code, descr, pass_score, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run('计算机网络', 'net', '自底向上覆盖体系结构、数据链路层、网络层、传输层与应用层，题型齐全，适合作为题库系统的示例科目。', 60, now);
  const subjectId = Number(sub.lastInsertRowid);

  const topicMap = seedTopics(dbh, subjectId);
  seedQuestions(dbh, topicMap);

  // 账号：口令可由环境变量指定，本地开发用固定串，线上必须换掉
  // （.env 里设 SEED_ADMIN_PASSWORD / SEED_STUDENT_PASSWORD，只有首次建库时生效）
  const adminPwd = process.env.SEED_ADMIN_PASSWORD || 'admin123';
  const studentPwd = process.env.SEED_STUDENT_PASSWORD || 'student123';
  const salt = auth.makeSalt();
  dbh.prepare('INSERT INTO users (username, nick, pass_hash, pass_salt, role, goal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('admin', '系统管理员', auth.hashPassword(adminPwd, salt), salt, 'admin', '维护题库与试卷', now);
  const s2 = auth.makeSalt();
  dbh.prepare('INSERT INTO users (username, nick, pass_hash, pass_salt, role, goal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('student', '张同学', auth.hashPassword(studentPwd, s2), s2, 'student', '本学期把计算机网络刷到 80 分以上', now);

  // 两张预设试卷：一张自动组卷、一张手工精选
  const autoId = paper.createAutoPaper({ subjectId, title: '计算机网络综合测试（自动组卷）', total: 20 });

  const pick = (codes) => dbh.prepare(
    `SELECT q.id FROM questions q JOIN topics t ON t.id = q.topic_id
      WHERE t.code IN (${codes.map(() => '?').join(',')})
      ORDER BY q.id LIMIT 10`
  ).all(...codes).map((r) => Number(r.id));
  const manualIds = pick(['net-tp-tcp', 'net-net-ip', 'net-app-http']);
  const manualId = paper.createManualPaper({
    subjectId,
    title: '重点章节精练（TCP / IP 地址 / HTTP）',
    questionIds: manualIds
  });

  return { seeded: true, subjectId, topics: Object.keys(topicMap).length, questions: QUESTIONS.length, papers: [autoId, manualId] };
}

if (require.main === module) {
  const r = ensureSeed(get());
  if (r.seeded) {
    console.log(`灌数据完成：知识点 ${r.topics} 个，题目 ${r.questions} 道，试卷 ${r.papers.length} 张（id=${r.papers.join(',')}）`);
    console.log('账号：admin / admin123（管理员）、student / student123（学生）');
  } else {
    console.log('数据库已有数据，跳过灌数据。');
  }
}

module.exports = { ensureSeed, TOPICS, QUESTIONS };
