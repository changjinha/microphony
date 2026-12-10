/**
 * Microphony — main.js
 * Entry point: the app, or the self-check page when the address carries ?selfcheck.
 * 진입점: 앱, 또는 주소에 ?selfcheck 가 있으면 자기 점검 페이지.
 */

const params = new URLSearchParams(location.search);
if (params.has('selfcheck')) {
  const { selfCheckPage } = await import('./selfcheck/run.js');
  selfCheckPage(params.get('selfcheck') || '');
} else {
  const { startApp } = await import('./ui/app.js');
  startApp();
}
