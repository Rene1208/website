const action = new URLSearchParams(location.search).get('action');
for (const link of document.querySelectorAll('a[data-action]')) {
  if (link.dataset.action === action) {
    location.replace(link.href);
    break;
  }
}
