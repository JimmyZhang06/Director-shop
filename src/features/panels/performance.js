import { editorState } from '../storyboard/state.js';
import Chart from 'chart.js/auto';
import { goToStage } from '../../app/router.js';
import { getShotRanges } from '../storyboard/model.js';
import { mountPerformanceReports } from './local-media.js';

export function mount(body) {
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
    editorState.activeShotId = editorState.shots[0].id;
    editorState.copilotMessages.push({ role: 'director', text: '已带入复盘假设：建议测试将第 1 镜缩短至 3 秒让主角细节更早出现。需要我直接帮你调整吗？' });
    goToStage('editor');
  });
  const chart = new Chart(body.querySelector('#perfBubbleChart'), {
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
        editorState.activeShotId = shot.id;
        goToStage('editor');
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
  const demo = document.createElement('div');
  demo.className = 'space-y-5';
  demo.append(...body.childNodes);
  const reports = document.createElement('section');
  reports.className = 'space-y-3';
  body.append(reports, demo);
  const release = mountPerformanceReports(reports, demo, Chart, () => reports.isConnected);
  return () => {
    release();
    chart.destroy();
  };
}
