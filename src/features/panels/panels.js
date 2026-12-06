import './panels.css';
import { SKY_MODES } from '../../data/presets.js';
import { state } from '../../app/state.js';
import { showToast } from '../../shared/dom.js';
import { renderIcons } from '../../shared/icons.js';
import { goToTool } from '../../app/router.js';

const toolPages = {
  memory: ['商家记忆', () => import('./memory.js')],
  reference: ['参考片拆解', () => import('./reference.js')],
  library: ['素材与配方', () => import('./library.js')],
  performance: ['表现复盘', () => import('./performance.js')],
  comments: ['评论复盘演示', () => import('./comments.js')],
  sky: ['天光氛围', () => import('./sky.js')],
};

let toolView;
let disposeTool;

export function setToolPage(key, {refresh = false} = {}) {
  const previous = state.activeBubble;
  state.activeBubble = key ?? null;
  if (previous === state.activeBubble && !refresh) return;
  const page = document.getElementById('toolPage');
  page.hidden = !key;
  disposeTool?.();
  disposeTool = undefined;
  toolView?.remove();
  toolView = null;
  if (!key) return;

  const title = document.getElementById('toolTitle');
  const host = document.getElementById('toolBody');
  const view = toolView = document.createElement('div');
  const [label, load] = toolPages[key];
  view.className = 'space-y-5';
  host.dataset.tool = key;
  host.append(view);
  title.textContent = label;
  title.focus({preventScroll: true});
  page.scrollTop = 0;
  void load().then(({mount}) => {
    if (toolView !== view) return;
    disposeTool = mount(view, {updateDock: renderBubbleDockState});
    renderIcons();
  }).catch(() => {
    if (toolView === view) showToast('暂时无法打开快捷工具，请重试');
  });
}

export function renderBubbleDockState() {
  const enabledCount = state.contextItems.filter(c => c.enabled).length;
  document.getElementById('bubbleMemoryCount').textContent = String(enabledCount);

  document.querySelectorAll('.bubble-btn').forEach(btn => {
    const active = btn.dataset.bubble === state.activeBubble;
    btn.classList.toggle('float-bubble-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  const skyObj = SKY_MODES[state.skyIndex];
  const root = document.documentElement;
  if (root.dataset.sky !== skyObj.key) {
    root.dataset.sky = skyObj.key;
    const themeColor = getComputedStyle(root).getPropertyValue('--sky-bottom-color').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor);
  }
  document.getElementById('skyBubbleOrb').style.background = skyObj.grad;
  document.getElementById('skyBubbleTip').textContent = `天光 · ${skyObj.label}`;
}

export function initPanels() {
  document.querySelectorAll('.bubble-btn, .bubble-trigger').forEach(btn => {
    btn.addEventListener('click', () => {
      goToTool(btn.dataset.bubble);
    });
  });
  document.getElementById('btnReturnToStage').addEventListener('click', () => goToTool(null));
}
