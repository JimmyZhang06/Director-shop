import { ASSETS } from '../../data/assets.js';
import { applyRecipe, mountShotMedia } from './shot-media.js';

export function mount(body) {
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
  document.getElementById('btnApplyRecipeSheet').addEventListener('click', applyRecipe);
  return mountShotMedia(body, 'reference');
}
