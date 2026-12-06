export function initMobileKeyboard(shell) {
  const viewport = window.visualViewport;
  const mobile = matchMedia('(max-width: 1023px)');
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  shell.toggleAttribute('data-standalone', standalone);
  const root = document.documentElement;
  const fields = 'textarea, input[type="text"]';
  const chat = shell.querySelector('#chatScroll');
  const composer = shell.querySelector('.chat-composer');
  const supportsFieldSizing = CSS.supports('field-sizing', 'content');
  const chatInput = shell.querySelector('#chatInput');
  let frame;
  let restingHeight;
  let layoutWidth;

  function syncComposerClearance() {
    const height = composer.offsetHeight;
    const value = `${height}px`;
    if (!height || chat.style.getPropertyValue('--chat-composer-clearance') === value) return;
    const atEnd = chat.clientHeight && chat.scrollHeight - chat.clientHeight - chat.scrollTop <= 2;
    chat.style.setProperty('--chat-composer-clearance', value);
    if (atEnd) chat.scrollTop = chat.scrollHeight;
  }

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
    const widthChanged = layoutWidth !== window.innerWidth;
    if (widthChanged) {
      layoutWidth = window.innerWidth;
      restingHeight = undefined;
    }
    const wasKeyboard = shell.hasAttribute('data-keyboard');
    const keyboard = Boolean(trackViewport && (editing || wasKeyboard) &&
      viewport.height + 100 < (restingHeight ?? window.innerHeight));

    const useLayoutViewport = trackViewport && standalone && !keyboard;
    const visibleHeight = useLayoutViewport ? Math.max(root.clientHeight, viewport.height) : viewport?.height;
    const height = trackViewport ? `${Math.floor(visibleHeight)}px` : '';
    const top = trackViewport ? `${useLayoutViewport ? 0 : Math.max(0, Math.round(viewport.offsetTop))}px` : '';
    if (!trackViewport) root.style.removeProperty('--sky-paint-height');
    else if (!keyboard) {
      if (!editing) restingHeight = visibleHeight;
      root.style.setProperty('--sky-paint-height', height);
    }

    const heightChanged = height !== root.style.getPropertyValue('--mobile-height');
    const layoutChanged = heightChanged || widthChanged || keyboard !== wasKeyboard;
    if (!layoutChanged && top === root.style.getPropertyValue('--mobile-top')) return;

    // A viewport pan moves the shell, but should not move the reader through the conversation.
    const keepChatLatest = trackViewport && layoutChanged && chat.clientHeight &&
      chat.scrollHeight - chat.clientHeight - chat.scrollTop <= 2;
    root.style.setProperty('--mobile-height', height);
    root.style.setProperty('--mobile-top', top);
    shell.toggleAttribute('data-keyboard', keyboard);
    if (layoutChanged) sizeChatInput();
    if (keepChatLatest) chat.scrollTop = chat.scrollHeight;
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
  if ('ResizeObserver' in window) {
    const composerObserver = new ResizeObserver(syncComposerClearance);
    composerObserver.observe(composer, {box: 'border-box'});
  }
  syncComposerClearance();
  update();
}
