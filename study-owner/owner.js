'use strict';

const login = document.getElementById('login');
const form = document.getElementById('login-form');
const password = document.getElementById('password');
const statusLine = document.getElementById('login-status');
const privateView = document.getElementById('private-view');
const workspace = document.getElementById('workspace');
const publicRoot = new URL('../study-preview/', location.href);
const decoder = new TextDecoder();
const loginTitle = document.title;
const downloadUrls = new Set();
let bundle = null;
let generation = 0;

async function unpack(bytes, passphrase) {
  if (bytes.length < 52 || decoder.decode(bytes.subarray(0, 8)) !== 'SAPREV01') {
    throw new Error('Invalid bundle');
  }
  const rawPassword = new TextEncoder().encode(passphrase);
  let keyMaterial;
  try {
    keyMaterial = await crypto.subtle.importKey('raw', rawPassword, 'PBKDF2', false, ['deriveKey']);
  } finally {
    rawPassword.fill(0);
  }
  const key = await crypto.subtle.deriveKey(
    {name: 'PBKDF2', salt: bytes.subarray(8, 24), iterations: 600000, hash: 'SHA-256'},
    keyMaterial, {name: 'AES-GCM', length: 256}, false, ['decrypt']
  );
  const cleartext = new Uint8Array(await crypto.subtle.decrypt(
    {name: 'AES-GCM', iv: bytes.subarray(24, 36), additionalData: bytes.subarray(0, 36), tagLength: 128},
    key, bytes.subarray(36)
  ));
  try {
    const contents = JSON.parse(decoder.decode(cleartext));
    if (typeof contents?.pages?.['coordination.html'] !== 'string' || !contents.downloads) {
      throw new Error('Invalid preview');
    }
    return contents;
  } finally {
    cleartext.fill(0);
  }
}

function signOut() {
  generation++;
  bundle = null;
  workspace.replaceChildren();
  for (const url of downloadUrls) URL.revokeObjectURL(url);
  downloadUrls.clear();
  form.reset();
  form.querySelector('button').disabled = false;
  statusLine.textContent = '';
  privateView.hidden = true;
  login.hidden = false;
  document.title = loginTitle;
}

function saveFile(path) {
  const entry = bundle.downloads[path];
  const raw = Uint8Array.from(atob(entry.data), character => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([raw], {type: entry.type}));
  raw.fill(0);
  downloadUrls.add(url);
  const link = document.createElement('a');
  link.href = url;
  link.download = path.split('/').pop();
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    downloadUrls.delete(url);
  }, 2000);
}

function activateLinks(doc, currentPage) {
  doc.addEventListener('click', event => {
    const link = event.target.closest('a[data-destination]');
    if (!link) return;
    event.preventDefault();
    const [page, anchor = ''] = link.dataset.destination.split('#', 2);
    if (Object.hasOwn(bundle.downloads, page)) {
      saveFile(page);
      return;
    }
    const selected = page || currentPage;
    if (Object.hasOwn(bundle.pages, selected)) {
      showPage(selected, anchor, true);
    }
  });
  const search = doc.querySelector('[data-enrol-search]');
  if (search) {
    const rows = Array.from(doc.querySelectorAll('[data-registrant]'));
    const counter = doc.querySelector('[data-enrol-count]');
    search.addEventListener('input', () => {
      const term = search.value.trim().toLocaleLowerCase();
      let matches = 0;
      for (const row of rows) {
        row.hidden = !row.dataset.registrant.toLocaleLowerCase().includes(term);
        if (!row.hidden) matches++;
      }
      if (counter) counter.textContent = term ? matches + (matches === 1 ? ' match' : ' matches') : '';
    });
  }
}

function showPage(page, anchor, addHistory) {
  if (!bundle || !Object.hasOwn(bundle.pages, page)) return;
  const doc = new DOMParser().parseFromString(bundle.pages[page], 'text/html');
  for (const el of doc.querySelectorAll('script,base,iframe,object,embed,form,meta[http-equiv]')) el.remove();
  for (const el of doc.querySelectorAll('[srcset], [style]')) {
    el.removeAttribute('srcset');
    el.removeAttribute('style');
  }
  for (const el of doc.querySelectorAll('a[href], link[href], [src]')) {
    if (el.tagName === 'A') {
      const dest = el.getAttribute('href');
      el.removeAttribute('target');
      el.removeAttribute('download');
      el.removeAttribute('href');
      const [name] = dest.split('#', 1);
      if (!name || Object.hasOwn(bundle.pages, name) || Object.hasOwn(bundle.downloads, name)) {
        el.dataset.destination = dest;
        el.setAttribute('href', '#');
      }
      continue;
    }
    const attr = el.hasAttribute('src') ? 'src' : 'href';
    const raw = el.getAttribute(attr);
    const url = new URL(raw, publicRoot);
    if (url.origin === publicRoot.origin &&
        (url.pathname.startsWith(publicRoot.pathname + 'assets/') || url.pathname === publicRoot.pathname + 'tour.css')) {
      el.setAttribute(attr, url.href);
    } else {
      el.removeAttribute(attr);
    }
  }
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'";
  doc.head.prepend(policy);
  const frame = document.createElement('iframe');
  frame.title = doc.title;
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.addEventListener('load', () => {
    if (frame !== workspace.firstElementChild || !bundle) return;
    const loaded = frame.contentDocument;
    activateLinks(loaded, page);
    const target = anchor ? loaded.getElementById(anchor) : loaded.querySelector('main h1');
    if (target) {
      target.tabIndex = -1;
      target.focus({preventScroll:true});
      if (anchor) target.scrollIntoView();
    }
  }, {once:true});
  frame.srcdoc = '<!doctype html>\n' + doc.documentElement.outerHTML;
  workspace.replaceChildren(frame);
  document.title = doc.title;
  if (addHistory) history.pushState({ownerPage: page, anchor}, '');
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  if (button.disabled) return;
  if (!window.isSecureContext || !window.crypto?.subtle) {
    statusLine.textContent = 'Open the HTTPS version of this website to sign in.';
    return;
  }
  const request = ++generation;
  button.disabled = true;
  statusLine.textContent = 'Opening preview…';
  let passphrase = password.value;
  password.value = '';
  let bytes;
  try {
    const response = await fetch('./preview.enc', {credentials:'omit', cache:'no-store', redirect:'error'});
    if (!response.ok) throw new Error('Cannot load preview');
    bytes = new Uint8Array(await response.arrayBuffer());
    const contents = await unpack(bytes, passphrase);
    if (request !== generation) return;
    bundle = contents;
    login.hidden = true;
    privateView.hidden = false;
    statusLine.textContent = '';
    showPage('coordination.html', '', true);
  } catch {
    if (request !== generation) return;
    signOut();
    statusLine.textContent = bytes ? 'Could not unlock the preview. Check your password and try again.' :
      'The preview could not be loaded. Please try again.';
    password.focus();
  } finally {
    passphrase = '';
    if (request === generation) button.disabled = false;
  }
});

document.getElementById('lock').addEventListener('click', () => {
  signOut();
  history.replaceState(null, '');
  password.focus();
});
window.addEventListener('popstate', event => {
  if (bundle && event.state?.ownerPage && Object.hasOwn(bundle.pages, event.state.ownerPage)) {
    showPage(event.state.ownerPage, event.state.anchor || '', false);
  } else {
    signOut();
  }
});
window.addEventListener('pagehide', signOut);
