const textFields = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="number"]';

export function initMobileViewport(shell) {
  const mobile = matchMedia('(max-width: 1023px)');
  const viewport = window.visualViewport;
  let blurTimer;

  function update() {
    const field = document.activeElement;
    const typing = mobile.matches && shell.contains(field) && field.matches(textFields);
    shell.classList.toggle('is-typing', typing);
    if (typing && viewport && viewport.scale < 1.05) {
      shell.style.setProperty('--visible-height', `${viewport.height}px`);
      shell.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
    } else {
      shell.style.removeProperty('--visible-height');
      shell.style.removeProperty('--visible-top');
    }
  }

  shell.addEventListener('focusin', () => {
    clearTimeout(blurTimer);
    update();
  });
  shell.addEventListener('focusout', () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(update, 180);
  });
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  mobile.addEventListener('change', update);
}
