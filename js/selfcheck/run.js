/**
 * Microphony — selfcheck/run.js
 * Runs the self-checks in the page (index.html?selfcheck or ?selfcheck=text to filter), shows the outcome and
 * POSTs it to /__selfcheck for tools/selfcheck.py.
 * 페이지 안에서 자기 점검을 실행하고 결과를 보여 주며 tools/selfcheck.py를 위해 /__selfcheck로 보냄.
 */

import { CHECKS } from './checks.js';

export async function runSelfCheck(filter = '', onResult) {
  const started = performance.now();
  const results = [];
  for (const c of CHECKS) {
    const id = `${c.group}/${c.name}`;
    if (filter && !id.toLowerCase().includes(filter.toLowerCase())) continue;
    const t0 = performance.now();
    let entry;
    try {
      const detail = await c.run();
      entry = { group: c.group, check: c.name, ok: true, detail: String(detail ?? ''), ms: Math.round(performance.now() - t0) };
    } catch (err) {
      entry = { group: c.group, check: c.name, ok: false, detail: String(err?.stack && !/^Error: /.test(String(err)) ? err.stack : err?.message || err), ms: Math.round(performance.now() - t0) };
    }
    results.push(entry);
    if (onResult) onResult(entry);
    await new Promise((r) => setTimeout(r)); // let the page paint / 화면 갱신
  }
  const failures = results.filter((r) => !r.ok);
  return { ok: failures.length === 0 && results.length > 0, total: results.length, passed: results.length - failures.length, ms: Math.round(performance.now() - started), failures, results };
}

export async function selfCheckPage(filter) {
  document.title = 'Microphony — self-check';
  const root = document.createElement('main');
  root.className = 'selfcheck';
  root.innerHTML = '<h1>Microphony self-check <span lang="ko">자기 점검</span></h1><p id="scSummary">running…</p><ol id="scList"></ol><p><a href="./">← Microphony</a></p>';
  document.body.replaceChildren(root);
  const list = root.querySelector('#scList');
  const res = await runSelfCheck(filter, (r) => {
    const li = document.createElement('li');
    li.className = r.ok ? 'ok' : 'bad';
    const head = document.createElement('strong');
    head.textContent = `${r.ok ? 'PASS' : 'FAIL'} [${r.group}] ${r.check} (${r.ms} ms)`;
    const body = document.createElement('div');
    body.textContent = r.detail;
    li.append(head, body);
    list.append(li);
  });
  root.querySelector('#scSummary').textContent = `${res.passed}/${res.total} passed in ${(res.ms / 1000).toFixed(1)} s`;
  root.querySelector('#scSummary').className = res.ok ? 'ok' : 'bad';
  try { await fetch('/__selfcheck', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(res) }); } catch { /* plain static server: nothing listens / 일반 정적 서버에서는 받는 쪽이 없음 */ }
  return res;
}
