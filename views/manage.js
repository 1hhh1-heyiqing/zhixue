'use strict';
/**
 * 智学题库学习系统 V1.0 —— 我的题库 / 用户管理页面
 *
 * 与 pages.js 分开放，是因为这两块是后加的「归属与权限」功能：
 *   · 我的题库：学生自己建库、加知识点、加题目、切换公开/私有（可分享可私有）
 *   · 用户管理：管理员封禁/解封账号（“删除”默认就是封禁，数据保留）
 * 页面全部服务端直出，与 pages.js 同一套 layout / esc 约定。
 */

const { layout, esc, alertBox, TYPE_LABEL } = require('./layout');

const TYPE_OPTS = [
  ['single', '单选'],
  ['multi', '多选'],
  ['judge', '判断'],
  ['fill', '填空'],
  ['short', '简答']
];

/** 顶部提示条（msg / err 走 query string） */
function tips(msg, err) {
  return (err ? alertBox(err, 'error') : '') + (msg ? alertBox(msg, 'ok') : '');
}

/** 知识点下拉：带缩进，章在前、节在后 */
function topicOptions(topics, selected) {
  const tops = topics.filter((t) => !t.parent_id);
  const out = [];
  for (const t of tops) {
    out.push(`<option value="${t.id}"${Number(selected) === Number(t.id) ? ' selected' : ''}>${esc(t.name)}</option>`);
    for (const c of topics.filter((x) => Number(x.parent_id) === Number(t.id))) {
      out.push(`<option value="${c.id}"${Number(selected) === Number(c.id) ? ' selected' : ''}>　└ ${esc(c.name)}</option>`);
    }
  }
  // 兜底：parent_id 指向不存在的章（脏数据），也列出来免得丢题
  for (const t of topics) {
    if (t.parent_id && !topics.some((x) => Number(x.id) === Number(t.parent_id))) {
      out.push(`<option value="${t.id}"${Number(selected) === Number(t.id) ? ' selected' : ''}>${esc(t.name)}</option>`);
    }
  }
  return out.join('');
}

/** 题目表单（新增与编辑共用；action 由调用方决定） */
function questionForm({ action, q, topics, submitText }) {
  const type = q.type || 'single';
  const options = (q.options || []).join('\n');
  const answer = (q.answer || []).join(',');
  return `<form method="post" action="${esc(action)}" class="qform">
    <div class="grid g4">
      <label class="field"><span>知识点</span><select name="topicId" required>${topicOptions(topics, q.topic_id)}</select></label>
      <label class="field"><span>题型</span><select name="type">
        ${TYPE_OPTS.map(([v, t]) => `<option value="${v}"${type === v ? ' selected' : ''}>${t}</option>`).join('')}
      </select></label>
      <label class="field"><span>难度 1-5</span><input type="number" name="difficulty" min="1" max="5" value="${Number(q.difficulty) || 3}"></label>
      <label class="field"><span>分值</span><input type="number" name="score" min="1" max="50" value="${Number(q.score) || 5}"></label>
    </div>
    <label class="field"><span>题干</span><textarea name="stem" required>${esc(q.stem || '')}</textarea></label>
    <label class="field"><span>选项（每行一个；判断题可留空，自动用「对 / 错」）</span>
      <textarea name="options" placeholder="A 选项内容&#10;B 选项内容">${esc(options)}</textarea></label>
    <div class="grid g2">
      <label class="field"><span>正确答案（单选 A；多选 A,C；判断 对/错；填空多空用逗号分隔）</span>
        <input type="text" name="answer" value="${esc(answer)}" required></label>
      <label class="field"><span>解析（交卷后展示）</span>
        <input type="text" name="analysis" value="${esc(q.analysis || '')}"></label>
    </div>
    <div class="row"><button class="btn primary" type="submit">${esc(submitText || '保存题目')}</button></div>
  </form>`;
}

/** 我的题库列表 */
function myBankPage({ user, banks, msg, err }) {
  const cards = banks.map((b) => `<div class="card stat-card">
      <div class="row">
        <h3 style="margin:0">${esc(b.name)}</h3>
        <span class="tag ${b.visibility === 'private' ? 'gray' : 'ok'}">${b.visibility === 'private' ? '私有' : '已公开'}</span>
        <span class="right small muted">${esc(b.code)}</span>
      </div>
      <p class="small muted" style="margin:6px 0 10px">${esc(b.descr || '暂无简介')}</p>
      <div class="nums">
        <div class="num"><b>${b.topic_count}</b><span>知识点</span></div>
        <div class="num"><b>${b.question_count}</b><span>题目</span></div>
        <div class="num"><b>${b.paper_count}</b><span>试卷</span></div>
      </div>
      <div class="row" style="margin-top:12px">
        <a class="btn small primary" href="/mybank/${b.id}">管理内容</a>
        <a class="btn small" href="/bank?subject=${b.id}">去练习</a>
        <form method="post" action="/mybank/${b.id}/visibility" style="margin:0">
          <input type="hidden" name="visibility" value="${b.visibility === 'private' ? 'public' : 'private'}">
          <button class="btn small ghost" type="submit">${b.visibility === 'private' ? '公开分享' : '收回为私有'}</button>
        </form>
        <form method="post" action="/mybank/${b.id}/delete" style="margin:0" onsubmit="return confirm('删除题库会连带删除其下知识点、题目与试卷，确定吗？')">
          <button class="btn small danger" type="submit">删除</button>
        </form>
      </div>
    </div>`).join('');

  const body = `<div class="page-head">
    <div>
      <h1>我的题库</h1>
      <p class="muted small">自己建的题库默认私有，只有你能用；点「公开分享」后进入公共题库，所有学生都能练。管理员建的库也可以私有。</p>
    </div>
  </div>
  ${tips(msg, err)}
  <div class="card" style="margin-bottom:18px">
    <h2>新建题库</h2>
    <form method="post" action="/mybank">
      <div class="grid g2">
        <label class="field"><span>题库名称</span><input type="text" name="name" required placeholder="例：数据结构期末冲刺"></label>
        <label class="field"><span>编码（留空自动生成，全站唯一）</span><input type="text" name="code" placeholder="例：ds-final"></label>
      </div>
      <div class="grid g2">
        <label class="field"><span>简介</span><input type="text" name="descr" placeholder="一句话说明这个库练什么"></label>
        <label class="field"><span>及格线（百分制）</span><input type="number" name="passScore" value="60" min="1" max="100"></label>
      </div>
      <label class="field"><span>可见范围</span><select name="visibility">
        <option value="private">私有（只有我能用）</option>
        <option value="public">公开（所有学生都能练）</option>
      </select></label>
      <button class="btn primary" type="submit">创建题库</button>
    </form>
  </div>
  ${banks.length ? `<div class="grid g2">${cards}</div>`
    : '<div class="card empty">我还没有题库。用上面的表单建一个，建完就能加知识点和题目了。</div>'}`;

  return layout({ title: '我的题库', user, active: '/mybank', body });
}

/** 单个题库的管理页：知识点 + 题目 */
function bankEditPage({ user, bank, topics, questions, msg, err }) {
  const isOwner = Number(bank.owner_id) === Number(user.id);
  const rootTopics = topics.filter((t) => !t.parent_id);
  const topicRows = topics.map((t) => {
    const depth = t.parent_id ? 1 : 0;
    const n = questions.filter((q) => Number(q.topic_id) === Number(t.id)).length;
    return `<tr><td style="padding-left:${10 + depth * 18}px">${depth ? '└ ' : ''}${esc(t.name)}
        <span class="small muted"> · ${esc(t.code)}</span></td>
        <td class="small muted">权重 ${t.weight}</td>
        <td class="small muted">${n} 题</td></tr>`;
  }).join('');

  const qCards = questions.map((q) => `<details class="qcard">
      <summary>
        <span class="tag">${TYPE_LABEL[q.type] || q.type}</span>
        <span class="qtxt">${esc(q.stem).slice(0, 60)}</span>
        <span class="small muted">${esc(q.topic_name || '')} · ${q.score} 分</span>
      </summary>
      <div class="qbody">
        ${questionForm({ action: `/mybank/${bank.id}/questions/${q.id}`, q, topics, submitText: '保存修改' })}
        <form method="post" action="/mybank/${bank.id}/questions/${q.id}/delete" onsubmit="return confirm('确定删除这道题？')">
          <button class="btn small danger" type="submit">删除这道题</button>
        </form>
      </div>
    </details>`).join('');

  const body = `<div class="page-head">
    <div>
      <h1>${esc(bank.name)}</h1>
      <p class="muted small">${esc(bank.descr || '暂无简介')} · 编码 ${esc(bank.code)} · 及格线 ${bank.pass_score} 分</p>
    </div>
    <div class="row">
      <span class="tag ${bank.visibility === 'private' ? 'gray' : 'ok'}">${bank.visibility === 'private' ? '私有' : '已公开'}</span>
      <a class="btn small" href="/bank?subject=${bank.id}">去练习</a>
      <a class="btn small" href="/mybank">返回我的题库</a>
    </div>
  </div>
  ${tips(msg, err)}
  <div class="card" style="margin-bottom:18px">
    <div class="row">
      <h2 style="margin:0">可见范围</h2>
      <span class="right small muted">${isOwner ? '你是建者，可以随时切换' : '管理员兜底管理'}</span>
    </div>
    <p class="small muted">私有：只有你能看到并练习；公开：进入公共题库，所有学生都能练，但只有你（或管理员）能改内容。</p>
    <form method="post" action="/mybank/${bank.id}/visibility" class="inline-form">
      <label class="field" style="max-width:240px"><span>当前设置</span><select name="visibility">
        <option value="private"${bank.visibility === 'private' ? ' selected' : ''}>私有（只有我能用）</option>
        <option value="public"${bank.visibility !== 'private' ? ' selected' : ''}>公开（所有人可练）</option>
      </select></label>
      <button class="btn primary small" type="submit">保存</button>
    </form>
  </div>
  <div class="grid g2">
    <div class="card">
      <h2>知识点</h2>
      <form method="post" action="/mybank/${bank.id}/topics">
        <label class="field"><span>上级知识点（留空表示新建一章）</span><select name="parent">
          <option value="">（新建一章）</option>
          ${rootTopics.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}
        </select></label>
        <div class="inline-form">
          <label class="field"><span>名称</span><input type="text" name="name" required></label>
          <label class="field" style="max-width:120px"><span>编码</span><input type="text" name="code" placeholder="自动生成"></label>
          <label class="field" style="max-width:90px"><span>权重</span><input type="number" name="weight" value="10" min="0" max="100"></label>
          <button class="btn primary small" type="submit">添加</button>
        </div>
      </form>
      <div class="table-wrap" style="margin-top:12px">
        <table><thead><tr><th>知识点</th><th style="width:80px">权重</th><th style="width:60px">题量</th></tr></thead>
        <tbody>${topicRows || '<tr><td colspan="3" class="muted">还没有知识点，先加一章。</td></tr>'}</tbody></table>
      </div>
    </div>
    <div class="card">
      <h2>新增题目</h2>
      ${topics.length
    ? questionForm({ action: `/mybank/${bank.id}/questions`, q: { topic_id: (topics[0] || {}).id, difficulty: 3, score: 5 }, topics, submitText: '添加题目' })
    : '<p class="muted">先添加至少一个知识点，才能录题。</p>'}
    </div>
  </div>
  <div class="card" style="margin-top:18px">
    <div class="row"><h2 style="margin:0">题库内题目</h2>
      <span class="right small muted">共 ${questions.length} 题 · 点标题展开修改</span></div>
    <div style="margin-top:12px">${qCards || '<p class="muted">还没有题目。</p>'}</div>
  </div>`;

  return layout({ title: bank.name, user, active: '/mybank', body });
}

/** 用户管理（管理员）：封禁为默认“删除”，彻底删除是次要入口 */
function usersPage({ user, users, msg, err }) {
  const rows = users.map((u) => {
    const banned = String(u.status || 'active') !== 'active';
    const self = Number(u.id) === Number(user.id);
    return `<tr class="${banned ? 'row-banned' : ''}">
      <td class="small muted">${u.id}</td>
      <td><b>${esc(u.username)}</b>${self ? ' <span class="tag gray">本人</span>' : ''}
        <div class="small muted">${esc(u.nick)}</div></td>
      <td>${u.role === 'admin' ? '<span class="tag">管理员</span>' : '<span class="tag gray">学生</span>'}</td>
      <td>${banned ? '<span class="tag bad">已封禁</span>' : '<span class="tag ok">正常</span>'}
        ${banned && u.disabled_at ? `<div class="small muted">${new Date(u.disabled_at).toLocaleDateString('zh-CN')}</div>` : ''}</td>
      <td class="small muted">${u.bank_count} / ${u.attempt_count}</td>
      <td class="small muted">${new Date(u.created_at).toLocaleDateString('zh-CN')}</td>
      <td>
        <div class="row">
          ${self ? '<span class="small muted">不能操作自己</span>' : `
          <form method="post" action="/admin/users/${u.id}/${banned ? 'unban' : 'ban'}" style="margin:0">
            <button class="btn small ${banned ? '' : 'danger'}" type="submit">${banned ? '解封' : '封禁'}</button>
          </form>
          <form method="post" action="/admin/users/${u.id}/role" style="margin:0">
            <input type="hidden" name="role" value="${u.role === 'admin' ? 'student' : 'admin'}">
            <button class="btn small ghost" type="submit">升为${u.role === 'admin' ? '学生' : '管理员'}</button>
          </form>
          <form method="post" action="/admin/users/${u.id}/password" class="inline-form" style="margin:0">
            <input type="text" name="password" placeholder="新口令" style="width:110px" minlength="6" required>
            <button class="btn small" type="submit">重置</button>
          </form>
          <form method="post" action="/admin/users/${u.id}/purge" style="margin:0"
                onsubmit="return confirm('彻底删除不可恢复：该用户的私有题库、作答记录、错题本会一起删除。确认？')">
            <input type="hidden" name="confirm" value="1">
            <button class="btn small danger" type="submit">彻底删除</button>
          </form>`}
        </div>
      </td>
    </tr>`;
  }).join('');

  const body = `<div class="page-head">
    <div>
      <h1>用户管理</h1>
      <p class="muted small">默认的「删除用户」实际是封禁：账号立即退出登录、不能再登录，但数据全部保留，可随时解封。彻底删除只在该用户毕业/清库时使用。</p>
    </div>
    <div class="row"><a class="btn small" href="/admin">返回管理后台</a></div>
  </div>
  ${tips(msg, err)}
  <div class="card">
    <div class="table-wrap">
      <table><thead><tr>
        <th style="width:52px">ID</th><th>账号</th><th style="width:90px">角色</th>
        <th style="width:110px">状态</th><th style="width:90px">库/卷</th>
        <th style="width:100px">注册</th><th>操作</th>
      </tr></thead><tbody>${rows || '<tr><td colspan="7" class="muted">没有用户</td></tr>'}</tbody></table>
    </div>
  </div>`;

  return layout({ title: '用户管理', user, active: '/admin/users', body });
}

module.exports = { myBankPage, bankEditPage, usersPage, questionForm, topicOptions };
