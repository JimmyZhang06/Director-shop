import { editorState } from '../storyboard/state.js';
import { state } from '../../app/state.js';
import { ASSETS } from '../../data/assets.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { goToStage } from '../../app/router.js';
import { pushVersion } from '../storyboard/model.js';
import { applyRecipe, mountShotMedia } from './shot-media.js';
import { mountSampleProducts } from '../catalog/sample-products.js';

export function mount(body) {
  const content = document.createElement('div');
  content.className = 'space-y-5';
  body.append(content);
  const samples = document.createElement('section');
  samples.className = 'space-y-3';
  mountSampleProducts(samples);

  function render() {
    const items = [
      { type: 'shop', tag: '画面参考', title: '清晨窗边手冲咖啡', meta: '示例素材', img: ASSETS.cafe },
      { type: 'shop', tag: '画面参考', title: '纱帘白洋桔梗花束', meta: '示例素材', img: ASSETS.florist },
      { type: 'generated', tag: '生成镜头', title: '晨光微距露珠', meta: '3:4 · 已选用', img: ASSETS.droplet },
      { type: 'generated', tag: '生成镜头', title: '琥珀瓶身静物', meta: '3:4 · 已选用', img: ASSETS.bottle },
      { type: 'recipe', tag: 'DIRECTOR RECIPE', title: 'Morning Light Film v1.2', meta: 'Approved · 4 镜 · 15s', isRecipe: true }
    ];
    const filtered = state.libraryFilter === 'all' ? items : items.filter(i => i.type === state.libraryFilter);

    content.innerHTML = `
      <div class="flex items-center gap-1.5 flex-wrap">
        ${[['all', '全部'], ['product', '商品素材'], ['shop', '店面素材'], ['generated', '生成镜头'], ['recipe', '导演配方']].map(([k, lbl]) => `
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
    if (state.libraryFilter === 'all' || state.libraryFilter === 'product') content.children[0].after(samples);
    content.querySelectorAll('[data-lib-f]').forEach(b => {
      b.addEventListener('click', () => { state.libraryFilter = b.dataset.libF; render(); });
    });
    content.querySelectorAll('[data-use-asset]').forEach(button => button.addEventListener('click', () => {
      const shot = editorState.shots.find(item => item.id === editorState.activeShotId);
      if (!shot) return;
      shot.altImage = shot.image;
      shot.image = items[Number(button.dataset.useAsset)].img;
      pushVersion('替换镜头素材');
      goToStage('editor');
      showToast('已替换当前镜头的素材');
    }));
    content.querySelectorAll('[data-use-recipe]').forEach(b => {
      b.addEventListener('click', applyRecipe);
    });
  }

  render();
  const uploads = document.createElement('div');
  body.append(uploads);
  return mountShotMedia(uploads, 'library');
}
