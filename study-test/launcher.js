'use strict';

const defaultWorkspace = 'glowing-carnival-499gxw76p76h779p';
const namePattern = /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/;
const portSuffix = '-8765.app.github.dev';
const form = document.getElementById('codespace-form');
const address = document.getElementById('address');
const setup = document.getElementById('setup');

function workspaceName(value) {
  let name = value.trim();
  if (namePattern.test(name)) return name;
  if (!name.startsWith('https://') && name.endsWith(portSuffix)) name = 'https://' + name;
  let url;
  try { url = new URL(name); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash ||
      url.pathname !== '/' || !url.hostname.endsWith(portSuffix)) return null;
  name = url.hostname.slice(0, -portSuffix.length);
  return namePattern.test(name) ? name : null;
}

function connect(name) {
  const base = 'https://' + name + portSuffix;
  document.getElementById('participant').href = base + '/register';
  document.getElementById('coordinator').href = base + '/coordination';
  document.getElementById('roles').hidden = false;
  document.getElementById('resume').href = 'https://github.com/codespaces/' + name;
  const workspaces = document.getElementById('workspaces');
  workspaces.href = 'https://github.com/codespaces/' + name;
  workspaces.textContent = 'your GitHub Codespace';
  address.value = name;
  document.getElementById('feedback').textContent = '';
  setup.open = false;
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const name = workspaceName(address.value);
  if (name) {
    connect(name);
    document.getElementById('participant').focus();
  } else {
    document.getElementById('feedback').textContent = 'Enter the Codespace name or its HTTPS address for port 8765.';
    address.focus();
  }
});
if (defaultWorkspace && namePattern.test(defaultWorkspace)) connect(defaultWorkspace);
