export function initMobileTools() {
  const shell = document.querySelector('.app-shell');
  const trigger = document.getElementById('btnMobileTools');
  const backdrop = document.getElementById('mobileToolsBackdrop');
  const dock = document.getElementById('floatingBubbleDock');
  const mobile = matchMedia('(max-width: 1023px)');
  const controls = [...dock.querySelectorAll('button, a[href]')];
  const pageContent = [
    ...shell.querySelectorAll(':scope > main'),
    ...[...trigger.parentElement.children].filter(element => element !== trigger),
    document.getElementById('cloudVideoPanel')
  ].filter(Boolean);

  function setOpen(open, focus = false) {
    if (trigger.getAttribute('aria-expanded') === String(open)) return;
    trigger.setAttribute('aria-expanded', String(open));
    shell.toggleAttribute('data-tools-open', open);
    backdrop.hidden = !open;
    pageContent.forEach(element => { element.inert = open; });
    if (open) {
      const top = trigger.getBoundingClientRect().bottom - shell.getBoundingClientRect().top;
      shell.style.setProperty('--mobile-tools-top', `${top + 8}px`);
      (dock.querySelector('[aria-current="page"]') || controls[0]).focus({ preventScroll: true });
    } else if (focus && mobile.matches) trigger.focus({ preventScroll: true });
  }

  trigger.addEventListener('click', () => setOpen(trigger.getAttribute('aria-expanded') === 'false', true));
  backdrop.addEventListener('click', () => setOpen(false, true));
  dock.addEventListener('click', event => {
    if (mobile.matches && event.target.closest('button, a[href]')) setOpen(false);
  }, true);
  mobile.addEventListener('change', () => setOpen(false));

  shell.addEventListener('keydown', event => {
    if (!shell.hasAttribute('data-tools-open')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false, true);
    }
    if (event.key !== 'Tab') return;
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === trigger) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      trigger.focus();
    }
  });
  return () => setOpen(false);
}
