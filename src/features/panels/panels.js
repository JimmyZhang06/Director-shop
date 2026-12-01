import Chart from 'chart.js/auto';
import { ASSETS } from '../../data/assets.js';
import { SKY_MODES } from '../../data/presets.js';
import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { renderIcons } from '../../shared/icons.js';

let perfChartInstance = null;

function openBubble(key, renderAll) {
  if (state.activeBubble === key) {
    closeBubbleSheet();
    return;
  }
  state.activeBubble = key;
  document.getElementById('bubbleSheetBackdrop').classList.remove('hidden');
  renderBubbleDockState();
  renderBubbleSheet(renderAll);
  renderIcons();
}

function closeBubbleSheet() {
  state.activeBubble = null;
  document.getElementById('bubbleSheetBackdrop').classList.add('hidden');
  renderBubbleDockState();
}

export function renderBubbleDockState() {
  const enabledCount = state.contextItems.filter(c => c.enabled).length;
  document.getElementById('bubbleMemoryCount').textContent = String(enabledCount);

  document.querySelectorAll('.bubble-btn').forEach(btn => {
    if (btn.dataset.bubble === state.activeBubble) btn.classList.add('float-bubble-active');
    else btn.classList.remove('float-bubble-active');
  });

  const skyObj = SKY_MODES[state.skyIndex];
  document.body.setAttribute('data-sky', skyObj.key);
  document.getElementById('skyBubbleOrb').style.background = skyObj.grad;
  document.getElementById('skyBubbleTip').textContent = `天光 · ${skyObj.label}`;
}

function renderBubbleSheet(renderAll) {
  const eyebrow = document.getElementById('sheetEyebrow');
  const title = document.getElementById('sheetTitle');
  const body = document.getElementById('sheetBody');
  const key = state.activeBubble;

  if (key === 'memory') {
    eyebrow.textContent = 'CONTEXT USED · MERCHANT MEMORY';
    title.textContent = '本次引用的商家记忆';
    body.innerHTML = `
      <p class="text-xs text-ink-secondary leading-relaxed">导演会自动结合以下小店资料进行创作。你可以随时移除或恢复任意一项，让生成结果始终贴合你的店面气质。</p>
      <div class="space-y-3">
        ${state.contextItems.map(item => `
          <div class="bg-white/75 border ${item.enabled ? 'border-ink-primary/10' : 'border-ink-primary/5 opacity-55'} rounded-2xl p-4 transition-all">
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <span class="font-mono text-[10px] text-warm-accent">${escapeHtml(item.type)}</span>
              <button data-toggle-ctx="${item.id}" class="text-[11px] px-2.5 py-0.5 rounded-full border border-ink-primary/12 bg-white hover:border-warm-accent text-ink-primary transition-colors">
                ${item.enabled ? '✓ 已引用' : '已移除'}
              </button>
            </div>
            <div class="text-sm font-medium text-ink-primary">${escapeHtml(item.title)}</div>
            <p class="text-xs text-ink-secondary mt-1 leading-relaxed">${escapeHtml(item.detail)}</p>
          </div>
        `).join('')}
      </div>
    `;
    body.querySelectorAll('[data-toggle-ctx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const it = state.contextItems.find(x => x.id === btn.dataset.toggleCtx);
        if (it) {
          it.enabled = !it.enabled;
          renderBubbleDockState();
          renderBubbleSheet(renderAll);
          showToast(it.enabled ? `已恢复引用：${it.title}` : `已移除引用：${it.title}`);
        }
      });
    });
  }

  else if (key === 'reference') {
    eyebrow.textContent = 'REFERENCE ANALYSIS · SHOT OBSERVATION';
    title.textContent = '参考视频拆解与导演配方';
    body.innerHTML = `
      <p class="text-xs text-ink-secondary leading-relaxed">将参考视频拆解为镜头证据帧，并严格区分「直接观察」与「模型推断」，提炼成可复用的 Director Recipe。</p>
      <div class="space-y-3">
        <div class="bg-white/75 border border-ink-primary/10 rounded-2xl p-4 space-y-2.5">
          <div class="flex items-center justify-between font-mono text-[10px]">
            <span class="text-warm-accent">SHOT 01 · 00:00–00:04 · HOOK</span>
            <span class="text-warm-sage">置信度 0.92</span>
          </div>
          <div class="flex gap-3">
            <img src="${ASSETS.cafe}" alt="证据帧1" class="w-16 h-20 object-cover rounded-xl shrink-0" />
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
            <img src="${ASSETS.florist}" alt="证据帧2" class="w-16 h-20 object-cover rounded-xl shrink-0" />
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
    document.getElementById('btnApplyRecipeSheet').addEventListener('click', () => {
      closeBubbleSheet();
      state.stage = 'editor';
      renderAll();
      showToast('已套用 Morning Light Film v1.2 导演配方');
    });
  }

  else if (key === 'library') {
    eyebrow.textContent = 'MERCHANT LIBRARY';
    title.textContent = '素材与导演配方库';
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
      <div class="grid grid-cols-2 gap-3.5">
        ${filtered.map(it => it.isRecipe ? `
          <div class="col-span-2 bg-white/80 border border-ink-primary/10 rounded-2xl p-4 flex items-center justify-between gap-3">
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
            </div>
          </div>
        `).join('')}
      </div>
    `;
    body.querySelectorAll('[data-lib-f]').forEach(b => {
      b.addEventListener('click', () => { state.libraryFilter = b.dataset.libF; renderBubbleSheet(renderAll); });
    });
    body.querySelectorAll('[data-use-recipe]').forEach(b => {
      b.addEventListener('click', () => { closeBubbleSheet(); state.stage = 'editor'; renderAll(); showToast('已载入配方至当前分镜'); });
    });
  }

  else if (key === 'performance') {
    eyebrow.textContent = 'PERFORMANCE INSIGHTS · SYNTHETIC DEMO DATA';
    title.textContent = '表现复盘与留存归因';
    body.innerHTML = `
      <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/80 border border-ink-primary/10 text-[10px] font-mono text-ink-secondary">
        <span>模拟演示数据 (Synthetic Demo Data) · CSV 导入示例</span>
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
        <div class="relative h-48">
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
      closeBubbleSheet();
      state.stage = 'editor';
      state.copilotMessages.push({ role: 'director', text: '已带入复盘假设：建议测试将第 1 镜缩短至 3 秒让主角细节更早出现。需要我直接帮你调整吗？' });
      renderAll();
    });
    setTimeout(() => {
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
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { color: 'rgba(30,34,39,0.06)' }, ticks: { color: '#5D646E', font: { size: 10 } } },
            y: { min: 0, max: 100, grid: { color: 'rgba(30,34,39,0.06)' }, ticks: { color: '#5D646E', callback: v => v + '%' } }
          }
        }
      });
    }, 40);
  }

  else if (key === 'profile') {
    eyebrow.textContent = 'STORE PROFILE & BUDGET';
    title.textContent = '我的小店档案与预算';
    body.innerHTML = `
      <div class="space-y-4 text-xs">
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
      <div class="space-y-2">
        <div class="text-xs text-ink-secondary">天光背景主题</div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          ${SKY_MODES.map((m, idx) => `
            <button data-pick-sky-idx="${idx}" class="py-2 rounded-xl border text-xs transition-all ${state.skyIndex === idx ? 'bg-ink-primary text-white border-ink-primary' : 'bg-white/75 border-ink-primary/10 text-ink-primary'}">${m.label}</button>
          `).join('')}
        </div>
      </div>
    `;
    document.getElementById('btnSaveShop').addEventListener('click', () => {
      state.shopName = document.getElementById('shopNameInput').value.trim() || '我的小店';
      state.shopTone = document.getElementById('shopToneInput').value.trim();
      state.shopAvoid = document.getElementById('shopAvoidInput').value.trim();
      state.contextItems[0].title = `${state.shopName} · 品牌调性`;
      state.contextItems[0].detail = state.shopTone;
      closeBubbleSheet();
      renderAll();
      showToast(`已记住「${state.shopName}」的风格偏好`);
    });
    body.querySelectorAll('[data-pick-sky-idx]').forEach(b => {
      b.addEventListener('click', () => {
        state.skyIndex = parseInt(b.dataset.pickSkyIdx, 10);
        renderBubbleDockState();
        renderBubbleSheet(renderAll);
      });
    });
  }
}

export function initPanels(renderAll) {
  document.querySelectorAll('.bubble-btn, .bubble-trigger').forEach(btn => {
    btn.addEventListener('click', () => openBubble(btn.dataset.bubble, renderAll));
  });
  document.getElementById('btnCloseBubbleSheet').addEventListener('click', closeBubbleSheet);
  document.getElementById('bubbleSheetBackdrop').addEventListener('click', e => {
    if (e.target.id === 'bubbleSheetBackdrop') closeBubbleSheet();
  });

  document.getElementById('btnCycleSkyBubble').addEventListener('click', () => {
    state.skyIndex = (state.skyIndex + 1) % SKY_MODES.length;
    renderBubbleDockState();
    showToast(`已切换天光：${SKY_MODES[state.skyIndex].label}`);
  });
}
