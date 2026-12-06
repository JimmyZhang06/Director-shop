const PREVIEW = 1;
const SCROLL_SETTLE_MS = 140;

export function initEditorPanes(panes, mobile) {
  const panels = [...panes.querySelectorAll('.editor-pane')];
  const chat = panels[0];
  const root = document.documentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let active = PREVIEW;
  let requested;
  let width = 0;
  let moving = false;
  let touching = false;
  let settleTimer;
  let layoutFrame;

  function offset(index) {
    return panels[index].getBoundingClientRect().left - panels[0].getBoundingClientRect().left;
  }

  function fitHeight(height) {
    panes.style.setProperty('--editor-pane-height', `${height}px`);
  }

  function select(index, focus = false) {
    active = index;
    requested = undefined;
    moving = false;
    panes.dataset.activePane = String(index);
    panels.forEach((panel, position) => { panel.inert = position !== index; });
    fitHeight(panels[index].offsetHeight);
    if (focus) panels[index].focus({preventScroll: true});
  }

  function settle({force = false} = {}) {
    if (!mobile.matches || !panes.clientWidth || touching) return;
    const position = panes.scrollLeft;
    const nearest = panels.reduce((best, _, index) =>
      Math.abs(offset(index) - position) < Math.abs(offset(best) - position) ? index : best, 0);
    const aligned = Math.abs(offset(nearest) - position) <= 2;
    if (!force && (!aligned || (requested !== undefined && requested !== nearest))) return;
    clearTimeout(settleTimer);
    if (!aligned) panes.scrollTo({left: offset(nearest), behavior: 'auto'});
    select(nearest, requested === nearest);
  }

  function layout() {
    layoutFrame = undefined;
    if (!mobile.matches || !panes.clientWidth) {
      width = 0;
      return;
    }
    const viewportHeight = Number.parseFloat(root.style.getPropertyValue('--mobile-height')) || innerHeight;
    const viewportTop = Number.parseFloat(root.style.getPropertyValue('--mobile-top')) || 0;
    const panelTop = panes.getBoundingClientRect().top + document.scrollingElement.scrollTop;
    const height = Math.max(0, Math.floor(viewportTop + viewportHeight - panelTop));
    chat.style.setProperty('--editor-chat-height', `${height}px`);

    if (width !== panes.clientWidth) {
      width = panes.clientWidth;
      const destination = requested ?? active;
      clearTimeout(settleTimer);
      panes.scrollTo({left: offset(destination), behavior: 'auto'});
      select(destination);
    } else if (!moving) fitHeight(panels[active].offsetHeight);
  }

  function scheduleLayout() {
    if (layoutFrame === undefined) layoutFrame = requestAnimationFrame(layout);
  }

  function queueSettle() {
    clearTimeout(settleTimer);
    if (!touching) settleTimer = setTimeout(() => settle({force: true}), SCROLL_SETTLE_MS);
  }

  panes.addEventListener('click', event => {
    const button = event.target.closest('[data-editor-pane]');
    if (!button || !mobile.matches || !panes.clientWidth) return;
    requested = Number(button.dataset.editorPane);
    panes.scrollTo({left: offset(requested), behavior: reduceMotion.matches ? 'auto' : 'smooth'});
    settle();
  });

  panes.addEventListener('pointerdown', () => { requested = undefined; }, {passive: true});
  for (const type of ['touchstart', 'touchend', 'touchcancel']) {
    panes.addEventListener(type, event => {
      touching = event.touches.length > 0;
      if (moving) queueSettle();
    }, {passive: true});
  }
  panes.addEventListener('scroll', () => {
    if (!mobile.matches || !panes.clientWidth) return;
    if (Math.abs(panes.scrollLeft - offset(active)) > 2) moving = true;
    queueSettle();
  }, {passive: true});
  panes.addEventListener('scrollend', () => settle());

  mobile.addEventListener('change', () => {
    width = 0;
    if (!mobile.matches) {
      clearTimeout(settleTimer);
      moving = false;
      touching = false;
      requested = undefined;
      panels.forEach(panel => { panel.inert = false; });
    }
    scheduleLayout();
  });
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(scheduleLayout);
    [panes, ...panels, document.getElementById('cloudStoryboardTools')].forEach(node => observer.observe(node));
  }
  new MutationObserver(scheduleLayout).observe(root, {attributes: true, attributeFilter: ['style']});
  window.addEventListener('resize', scheduleLayout);
  scheduleLayout();
}
