import Chart from 'chart.js/auto';
import { shopExamples } from '../../data/shop-examples.js';
import { escapeHtml } from '../../shared/dom.js';
import { takeIdeaToChat } from '../chat/tool-idea.js';
import { mountPerformanceReports } from './local-media.js';
import { openCommentDemo } from './comments.js';

const number = new Intl.NumberFormat('zh-CN');
const percent = new Intl.NumberFormat('zh-CN', {style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1});
const rate = (row, value, base) => row[base] ? percent.format(row[value] / row[base]) : '—';
const commonMetrics = [
  ['播放量', 'views'], ['完播率', 'completed', 'views'],
];
const metricsByGoal = {
  offline: {
    rows: [['门店页访问', 'visits'], ['团购点击', 'clicks'], ['团购购买', 'purchased'], ['团购核销', 'redeemed']],
    definitions: '完播率为完整播放 ÷ 播放。团购购买和核销采用与各自视频关联的同一批订单。',
  },
  online: {
    rows: [['商品点击', 'clicks'], ['商品点击率', 'clicks', 'views'], ['商品页访问', 'productVisits'],
      ['支付订单', 'paid'], ['商品页支付转化', 'paid', 'productVisits'], ['退款率', 'refunded', 'paid']],
    definitions: '完播率和商品点击率以播放为分母。支付转化为支付订单 ÷ 商品页访问，退款率为退款订单 ÷ 支付订单。',
  },
};

function renderDemo(host, id) {
  const {channel, product, report, reference} = shopExamples[id];
  const {versions, comments, finding, next, change, metric} = report;
  const {rows, definitions} = metricsByGoal[id];
  const retentionAvailable = versions.every(item => item.retention?.length);
  host.innerHTML = `
    <div class="sample-review-grid" data-performance-demo="${id}">
      <section class="space-y-3 rounded-2xl border border-ink-primary/10 bg-white/70 p-4">
        <header class="space-y-1">
          <p class="text-xs text-ink-secondary">${escapeHtml(channel)} · 模拟演示数据</p>
          <h2 class="font-serif text-xl">${escapeHtml(product.name)}的两版表现</h2>
          <p class="text-xs text-ink-secondary">每版均统计发布后前 7 天。</p>
        </header>
        <div class="overflow-x-auto">
          <table class="sample-data-table w-full text-sm">
            <thead><tr><th scope="col">指标</th>${versions.map(item => `<th scope="col">${escapeHtml(item.label)}</th>`).join('')}</tr></thead>
            <tbody>${[...commonMetrics, ...rows].map(([name, key, base]) => `<tr>
              <th scope="row">${escapeHtml(name)}</th>${versions.map(item => `<td>${base ? rate(item, key, base) : number.format(item[key])}</td>`).join('')}
            </tr>`).join('')}</tbody>
          </table>
        </div>
        <p class="text-xs leading-relaxed text-ink-secondary">${escapeHtml(definitions)}</p>
      </section>
      <div class="space-y-4">
        <section class="space-y-3 rounded-2xl border border-ink-primary/10 bg-white/65 p-4">
          <h3 class="font-serif text-lg">${retentionAvailable ? '留存与镜头' : '版本观察'}</h3>
          ${retentionAvailable ? `<div class="relative h-48 sm:h-56"><canvas id="perfBubbleChart" role="img" aria-label="V1 和 V2 留存，从第 0 秒到 18 秒"></canvas></div>` : ''}
          <p class="text-sm leading-relaxed" data-shot-observation>${escapeHtml(finding)}</p>
        </section>
        <section class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="font-serif text-lg">顾客在问什么</h3>
            <button type="button" class="floating-pill px-3 py-2 text-sm" data-open-comment-demo>打开评论演示</button>
          </div>
          <p class="text-xs text-ink-secondary">模拟匿名摘录</p>
          ${comments.map((item, index) => `<details class="rounded-xl border border-ink-primary/10 bg-white/65 p-3" ${index === 0 ? 'open' : ''}>
            <summary class="cursor-pointer text-sm font-medium">${escapeHtml(item.topic)}<span class="ml-2 text-xs font-normal text-ink-secondary">提及 ${item.mentions} 次</span></summary>
            <ul class="mt-2 space-y-1 text-sm leading-relaxed text-ink-secondary">
              ${item.quotes.map(quote => `<li>「${escapeHtml(quote)}」</li>`).join('')}
            </ul>
          </details>`).join('')}
        </section>
        <section class="space-y-2 rounded-2xl border border-ink-primary/10 bg-white/75 p-4">
          <p class="text-xs text-ink-secondary">下一条可以拍</p>
          <h3 class="font-serif text-xl">${escapeHtml(next)}</h3>
          <p class="text-sm leading-relaxed">${escapeHtml(change)}</p>
          <p class="text-xs leading-relaxed text-ink-secondary">${escapeHtml(metric)}</p>
          <button type="button" class="voice-orb rounded-full px-4 py-2 text-sm text-white" data-report-idea>把选题带去聊想法</button>
        </section>
      </div>
    </div>`;

  host.querySelector('[data-open-comment-demo]').addEventListener('click', () => openCommentDemo(id));
  host.querySelector('[data-report-idea]').addEventListener('click', () => {
    takeIdeaToChat(`我想给「${product.name}」拍一条《${next}》。${change} ${metric} 这是示例复盘的拍法，请先帮我核对实际商品和素材，再聊剧本。`);
  });
  if (!retentionAvailable) return;

  const colors = ['#5a759c', '#a95d37'];
  const labels = versions[0].retention.map((_, index) => index * 3);
  const chart = new Chart(host.querySelector('canvas'), {
    type: 'line',
    data: {labels: labels.map(time => time + ' 秒'), datasets: versions.map((item, index) => ({
      label: `V${index + 1}`, data: item.retention, borderColor: colors[index], backgroundColor: colors[index],
      borderWidth: 2, pointRadius: 3, tension: 0.25,
    }))},
    options: {
      animation: false, maintainAspectRatio: false, interaction: {mode: 'index', intersect: false},
      plugins: {legend: {position: 'bottom', labels: {usePointStyle: true, boxWidth: 8}}},
      scales: {y: {min: 0, max: 100, ticks: {callback: value => value + '%'}}},
      onClick: (_, points) => {
        if (!points.length) return;
        const {index} = points[0];
        const time = labels[index];
        const shot = reference.shots.find(item => time < item.end) ?? reference.shots.at(-1);
        host.querySelector('[data-shot-observation]').textContent = `${time} 秒 · ${shot.role} · V1 留存 ${versions[0].retention[index]}%，V2 留存 ${versions[1].retention[index]}%。${finding}`;
      },
    },
  });
  return () => chart.destroy();
}

export function mount(body) {
  const demos = {offline: '线下 · 橙香冷萃（模拟）', online: '夜间带货 · 感应小夜灯（模拟）'};
  return mountPerformanceReports(body, {demos, renderDemo, Chart, isCurrent: () => body.isConnected});
}
