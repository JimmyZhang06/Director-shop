import { shopExamples } from '../../data/shop-examples.js';
import { escapeHtml } from '../../shared/dom.js';
import archive from '../cases/shiguang.json';
import { takeIdeaToChat } from '../chat/tool-idea.js';
import { applyRecipe, mountShotMedia } from './shot-media.js';

const archivePhases = [
  {indices: [0, 2], role: '开场钩子', title: '带走，还是坐一会儿？',
    observation: '杯盖滑过柜台，切到窗边空椅，再切到落在桌面的陶杯。开场字幕只问「带走？」。',
    adaptation: '先用一个小动作提问，然后用第二个画面回答。让观众很快看懂场景。'},
  {indices: [3, 6], role: '商品细节', title: '把手冲拆成看得见的动作',
    observation: '称豆、落粉、壶嘴靠近和注水分开拍。窗光、木色和景别在切换中保持连贯。',
    adaptation: '先用原片保留真实动作，再按动作切镜。可以用落冰或拆包装替代手冲动作。'},
  {indices: [7, 9], role: '到店引导', title: '从递杯留到坐下',
    observation: '递杯、走向窗边、坐下，最后给出店名和今日推荐。尾段明显放慢。',
    adaptation: '想做引流时，将最后几秒留给经过核对的店名、门店页和到店时段。'},
];

const archiveExample = {
  title: '今天，在这儿喝', channel: '线下商品店 · 到店引流', duration: 18,
  video: '/cases/shiguang/final.mp4', poster: '/cases/shiguang/poster.jpg',
  takeaway: '用短动作打开问题，中段给商品细节，把观众下一步留到收尾。',
  shots: archivePhases.map((phase, index) => ({...phase,
    start: archive.shots[phase.indices[0]].start, end: archive.shots[phase.indices[1]].end,
    image: `/cases/shiguang/shot-0${[1, 5, 9][index]}.jpg`, source: '已完成样片 · 生成镜头'})),
};

const examples = {
  archive: archiveExample,
  ...Object.fromEntries(Object.entries(shopExamples).map(([id, example]) => [id, {
    ...example.reference, channel: example.channel, poster: example.media[0].src,
    shots: example.reference.shots.map(shot => ({...shot, image: example.media[shot.media]?.src})),
  }])),
};

const seconds = value => Number(value.toFixed(2));

export function mount(body) {
  body.innerHTML = `
    <label class="block space-y-2 text-sm font-medium"><span>选择样片或分镜示例</span>
      <select data-reference-example class="tool-input bg-white/80" aria-label="选择样片或分镜示例">
        ${Object.entries(examples).map(([id, item]) => `<option value="${id}">${escapeHtml(item.title)}${item.video ? '' : '（分镜示例）'}</option>`).join('')}
      </select>
    </label>
    <section data-reference-breakdown class="space-y-4"></section>
    <div data-own-reference></div>`;
  const select = body.querySelector('select');
  const breakdown = body.querySelector('[data-reference-breakdown]');

  function render() {
    breakdown.querySelector('video')?.pause();
    const example = examples[select.value];
    breakdown.innerHTML = `
      <div class="reference-overview overflow-hidden rounded-2xl border border-ink-primary/10 bg-white/65">
        ${example.video ? `<video controls playsinline preload="metadata" poster="${example.poster}" src="${example.video}" aria-label="播放样片"></video>` :
          `<img src="${example.poster}" alt="${escapeHtml(example.title)}的示意画面" width="320" height="400">`}
        <div class="space-y-2 p-4">
          <p class="text-xs text-ink-secondary">${escapeHtml(example.channel)} · ${example.duration} 秒</p>
          <h2 class="font-serif text-xl">${escapeHtml(example.title)}</h2>
          <p class="text-xs text-ink-secondary">${example.video ? '成片 · AI 动态镜头与后期剪辑' : '分镜示例 · 含 AI 示意图与待补素材'}</p>
          <p class="text-sm leading-relaxed text-ink-primary">${escapeHtml(example.takeaway)}</p>
        </div>
      </div>
      <div class="space-y-2" aria-label="镜头拆解">
        ${example.shots.map((shot, index) => `<details class="rounded-xl border border-ink-primary/10 bg-white/65 p-3" ${index === 0 ? 'open' : ''}>
          <summary class="cursor-pointer text-sm font-medium">
            <span class="mr-2 text-xs tabular-nums text-ink-secondary">${seconds(shot.start)}–${seconds(shot.end)} 秒</span>${escapeHtml(shot.title)}
          </summary>
          <div class="mt-3 flex gap-3">
            ${shot.image ? `<img class="h-20 w-16 shrink-0 rounded-lg object-cover" src="${shot.image}" loading="lazy" alt="${escapeHtml(shot.title)}">` : ''}
            <div class="min-w-0 space-y-2 text-xs leading-relaxed">
              <p class="font-medium">${escapeHtml(shot.role)} · ${escapeHtml(shot.source)}</p>
              <p class="text-ink-secondary"><strong>${example.video ? '画面观察' : '画面安排'}</strong> ${escapeHtml(shot.observation)}</p>
              <p class="text-ink-secondary"><strong>可借鉴拍法</strong> ${escapeHtml(shot.adaptation)}</p>
              ${example.video ? `<button type="button" class="editor-quiet-button" data-reference-seek="${shot.start}">从这里播放</button>` : ''}
            </div>
          </div>
        </details>`).join('')}
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" data-take-reference class="voice-orb rounded-full px-4 py-2 text-sm text-white">带着拍法去聊想法</button>
        ${example.video ? '<button type="button" id="btnApplyRecipeSheet" class="floating-pill px-4 py-2 text-sm">应用经典分镜配方</button>' : ''}
      </div>`;
  }

  select.addEventListener('change', render);
  breakdown.addEventListener('click', event => {
    const seek = event.target.closest('[data-reference-seek]');
    if (seek) {
      const video = breakdown.querySelector('video');
      video.currentTime = Number(seek.dataset.referenceSeek);
      void video.play().catch(() => {});
    } else if (event.target.closest('#btnApplyRecipeSheet')) applyRecipe();
    else if (event.target.closest('[data-take-reference]')) {
      const example = examples[select.value];
      takeIdeaToChat(`我想借鉴《${example.title}》的拍法。${example.takeaway} 请先问我拍什么商品、希望观众做什么。`);
    }
  });
  render();
  const dispose = mountShotMedia(body.querySelector('[data-own-reference]'), 'reference');
  return () => {
    breakdown.querySelector('video')?.pause();
    dispose();
  };
}
