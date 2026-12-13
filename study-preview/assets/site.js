(() => {
  const kind=document.querySelector('[name=kind]'), partner=document.querySelector('#partner-field');
  if(kind&&partner){const show=()=>{partner.hidden=kind.value!=='joint';partner.querySelector('input').required=!partner.hidden;};kind.addEventListener('change',show);show();}
  document.querySelectorAll('[data-copy]').forEach(btn=>btn.addEventListener('click',async()=>{const el=document.getElementById(btn.dataset.copy);try{await navigator.clipboard.writeText(el.value);btn.textContent='Copied';}catch{el.select();}}));
})();
// Preserve the menu's native disclosure and keyboard behaviour.
const navigationMenu = document.querySelector('.nav-menu');
if (navigationMenu) {
  document.addEventListener('click', event => {
    if (!navigationMenu.contains(event.target) || event.target.closest('.nav-pop a')) navigationMenu.open = false;
  });
  navigationMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      navigationMenu.open = false;
      navigationMenu.querySelector('summary').focus();
    }
  });
}

const enrolSearch = document.querySelector('[data-enrol-search]');
if (enrolSearch) {
  const accounts = Array.from(document.querySelectorAll('[data-registrant]'), node =>
    ({node, text:node.dataset.registrant.toLocaleLowerCase()}));
  const counter = document.querySelector('[data-enrol-count]');
  enrolSearch.addEventListener('input', () => {
    const term = enrolSearch.value.trim().toLocaleLowerCase();
    let matches = 0;
    for (const record of accounts) {
      record.node.hidden = !record.text.includes(term);
      if (!record.node.hidden) matches++;
    }
    counter.textContent = term ? (matches ? matches + (matches === 1 ? ' match' : ' matches') : 'No matching submissions.') : '';
  });
}
