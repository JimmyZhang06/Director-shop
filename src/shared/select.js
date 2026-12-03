export function initCustomSelects(root) {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) return;

  const triggers = new WeakMap();
  let active;
  const menu = document.createElement('div');
  menu.id = 'director-select-options';
  menu.className = 'select-options';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;
  document.body.append(menu);

  function close(restoreFocus = false) {
    const previous = active;
    active = null;
    if (menu.hasAttribute('popover') && !menu.hidden) menu.hidePopover();
    menu.hidden = true;
    if (!previous) return;
    previous.button.setAttribute('aria-expanded', 'false');
    previous.button.removeAttribute('aria-activedescendant');
    if (restoreFocus && previous.button.isConnected) previous.button.focus({ preventScroll: true });
  }

  function position() {
    if (!active) return;
    const rect = active.button.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      close();
      return;
    }
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const upward = below < Math.min(240, menu.scrollHeight) && above > below;
    const maxHeight = Math.min(260, upward ? above : below);
    const width = Math.min(Math.max(rect.width, 156), window.innerWidth - 16);
    menu.style.width = `${width}px`;
    menu.style.maxHeight = `${Math.max(40, maxHeight)}px`;
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    menu.style.top = `${upward ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6}px`;
  }

  function highlight(index, scroll = true) {
    const option = menu.children[index];
    if (!option || option.getAttribute('aria-disabled') === 'true') return;
    active.index = index;
    Array.from(menu.children).forEach(element => element.classList.toggle('is-highlighted', element === option));
    active.button.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  }

  function open(select, button) {
    close();
    if (select.disabled || !select.options.length) return;
    active = { select, button, index: -1 };
    const dialog = button.closest('dialog[open]');
    if (dialog) {
      dialog.append(menu);
      menu.setAttribute('popover', 'manual');
    } else {
      document.body.append(menu);
      menu.removeAttribute('popover');
    }
    menu.setAttribute('aria-label', button.getAttribute('aria-label') || '选项');
    menu.replaceChildren(...Array.from(select.options, (option, index) => {
      const item = document.createElement('div');
      item.id = 'director-select-option-' + index;
      item.dataset.option = index;
      item.hidden = option.hidden;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(index === select.selectedIndex));
      item.setAttribute('aria-disabled', String(option.hidden || option.disabled || option.parentElement.disabled === true));
      item.textContent = option.label;
      return item;
    }));
    button.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    if (dialog) menu.showPopover();
    menu.scrollTop = 0;
    position();
    if (!active) return;
    const initial = menu.children[select.selectedIndex]?.getAttribute('aria-disabled') === 'false'
      ? select.selectedIndex : Array.from(menu.children).findIndex(item => item.getAttribute('aria-disabled') === 'false');
    highlight(initial);
  }

  function choose(index) {
    const { select } = active;
    if (menu.children[index]?.getAttribute('aria-disabled') !== 'false') return;
    close(true);
    if (select.selectedIndex === index) return;
    select.selectedIndex = index;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function handleKeys(event, select, button) {
    const { key } = event;
    if (key === 'Tab') {
      close();
      return;
    }
    if (key === 'Escape' && active?.button === button) {
      event.preventDefault();
      close(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) {
      if (active?.button === button && key.length === 1 && !event.ctrlKey && !event.metaKey) {
        const index = Array.from(menu.children).findIndex(item => item.getAttribute('aria-disabled') === 'false' &&
          item.textContent.toLocaleLowerCase().startsWith(key.toLocaleLowerCase()));
        if (index !== -1) highlight(index);
      }
      return;
    }
    event.preventDefault();
    if (active?.button !== button) {
      open(select, button);
      return;
    }
    if (key === 'Enter' || key === ' ') {
      choose(active.index);
      return;
    }
    const options = Array.from(menu.children);
    const available = options.map((_, index) => index).filter(index => options[index].getAttribute('aria-disabled') === 'false');
    const current = available.indexOf(active.index);
    const index = key === 'Home' ? available[0] : key === 'End' ? available[available.length - 1] :
      available[Math.max(0, Math.min(available.length - 1, current + (key === 'ArrowUp' ? -1 : 1)))];
    highlight(index);
  }

  function enhance(select) {
    if (!select.isConnected || select.multiple || select.size > 1) return;
    if (select.closest('dialog') && typeof menu.showPopover !== 'function') return;
    let button = triggers.get(select);
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = select.className + ' select-trigger';
      button.setAttribute('role', 'combobox');
      button.setAttribute('aria-haspopup', 'listbox');
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-controls', menu.id);
      button.setAttribute('aria-label', select.getAttribute('aria-label') ||
        select.labels?.[0]?.textContent.trim() || select.previousElementSibling?.textContent.trim() || '选择选项');
      button.append(document.createElement('span'));
      button.addEventListener('click', event => {
        event.preventDefault();
        if (active?.button === button) close();
        else open(select, button);
      });
      button.addEventListener('keydown', event => handleKeys(event, select, button));
      select.addEventListener('change', () => enhance(select));
      select.addEventListener('invalid', event => {
        event.preventDefault();
        button.focus();
        open(select, button);
      });
      select.classList.add('select-source');
      select.tabIndex = -1;
      select.setAttribute('aria-hidden', 'true');
      select.after(button);
      triggers.set(select, button);
    }
    button.disabled = select.disabled || !select.options.length;
    const label = select.selectedOptions[0]?.label || '请选择';
    if (button.firstChild.textContent !== label) button.firstChild.textContent = label;
  }

  root.querySelectorAll('select').forEach(enhance);
  new MutationObserver(mutations => {
    if (active && !active.button.isConnected) close();
    const changed = new Set();
    for (const mutation of mutations) {
      const select = mutation.target.closest?.('select');
      if (select) changed.add(select);
      for (const node of mutation.addedNodes) {
        if (node.matches?.('select')) changed.add(node);
        node.querySelectorAll?.('select').forEach(item => changed.add(item));
      }
    }
    changed.forEach(enhance);
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });

  menu.addEventListener('pointerdown', event => event.preventDefault());
  menu.addEventListener('click', event => {
    const item = event.target.closest('[data-option]');
    if (active && item) choose(Number(item.dataset.option));
  });
  document.addEventListener('pointerdown', event => {
    if (active && !active.button.contains(event.target) && !menu.contains(event.target)) close();
  });
  document.addEventListener('close', event => {
    if (active && event.target.contains(active.button)) close();
  }, true);
  window.addEventListener('resize', position);
  document.addEventListener('scroll', event => {
    if (event.target !== menu) position();
  }, true);
}
