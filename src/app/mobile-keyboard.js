export function initMobileKeyboard(shell) {
  const viewport = window.visualViewport;
  if (!viewport) return;

  const mobile = matchMedia('(max-width: 1023px)');
  const fields = 'textarea, input[type="text"]';

  function update() {
    const focused = document.activeElement;
    const keyboard = mobile.matches && viewport.scale < 1.05 &&
      shell.contains(focused) && focused.matches(fields) &&
      viewport.height + 100 < window.innerHeight;

    shell.toggleAttribute('data-keyboard', keyboard);
    if (keyboard) shell.style.setProperty('--mobile-height', `${viewport.height}px`);
    else shell.style.removeProperty('--mobile-height');
  }

  viewport.addEventListener('resize', update);
  shell.addEventListener('focusin', update);
  shell.addEventListener('focusout', () => requestAnimationFrame(update));
}
