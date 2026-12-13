// Native disclosure handles touch and keyboard activation, including without JavaScript.
const quickMenu = document.querySelector('.mast .quick-menu');
if (quickMenu) {
  const summary = quickMenu.querySelector('summary');
  const hover = window.matchMedia('(hover: hover) and (pointer: fine)');
  let openedOnHover = false;
  let timer;

  function closeQuickMenu() {
    clearTimeout(timer);
    quickMenu.open = false;
    openedOnHover = false;
  }

  quickMenu.addEventListener('pointerenter', event => {
    clearTimeout(timer);
    if (event.pointerType !== 'mouse' || !hover.matches || quickMenu.open) return;
    timer = setTimeout(() => {
      quickMenu.open = true;
      openedOnHover = true;
    }, 160);
  });
  quickMenu.addEventListener('pointerleave', () => {
    clearTimeout(timer);
    if (openedOnHover && !quickMenu.contains(document.activeElement)) {
      timer = setTimeout(closeQuickMenu, 260);
    }
  });
  summary.addEventListener('click', event => {
    clearTimeout(timer);
    if (openedOnHover && event.detail > 0) event.preventDefault();
    openedOnHover = false;
  });
  quickMenu.addEventListener('focusout', event => {
    if (event.relatedTarget && !quickMenu.contains(event.relatedTarget)) closeQuickMenu();
  });
  document.addEventListener('click', event => {
    if (!quickMenu.contains(event.target) || event.target.closest('.quick-panel a')) closeQuickMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !quickMenu.open) return;
    const restoreFocus = quickMenu.contains(document.activeElement);
    closeQuickMenu();
    if (restoreFocus) summary.focus();
  });
}
