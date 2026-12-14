const portal = 'https://glowing-carnival-499gxw76p76h779p-8765.app.github.dev';
const destinations = new Map([
  ['register', ['Register to participate', '/register']],
  ['researcher', ['Researcher sign in', '/login?role=analyst']],
  ['admin', ['Admin sign in', '/login?role=coordinator']],
]);
const destination = destinations.get(new URLSearchParams(location.search).get('action'));

if (!destination) {
  location.replace('../');
} else {
  const [title, path] = destination;
  const status = document.getElementById('status');
  const actions = document.getElementById('actions');
  const retry = document.getElementById('retry');
  document.getElementById('title').textContent = title;
  document.title = title + ' · Psychology Data Study';
  status.hidden = false;

  function openPortal() {
    retry.disabled = true;
    status.textContent = 'Opening the practice portal…';

    // A stopped tunnel returns an empty download. Only navigate after the app serves its own image.
    const probe = new Image();
    const timeout = setTimeout(() => finish(false), 10000);

    function finish(available) {
      clearTimeout(timeout);
      probe.onload = probe.onerror = null;
      if (available) {
        location.replace(portal + path);
        return;
      }
      status.textContent = 'The practice portal is temporarily unavailable. Please try again in a few minutes.';
      actions.hidden = false;
      retry.disabled = false;
    }

    probe.onload = () => finish(true);
    probe.onerror = () => finish(false);
    probe.referrerPolicy = 'no-referrer';
    probe.src = portal + '/static/mark.svg?check=' + Date.now();
  }

  retry.addEventListener('click', openPortal);
  openPortal();
}
