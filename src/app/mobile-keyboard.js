export function initMobileKeyboard(shell) {
  const viewport = window.visualViewport;
  const mobile = matchMedia('(max-width: 1023px)');
  const composers = '#chatInput, #copilotInput';
  const fields = 'textarea, input[type="text"]';
  let blurTimer;

  function update() {
    const focused = document.activeElement;
    const editing = mobile.matches && shell.contains(focused) && focused.matches(fields);
    const keyboard = editing && viewport && viewport.scale < 1.05 &&
      viewport.height + 100 < window.innerHeight;

    shell.toggleAttribute('data-composing', editing && focused.matches(composers));
    shell.toggleAttribute('data-keyboard', Boolean(keyboard));
    if (keyboard) shell.style.setProperty('--mobile-height', `${viewport.height}px`);
    else shell.style.removeProperty('--mobile-height');
  }

  viewport?.addEventListener('resize', () => {
    if (!blurTimer) update();
  });
  mobile.addEventListener('change', update);
  shell.addEventListener('focusin', event => {
    if (blurTimer && event.target.matches('#btnSendChat, #btnSendCopilot')) return;
    clearTimeout(blurTimer);
    blurTimer = undefined;
    update();
  });
  shell.addEventListener('focusout', () => {
    clearTimeout(blurTimer);
    // Keep the composer in place until a tap on Send has completed.
    blurTimer = setTimeout(() => {
      blurTimer = undefined;
      update();
    }, 180);
  });
}
