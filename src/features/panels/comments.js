import './comments.css';
import { goToTool } from '../../app/router.js';
import { shopExamples } from '../../data/shop-examples.js';
import { escapeHtml } from '../../shared/dom.js';
import { takeIdeaToChat } from '../chat/tool-idea.js';

const ideas = {
  offline: {
    '午休能否外带': {
      title: '午休外带，从点单到取餐',
      shot: '从下单拍到拿到杯子，中间给外带包装一个近景。请店主先核对午休营业和团购可用时段。',
      check: '看下一条的评论里是否还会问午休外带和核销时段。',
    },
    '新品口味': {
      title: '第一口之前，先说清橙香和甜度',
      shot: '先拍橙皮与杯里的冷萃，再用一行字幕写店主核对过的配料、风味和甜度选项。',
      check: '把询问配料、甜度和能否调糖的评论分开看。',
    },
  },
  online: {
    '充电和包装': {
      title: '一盒里有哪些配件',
      shot: '实拍开箱，平铺当前发货款；用一个近景演示充电接口，在字幕写已核对的随盒配件。',
      check: '观察顾客是否还会问充电线和安装片是否随盒提供。',
    },
    '光线有多亮': {
      title: '同一个机位，看床边亮灯前后',
      shot: '用真机在固定曝光、固定机位下拍亮灯前后，把墙面和脚边地面都留在画面里。',
      check: '核对镜头是否说明了测试条件，再观察亮度和刺眼相关的提问。',
    },
  },
};

let selectedExample = 'offline';

export function openCommentDemo(example) {
  selectedExample = example;
  goToTool('comments');
}

export function mount(body) {
  body.classList.add('comment-demo');
  body.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <button type="button" class="floating-pill px-4 py-2 text-sm" data-return-to-review>← 返回表现复盘</button>
      <div class="flex flex-wrap gap-2" role="group" aria-label="选择评论案例">
        <button type="button" class="floating-pill px-4 py-2 text-sm" data-comment-example="offline">橙香冷萃</button>
        <button type="button" class="floating-pill px-4 py-2 text-sm" data-comment-example="online">感应小夜灯</button>
      </div>
    </div>
    <section class="comment-demo-case" aria-label="视频案例" data-comment-case></section>
    <div class="comment-demo-grid">
      <section class="comment-demo-card space-y-3" aria-labelledby="comment-topics-title">
        <h2 id="comment-topics-title" class="font-serif text-xl">顾客在问什么</h2>
        <div class="space-y-2" role="group" aria-label="按主题看评论" data-comment-topics></div>
      </section>
      <div class="min-w-0 space-y-4">
        <section class="comment-demo-card space-y-3" aria-live="polite" data-comment-evidence></section>
        <section class="comment-demo-card comment-demo-idea space-y-3" aria-labelledby="comment-idea-title">
          <p class="text-xs text-ink-secondary">下一条可以拍</p>
          <div class="space-y-3" data-comment-idea></div>
          <button type="button" class="voice-orb rounded-full px-4 py-2 text-sm text-white" data-comment-to-chat>把选题带去聊想法</button>
        </section>
      </div>
    </div>`;

  const caseHeader = body.querySelector('[data-comment-case]');
  const topicList = body.querySelector('[data-comment-topics]');
  const evidencePanel = body.querySelector('[data-comment-evidence]');
  const ideaPanel = body.querySelector('[data-comment-idea]');
  const caseButtons = body.querySelectorAll('[data-comment-example]');
  let idea;

  function selectTopic(index) {
    const {report} = shopExamples[selectedExample];
    const comment = report.comments[index];
    idea = ideas[selectedExample][comment.topic] ?? {title: report.next, shot: report.change, check: report.metric};
    for (const button of topicList.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.commentTopic) === index));
    }
    evidencePanel.innerHTML = `
      <p class="text-xs text-ink-secondary">代表评论 · ${escapeHtml(comment.topic)}</p>
      <ul class="comment-demo-quotes space-y-2 text-sm">
        ${comment.quotes.map(quote => `<li>「${escapeHtml(quote)}」</li>`).join('')}
      </ul>`;
    ideaPanel.innerHTML = `
      <h2 id="comment-idea-title" class="font-serif text-xl">${escapeHtml(idea.title)}</h2>
      <p class="text-sm leading-relaxed">${escapeHtml(idea.shot)}</p>
      <p class="text-xs leading-relaxed text-ink-secondary">${escapeHtml(idea.check)}</p>`;
  }

  function renderCase() {
    const {channel, product, media, reference, report} = shopExamples[selectedExample];
    for (const button of caseButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.commentExample === selectedExample));
    }
    caseHeader.innerHTML = `
      <img src="${escapeHtml(media[0].src)}" alt="${escapeHtml(media[0].label)}" width="112" height="112">
      <div class="space-y-2">
        <p class="text-xs text-ink-secondary">${escapeHtml(channel)} · 模拟评论</p>
        <h2 class="font-serif text-2xl">《${escapeHtml(reference.title)}》</h2>
        <p class="text-sm leading-relaxed text-ink-secondary">${escapeHtml(product.name)}｜选一个顾客的问题，看看下一条可以补拍什么。</p>
      </div>`;
    topicList.innerHTML = report.comments.map((comment, index) => `
      <button type="button" class="comment-demo-topic" data-comment-topic="${index}">
        <span>${escapeHtml(comment.topic)}</span><span>提及 ${comment.mentions} 次</span>
      </button>`).join('');
    selectTopic(0);
  }

  for (const button of caseButtons) {
    button.addEventListener('click', () => {
      selectedExample = button.dataset.commentExample;
      renderCase();
    });
  }
  topicList.addEventListener('click', event => {
    const button = event.target.closest('[data-comment-topic]');
    if (button) selectTopic(Number(button.dataset.commentTopic));
  });
  body.querySelector('[data-return-to-review]').addEventListener('click', () => goToTool('performance'));
  body.querySelector('[data-comment-to-chat]').addEventListener('click', () => {
    const {product} = shopExamples[selectedExample];
    takeIdeaToChat(`我想给「${product.name}」拍一条《${idea.title}》。${idea.shot}${idea.check} 这个选题来自模拟评论，请先帮我核对真实素材，再聊剧本。`);
  });
  renderCase();
}
