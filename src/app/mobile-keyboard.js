export function initMobileKeyboard(shell) {
  const viewport = window.visualViewport;
  const mobile = matchMedia('(max-width: 1023px)');
  const root = document.documentElement;
  const fields = 'textarea, input[type="text"]';
  const chat = shell.querySelector('#stage-chat');
  const supportsFieldSizing = CSS.supports('field-sizing', 'content');
  const chatInput = shell.querySelector('#chatInput');
  let frame;
  let restingHeight;
  let layoutWidth;

  function sizeChatInput() {
    if (supportsFieldSizing || !mobile.matches || !chatInput.clientWidth) {
      chatInput.style.removeProperty('height');
      return;
    }
    chatInput.style.height = 'auto';
    chatInput.style.height = `${chatInput.scrollHeight}px`;
  }

  function update() {
    const focused = document.activeElement;
    const trackViewport = mobile.matches && viewport && Math.abs(viewport.scale - 1) < 0.05 && viewport.height > 0;
    const editing = shell.contains(focused) && focused.matches(fields);
    if (layoutWidth !== window.innerWidth) {
      layoutWidth = window.innerWidth;
      restingHeight = undefined;
    }
    const wasKeyboard = shell.hasAttribute('data-keyboard');
    const keyboard = Boolean(trackViewport && (editing || wasKeyboard) &&
      viewport.height + 100 < (restingHeight ?? window.innerHeight));

    const height = trackViewport ? `${Math.floor(viewport.height)}px` : '';
    const top = trackViewport ? `${Math.max(0, Math.round(viewport.offsetTop))}px` : '';
    const bottom = trackViewport
      ? `${Math.max(0, Math.round(root.clientHeight - viewport.height - viewport.offsetTop))}px`
      : '';
    if (!trackViewport) root.style.removeProperty('--sky-paint-height');
    else if (!keyboard) {
      if (!editing) restingHeight = viewport.height;
      root.style.setProperty('--sky-paint-height', height);
    }

    if (height === root.style.getPropertyValue('--mobile-height') &&
      top === root.style.getPropertyValue('--mobile-top') &&
      bottom === root.style.getPropertyValue('--mobile-bottom') && keyboard === wasKeyboard) return;

    const keepChatLatest = (keyboard || wasKeyboard) && chat.clientHeight &&
      root.scrollHeight - root.clientHeight - root.scrollTop <= 2;
    root.style.setProperty('--mobile-height', height);
    root.style.setProperty('--mobile-top', top);
    root.style.setProperty('--mobile-bottom', bottom);
    shell.toggleAttribute('data-keyboard', keyboard);
    sizeChatInput();
    if (keepChatLatest) root.scrollTop = root.scrollHeight;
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
  viewport?.addEventListener('scrollend', scheduleUpdate);
  window.addEventListener('resize', scheduleUpdate);
  window.addEventListener('pageshow', scheduleUpdate);
  mobile.addEventListener('change', scheduleUpdate);
  if (!supportsFieldSizing) chatInput.addEventListener('input', sizeChatInput);
  shell.addEventListener('focusin', scheduleUpdate);
  shell.addEventListener('focusout', scheduleUpdate);
  update();
}
