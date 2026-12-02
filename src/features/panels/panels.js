import Chart from 'chart.js/auto';
import { mountMediaLibrary, mountPerformanceReports, releaseMediaPreviews } from './local-media.js';
import { ASSETS } from '../../data/assets.js';
import { SKY_MODES } from '../../data/presets.js';
import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { renderIcons } from '../../shared/icons.js';
import { getShotRanges, pushVersion } from '../storyboard/model.js';

let perfChartInstance = null;
let releaseReport;

const toolTitles = {
  memory: '商家记忆',
  reference: '参考片拆解',
  library: '素材与配方',
  performance: '表现复盘',
  profile: '小店档案',
  sky: '天光氛围'
};

function syncToolPage(renderAll, stopPlayback) {
  const key = location.hash.match(/^#\/tools\/([a-z]+)$/)?.[1];
  state.activeBubble = Object.prototype.hasOwnProperty.call(toolTitles, key) ? key : null;
  const page = document.getElementById('toolPage');
  page.hidden = !state.activeBubble;
  releaseMediaPreviews();
  releaseReport?.();
  releaseReport = undefined;
  if (perfChartInstance) {
    perfChartInstance.destroy();
    perfChartInstance = null;
  }
  if (state.activeBubble) {
    stopPlayback?.();
    page.scrollTop = 0;
    renderToolPage(renderAll);
  }
  renderAll();
  if (state.activeBubble) document.getElementById('toolTitle').focus({ preventScroll: true });
}

export function leaveToolPage(renderAll) {
  if (state.activeBubble) history.pushState(null, '', location.pathname + location.search);
  syncToolPage(renderAll);
}

function applyRecipe(renderAll) {
  const durations = [4, 3, 4, 4];
  const movements = ['慢慢推进', '温柔定格', '柔和横移', '轻轻拉远'];
  const previews = ['kb-push', 'kb-static', 'kb-pan', 'kb-pull'];
  state.shots.slice(0, durations.length).forEach((shot, index) => {
    shot.duration = durations[index];
    shot.cameraMotion = movements[index];
    shot.kbClass = previews[index];
  });
  pushVersion('Morning Light Film');
  state.activeShotId = state.shots[0].id;
  state.stage = 'editor';
  leaveToolPage(renderAll);
  showToast('已应用配方节奏，并保存为新分镜版本');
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
  document.body.setAttribute('data-sky', skyObj.key);
  const themeColor = getComputedStyle(document.body).getPropertyValue('--sky-status-color').trim();
  if (themeColor) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor);
  document.getElementById('skyBubbleOrb').style.background = skyObj.grad;
  document.getElementById('skyBubbleTip').textContent = `天光 · ${skyObj.label}`;
}

function renderToolPage(renderAll) {
  releaseMediaPreviews();
  const body = document.getElementById('toolBody');
  const key = state.activeBubble;
  document.getElementById('toolTitle').textContent = toolTitles[key];
  body.dataset.tool = key;

  if (key === 'memory') {
    body.innerHTML = `
      <p class="text-xs text-ink-secondary leading-relaxed">导演会自动结合以下小店资料进行创作。你可以随时移除或恢复任意一项，让生成结果始终贴合你的店面气质。</p>
      <div class="grid gap-3 md:grid-cols-2">
        ${state.contextItems.map(item => `
          <div class="bg-white/75 border ${item.enabled ? 'border-ink-primary/10' : 'border-ink-primary/5 opacity-55'} rounded-2xl p-4 transition-all">
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <span class="font-mono text-[10px] text-warm-accent">${escapeHtml(item.type)}</span>
              <button data-toggle-ctx="${escapeHtml(item.id)}" class="text-[11px] px-2.5 py-0.5 rounded-full border border-ink-primary/12 bg-white hover:border-warm-accent text-ink-primary transition-colors">
                ${item.enabled ? '✓ 已引用' : '已移除'}
              </button>
            </div>
            <button type="button" data-edit-memory="${escapeHtml(item.id)}" class="text-left text-sm font-medium text-ink-primary hover:underline">${escapeHtml(item.title)}</button>
            <p class="text-xs text-ink-secondary mt-1 leading-relaxed">${escapeHtml(item.detail)}</p>
          </div>
        `).join('')}
      </div>
      <form id="memoryForm" class="space-y-3 rounded-2xl bg-white/75 p-4">
        <h2 id="memoryFormTitle" class="font-medium">新增记忆</h2>
        <label class="block text-sm">标题<input name="title" required class="tool-input mt-1"></label>
        <label class="block text-sm">内容<textarea name="detail" required rows="3" class="tool-input mt-1"></textarea></label>
        <div class="flex flex-wrap gap-2">
          <button type="submit" class="voice-orb rounded-full px-4 py-2 text-sm text-white">保存记忆</button>
          <button type="reset" class="floating-pill px-4 py-2 text-sm">清空表单</button>
        </div>
      </form>
    `;
    const form = document.getElementById('memoryForm');
    let editingId = null;
    body.querySelectorAll('[data-edit-memory]').forEach(button => button.addEventListener('click', () => {
      const item = state.contextItems.find(entry => entry.id === button.dataset.editMemory);
      editingId = item.id;
      document.getElementById('memoryFormTitle').textContent = '编辑记忆';
      form.elements.namedItem('title').value = item.title;
      form.elements.namedItem('detail').value = item.detail;
      form.elements.namedItem('title').focus();
    }));
    form.addEventListener('reset', () => {
      editingId = null;
      document.getElementById('memoryFormTitle').textContent = '新增记忆';
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const data = new FormData(form);
      const title = data.get('title').trim();
      const detail = data.get('detail').trim();
      if (!title || !detail) return;
      const item = state.contextItems.find(entry => entry.id === editingId);
      if (item) Object.assign(item, { title, detail });
      else state.contextItems.push({ id: crypto.randomUUID(), title, detail, type: '商家记忆', enabled: true });
      renderBubbleDockState();
      renderToolPage(renderAll);
      showToast('已保存商家记忆');
    });
    body.querySelectorAll('[data-toggle-ctx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const it = state.contextItems.find(x => x.id === btn.dataset.toggleCtx);
        if (it) {
          it.enabled = !it.enabled;
          renderBubbleDockState();
          renderToolPage(renderAll);
          showToast(it.enabled ? `已恢复引用：${it.title}` : `已移除引用：${it.title}`);
        }
      });
    });
  }

  else if (key === 'reference') {
    body.innerHTML = `
      <p class="text-xs text-ink-secondary leading-relaxed">查看示例参考片的关键帧、镜头观察与运镜推断，并复用提炼出的导演配方。</p>
      <div class="grid gap-3 lg:grid-cols-2">
        <div class="bg-white/75 border border-ink-primary/10 rounded-2xl p-4 space-y-2.5">
          <div class="flex items-center justify-between font-mono text-[10px]">
            <span class="text-warm-accent">SHOT 01 · 00:00–00:04 · HOOK</span>
            <span class="text-warm-sage">置信度 0.92</span>
          </div>
          <div class="flex gap-3">
            <img src="${ASSETS.cafe}" alt="证据帧1" class="w-20 sm:w-28 aspect-[4/5] object-cover rounded-xl shrink-0" />
            <div class="text-xs space-y-1.5">
              <div><span class="font-medium text-ink-primary">直接观察：</span><span class="text-ink-secondary">清晨窗边侧光；木桌居中构图；热气在逆光中清晰可见。</span></div>
              <div><span class="font-medium text-ink-primary">模型推断：</span><span class="text-ink-secondary">可能使用缓慢推进运镜增强沉浸感（焦段不可由抽帧断言）。</span></div>
            </div>
          </div>
        </div>
        <div class="bg-white/75 border border-ink-primary/10 rounded-2xl p-4 space-y-2.5">
          <div class="flex items-center justify-between font-mono text-[10px]">
            <span class="text-warm-accent">SHOT 02 · 00:04–00:08 · DETAIL</span>
            <span class="text-warm-sage">置信度 0.89</span>
          </div>
          <div class="flex gap-3">
            <img src="${ASSETS.florist}" alt="证据帧2" class="w-20 sm:w-28 aspect-[4/5] object-cover rounded-xl shrink-0" />
            <div class="text-xs space-y-1.5">
              <div><span class="font-medium text-ink-primary">直接观察：</span><span class="text-ink-secondary">浅蓝与暖杏墙面光影对比；低饱和度、留白充足。</span></div>
              <div><span class="font-medium text-ink-primary">模型推断：</span><span class="text-ink-secondary">节奏克制舒缓，适合小店日常氛围短片。</span></div>
            </div>
          </div>
        </div>
      </div>
      <div class="bg-white/80 border border-warm-accent/30 rounded-2xl p-4 space-y-3">
        <div class="text-xs font-medium text-ink-primary">已提炼配方：Morning Light Film v1.2</div>
        <p class="text-[11px] text-ink-secondary leading-relaxed">开场窗光 Hook (4s) → 细节微距 (3s) → 空间一瞥 (4s) → 温柔收尾 (4s)</p>
        <button id="btnApplyRecipeSheet" class="w-full py-2.5 rounded-full voice-orb text-white text-xs font-medium">应用此配方并去分镜编辑器查看</button>
      </div>
    `;
    document.getElementById('btnApplyRecipeSheet').addEventListener('click', () => applyRecipe(renderAll));
  }

  else if (key === 'library') {
    const items = [
      { type: 'shop', tag: '实拍/参考', title: '清晨窗边手冲咖啡', meta: 'Rights: Approved', img: ASSETS.cafe },
      { type: 'shop', tag: '实拍/参考', title: '纱帘白洋桔梗花束', meta: 'Rights: Approved', img: ASSETS.florist },
      { type: 'generated', tag: '生成镜头', title: '晨光微距露珠', meta: '3:4 · 已选用', img: ASSETS.droplet },
      { type: 'generated', tag: '生成镜头', title: '琥珀瓶身静物', meta: '3:4 · 已选用', img: ASSETS.bottle },
      { type: 'recipe', tag: 'DIRECTOR RECIPE', title: 'Morning Light Film v1.2', meta: 'Approved · 4 镜 · 15s', isRecipe: true }
    ];
    const filtered = state.libraryFilter === 'all' ? items : items.filter(i => i.type === state.libraryFilter);

    body.innerHTML = `
      <div class="flex items-center gap-1.5 flex-wrap">
        ${[['all', '全部'], ['shop', '店面素材'], ['generated', '生成镜头'], ['recipe', '导演配方']].map(([k, lbl]) => `
          <button data-lib-f="${k}" class="px-3 py-1 rounded-full text-xs border transition-colors ${state.libraryFilter === k ? 'bg-ink-primary text-white border-ink-primary' : 'bg-white/75 border-ink-primary/10 text-ink-secondary hover:text-ink-primary'}">${lbl}</button>
        `).join('')}
      </div>
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        ${filtered.map(it => it.isRecipe ? `
          <div class="col-span-full bg-white/80 border border-ink-primary/10 rounded-2xl p-4 flex items-center justify-between gap-3">
            <div>
              <div class="font-mono text-[10px] text-warm-sage">${escapeHtml(it.tag)}</div>
              <div class="font-serif text-sm text-ink-primary mt-0.5">${escapeHtml(it.title)}</div>
              <div class="text-[11px] text-ink-muted mt-0.5">${escapeHtml(it.meta)}</div>
            </div>
            <button data-use-recipe="1" class="px-3.5 py-1.5 rounded-full bg-ink-primary text-white text-xs shrink-0">复用</button>
          </div>
        ` : `
          <div class="bg-white/75 border border-ink-primary/10 rounded-2xl overflow-hidden flex flex-col">
            <div class="aspect-[4/3] overflow-hidden bg-white/50">
              <img src="${it.img}" alt="${escapeHtml(it.title)}" class="w-full h-full object-cover" />
            </div>
            <div class="p-3">
              <div class="font-mono text-[9px] text-warm-accent">${escapeHtml(it.tag)}</div>
              <div class="text-xs font-medium text-ink-primary mt-0.5 truncate">${escapeHtml(it.title)}</div>
              <div class="text-[10px] text-ink-muted mt-0.5">${escapeHtml(it.meta)}</div>
              <button type="button" data-use-asset="${items.indexOf(it)}" class="mt-3 rounded-full bg-ink-primary px-3 py-1.5 text-xs text-white">用于当前镜头</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
    body.querySelectorAll('[data-lib-f]').forEach(b => {
      b.addEventListener('click', () => { state.libraryFilter = b.dataset.libF; renderToolPage(renderAll); });
    });
    body.querySelectorAll('[data-use-asset]').forEach(button => button.addEventListener('click', () => {
      const shot = state.shots.find(item => item.id === state.activeShotId);
      if (!shot) return;
      shot.altImage = shot.image;
      shot.image = items[Number(button.dataset.useAsset)].img;
      pushVersion('替换镜头素材');
      state.stage = 'editor';
      leaveToolPage(renderAll);
      showToast('已替换当前镜头的素材');
    }));
    body.querySelectorAll('[data-use-recipe]').forEach(b => {
      b.addEventListener('click', () => applyRecipe(renderAll));
    });
  }

  else if (key === 'performance') {
    body.innerHTML = `
      <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/80 border border-ink-primary/10 text-[10px] font-mono text-ink-secondary">
        <span>模拟演示数据</span>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div class="bg-white/75 rounded-2xl p-3.5 border border-ink-primary/8">
          <div class="text-[10px] font-mono text-ink-muted">播放量</div>
          <div class="font-serif text-xl text-ink-primary mt-1">42,810</div>
        </div>
        <div class="bg-white/75 rounded-2xl p-3.5 border border-ink-primary/8">
          <div class="text-[10px] font-mono text-ink-muted">完播率</div>
          <div class="font-serif text-xl text-ink-primary mt-1">31.2%</div>
        </div>
      </div>
      <div class="bg-white/80 rounded-2xl p-4 border border-ink-primary/8">
        <div class="text-xs font-medium text-ink-primary mb-3">逐秒观众留存曲线 (点击节点查看对应镜头)</div>
        <div class="relative h-56 lg:h-80">
          <canvas id="perfBubbleChart"></canvas>
        </div>
      </div>
      <div id="perfHypothesisBox" class="bg-white/80 rounded-2xl p-4 border border-ink-primary/8 space-y-2.5 text-xs">
        <div class="font-mono text-[10px] text-warm-sage">可验证创作假设 (非因果结论)</div>
        <p class="text-ink-secondary leading-relaxed">在模拟数据中，前 3 秒留存平稳；下一轮值得测试将第 1 镜缩短至 3 秒、让主角细节更早出现，观察是否提升完播与到店点击。</p>
        <button id="btnPerfToEditor" class="w-full py-2 rounded-full voice-orb text-white text-xs font-medium">带着此假设回到分镜编辑器</button>
      </div>
    `;
    document.getElementById('btnPerfToEditor').addEventListener('click', () => {
      state.stage = 'editor';
      state.activeShotId = state.shots[0].id;
      state.copilotMessages.push({ role: 'director', text: '已带入复盘假设：建议测试将第 1 镜缩短至 3 秒让主角细节更早出现。需要我直接帮你调整吗？' });
      leaveToolPage(renderAll);
    });
    {
      const cv = document.getElementById('perfBubbleChart');
      if (!cv) return;
      if (perfChartInstance) perfChartInstance.destroy();
      perfChartInstance = new Chart(cv, {
        type: 'line',
        data: {
          labels: ['0s', '3s', '6s', '9s', '12s', '15s'],
          datasets: [{
            data: [100, 81, 66, 54, 41, 31],
            borderColor: '#C4845C',
            backgroundColor: 'rgba(196, 132, 92, 0.14)',
            borderWidth: 2,
            pointBackgroundColor: '#FFFFFF',
            pointBorderColor: '#C4845C',
            pointRadius: 4,
            fill: true,
            tension: 0.36
          }]
        },
        options: {
          onClick: (_, points) => {
            if (!points.length) return;
            const seconds = points[0].index * 3;
            const ranges = getShotRanges();
            const shot = ranges.find(item => seconds < item.end) ?? ranges[ranges.length - 1];
            if (!shot) return;
            state.activeShotId = shot.id;
            state.stage = 'editor';
            leaveToolPage(renderAll);
          },
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { color: 'rgba(30,34,39,0.06)' }, ticks: { color: '#5D646E', font: { size: 10 } } },
            y: { min: 0, max: 100, grid: { color: 'rgba(30,34,39,0.06)' }, ticks: { color: '#5D646E', callback: v => v + '%' } }
          }
        }
      });
    }
  }

  else if (key === 'profile') {
    body.innerHTML = `
      <div class="grid gap-6 lg:grid-cols-2 lg:items-start">
      <div class="space-y-4 text-sm">
        <div>
          <label class="block text-ink-secondary mb-1.5">小店名称</label>
          <input id="shopNameInput" type="text" value="${escapeHtml(state.shopName)}" class="w-full bg-white/85 border border-ink-primary/10 rounded-xl px-3.5 py-2.5 text-ink-primary outline-none focus:border-warm-accent" />
        </div>
        <div>
          <label class="block text-ink-secondary mb-1.5">偏好的视频气质</label>
          <input id="shopToneInput" type="text" value="${escapeHtml(state.shopTone)}" class="w-full bg-white/85 border border-ink-primary/10 rounded-xl px-3.5 py-2.5 text-ink-primary outline-none focus:border-warm-accent" />
        </div>
        <div>
          <label class="block text-ink-secondary mb-1.5">不想在视频里出现的话 (Restrictions)</label>
          <textarea id="shopAvoidInput" rows="2" class="w-full bg-white/85 border border-ink-primary/10 rounded-xl px-3.5 py-2.5 text-ink-primary outline-none focus:border-warm-accent resize-none">${escapeHtml(state.shopAvoid)}</textarea>
        </div>
        <button id="btnSaveShop" class="w-full py-2.5 rounded-full voice-orb text-white text-xs font-medium">保存小店记忆</button>
      </div>
      <div class="bg-white/75 rounded-2xl p-4 border border-ink-primary/8 space-y-2.5 text-xs">
        <div class="flex justify-between"><span class="text-ink-secondary">Demo 预算上限</span><span class="font-mono text-ink-primary">¥100.00</span></div>
        <div class="flex justify-between"><span class="text-ink-secondary">当前已用额度</span><span class="font-mono text-warm-accent">¥${state.budgetUsed.toFixed(2)}</span></div>
        <div class="w-full h-1.5 bg-ink-primary/10 rounded-full overflow-hidden">
          <div class="h-full bg-warm-accent transition-all" style="width:${Math.min(100, state.budgetUsed)}%"></div>
        </div>
      </div>
      </div>
    `;
    document.getElementById('btnSaveShop').addEventListener('click', () => {
      state.shopName = document.getElementById('shopNameInput').value.trim() || '我的小店';
      state.shopTone = document.getElementById('shopToneInput').value.trim();
      state.shopAvoid = document.getElementById('shopAvoidInput').value.trim();
      state.contextItems[0].title = `${state.shopName} · 品牌调性`;
      state.contextItems[0].detail = state.shopTone;
      renderAll();
      showToast(`已记住「${state.shopName}」的风格偏好`);
    });
  }

  else if (key === 'sky') {
    body.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        ${SKY_MODES.map((mode, index) => `
          <button data-sky-choice="${index}" aria-pressed="${index === state.skyIndex}" class="sky-choice rounded-2xl bg-white p-3 text-left text-sm ${mode.key === 'auto' ? 'col-span-full' : ''}">
            ${mode.key === 'auto' ? `
              <span class="flex items-center gap-3">
                <span aria-hidden="true" class="sky-auto-swatch block h-11 w-16 shrink-0 rounded-xl"></span>
                <span>
                  <span class="block font-medium">自动循环</span>
                  <span class="mt-0.5 block text-xs text-ink-secondary">四种天光缓慢交替，暮色渐回清晨</span>
                </span>
              </span>
            ` : `
              <span class="block aspect-video rounded-xl mb-3" style="background:${mode.grad}"></span>
              ${mode.label}
            `}
          </button>
        `).join('')}
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <button id="applySky" class="voice-orb rounded-full px-5 py-2 text-sm text-white">应用主题</button>
        <button id="resetSky" class="floating-pill px-5 py-2 text-sm">恢复默认</button>
      </div>
    `;
    let selected = state.skyIndex;
    const choices = body.querySelectorAll('[data-sky-choice]');
    choices.forEach(button => button.addEventListener('click', () => {
      selected = Number(button.dataset.skyChoice);
      choices.forEach((choice, index) => choice.setAttribute('aria-pressed', String(index === selected)));
    }));
    document.getElementById('applySky').addEventListener('click', () => {
      state.skyIndex = selected;
      renderBubbleDockState();
      showToast(SKY_MODES[selected].key === 'auto' ? '已开启天光自动循环' : `已应用${SKY_MODES[selected].label}主题`);
    });
    document.getElementById('resetSky').addEventListener('click', () => {
      state.skyIndex = 0;
      renderBubbleDockState();
      renderToolPage(renderAll);
    });
  }

  if (key === 'reference' || key === 'library') {
    const upload = document.createElement('section');
    upload.className = 'space-y-3 rounded-2xl border border-white bg-white/50 p-4';
    body.prepend(upload);
    mountMediaLibrary(upload, key, image => {
      const shot = state.shots.find(item => item.id === state.activeShotId);
      if (!shot) return;
      shot.altImage = shot.image;
      shot.image = image;
      pushVersion('导入画面');
      state.stage = 'editor';
      leaveToolPage(renderAll);
      showToast('已将画面用于当前镜头');
    }, () => state.activeBubble === key && upload.isConnected);
  }

  if (key === 'performance') {
    const demo = document.createElement('div');
    demo.className = 'space-y-5';
    demo.append(...body.childNodes);
    const reports = document.createElement('section');
    reports.className = 'space-y-3';
    body.append(reports, demo);
    releaseReport = mountPerformanceReports(reports, demo, Chart, () =>
      state.activeBubble === key && reports.isConnected);
  }
}

export function initPanels(renderAll, stopPlayback) {
  const sync = () => syncToolPage(renderAll, stopPlayback);
  document.querySelectorAll('.bubble-btn, .bubble-trigger').forEach(btn => {
    btn.addEventListener('click', () => {
      const hash = `#/tools/${btn.dataset.bubble}`;
      if (location.hash === hash) return;
      history.pushState(null, '', hash);
      sync();
    });
  });
  document.getElementById('btnReturnToStage').addEventListener('click', () => leaveToolPage(renderAll));
  window.addEventListener('popstate', sync);
  sync();
  return sync;
}
