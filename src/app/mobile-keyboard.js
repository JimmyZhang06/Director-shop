export function initMobileKeyboard(shell) {
  const viewport = window.visualViewport;
  const mobile = matchMedia('(max-width: 1023px)');
  const composers = '#chatInput, #copilotInput';
  const fields = 'textarea, input[type="text"]';
  const scrollers = [shell.querySelector('#chatScroll'), shell.querySelector('#copilotStream')];
  let frame;
  let blurTimer;
  let restingHeight;
  let layoutWidth;

  function update() {
    const focused = document.activeElement;
    const editing = mobile.matches && shell.contains(focused) && focused.matches(fields);
    const trackViewport = mobile.matches && viewport && Math.abs(viewport.scale - 1) < 0.05 && viewport.height > 0;
    const height = trackViewport ? `${Math.floor(viewport.height)}px` : '';
    const top = trackViewport ? `${Math.round(window.scrollY + viewport.offsetTop)}px` : '';
    if (layoutWidth !== window.innerWidth) {
      layoutWidth = window.innerWidth;
      restingHeight = undefined;
    }
    const keyboard = Boolean(trackViewport && (editing || blurTimer) &&
      viewport.height + 100 < Math.max(window.innerHeight, restingHeight ?? 0));
    if (trackViewport && !editing && !blurTimer) restingHeight = viewport.height;

    const composing = editing ? focused.matches(composers) : Boolean(blurTimer && shell.hasAttribute('data-composing'));
    if (height === shell.style.getPropertyValue('--mobile-height') &&
      top === shell.style.getPropertyValue('--mobile-top') &&
      composing === shell.hasAttribute('data-composing') &&
      keyboard === shell.hasAttribute('data-keyboard')) return;

    const pinned = scrollers.filter(element => element.clientHeight &&
      element.scrollHeight - element.clientHeight - element.scrollTop <= 2);
    shell.style.setProperty('--mobile-height', height);
    shell.style.setProperty('--mobile-top', top);
    shell.toggleAttribute('data-composing', composing);
    shell.toggleAttribute('data-keyboard', keyboard);
    pinned.forEach(element => { element.scrollTop = element.scrollHeight; });
  }

  function scheduleUpdate() {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      update();
    });
  }

  viewport?.addEventListener('resize', scheduleUpdate);
  viewport?.addEventListener('scroll', scheduleUpdate);
  window.addEventListener('resize', scheduleUpdate);
  window.addEventListener('scroll', scheduleUpdate, { passive: true });
  window.addEventListener('pageshow', scheduleUpdate);
  mobile.addEventListener('change', scheduleUpdate);
  shell.addEventListener('focusin', event => {
    if (blurTimer && event.target.matches('#btnSendChat, #btnSendCopilot')) return;
    clearTimeout(blurTimer);
    blurTimer = undefined;
    scheduleUpdate();
  });
  shell.addEventListener('focusout', event => {
    if (!event.target.matches(fields)) return;
    clearTimeout(blurTimer);
    // Keep the composer in place until a tap on Send has completed.
    blurTimer = setTimeout(() => {
      blurTimer = undefined;
      scheduleUpdate();
    }, 180);
  });
  update();
}
