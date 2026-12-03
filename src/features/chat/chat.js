import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { bindEnterToSend, markdownHtml, thinkingIndicator } from '../../shared/conversation.js';
import { getTotalDuration } from '../storyboard/model.js';
import { applyDirectorInstruction } from '../storyboard/director.js';
import { canLeaveCloudProject, sendCloudChat } from '../projects/cloud.js';
import { openConfirmModal } from '../production/production.js';
import { renderCreationFlow, sendCreationMessage } from '../creation/flow.js';

let pendingMessage = null;

export function renderChat(renderAll) {
  const stream = document.getElementById('chatStream');
  const totalDur = getTotalDuration();
  const latestBoard = state.messages.findLastIndex(message => message.showCards);
  const brief = document.getElementById('chatProjectBrief');
  const cloudBrief = document.getElementById('chatCloudBrief');
  document.getElementById('chatHero').hidden = Boolean(state.creationFlow);
  if (state.creationFlow) {
    brief.hidden = cloudBrief.hidden = true;
    renderCreationFlow(stream, renderAll);
    return;
  }
  renderCreationFlow(stream, renderAll);
  brief.hidden = Boolean(state.cloudProject);
  cloudBrief.hidden = !state.cloudProject;
  if (state.cloudProject) cloudBrief.href = '/workbench?project=' + encodeURIComponent(state.cloudProject.id) + '&mode=cloud&panel=brief';
  for (const item of brief.querySelectorAll('[data-brief]')) item.textContent = state.brief[item.dataset.brief];

  stream.innerHTML = state.messages.map((m, index) => {
    if (m.role === 'user') {
      return `
        <div class="flex justify-end animate-fade">
          <div class="max-w-lg milk-pill rounded-[22px] rounded-tr-md px-5 py-3.5 text-base text-ink-primary leading-relaxed whitespace-pre-wrap break-words">
            ${escapeHtml(m.text)}
          </div>
        </div>
      `;
    }

    let cardsHtml = '';
    if (index === latestBoard) {
      const shotCards = state.shots.map(s => `
        <div data-jump-shot="${s.id}" class="group cursor-pointer flex flex-col">
          <div class="relative aspect-[3/4] rounded-[18px] overflow-hidden bg-white/60 shadow-md border border-white/80">
            <img src="${escapeHtml(s.image)}" alt="${escapeHtml(s.code)}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
            <div class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-white/85 backdrop-blur-md text-xs font-mono text-ink-primary">${escapeHtml(s.code)} · ${s.duration}s</div>
          </div>
          <div class="pt-2.5 px-0.5">
            <div class="text-sm text-warm-accent">${escapeHtml(s.role)} · ${escapeHtml(s.cameraMotion)}</div>
            <div class="director-markdown text-base text-ink-primary mt-1 font-serif">${markdownHtml(s.script)}</div>
          </div>
        </div>
      `).join('');

      cardsHtml = `
        <div class="mt-4 space-y-4">
          <!-- Storyboard & Script Inline Card -->
          <div class="milk-card rounded-[26px] p-5 sm:p-6">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-ink-primary/8">
              <div>
                <div class="text-sm font-mono text-ink-muted">${escapeHtml(state.storyboardVersion)} · 共 ${state.shots.length} 镜 · ${totalDur} 秒</div>
                <h2 class="font-serif text-xl text-ink-primary font-normal mt-0.5">${escapeHtml(state.projectTitle)}</h2>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button id="btnChatGoEditor" class="px-4 py-2 rounded-full bg-white/85 hover:bg-white border border-ink-primary/10 text-sm text-ink-primary transition-colors">
                  去微调分镜和脚本
                </button>
                <button id="btnChatGoProduce" class="px-4 py-2 rounded-full voice-orb text-white text-sm font-medium">
                  满意，生成视频
                </button>
              </div>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5">
              ${shotCards}
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="animate-fade">
        <div class="milk-card-soft rounded-[24px] p-5 sm:p-6">
          <div class="flex items-center gap-2 mb-2">
            <span class="w-1.5 h-1.5 rounded-full bg-warm-accent"></span>
            <span class="text-xs font-medium text-ink-primary">小店导演</span>
          </div>
          <div class="director-markdown text-base text-ink-primary/90">${markdownHtml(m.text)}</div>
        </div>
        ${cardsHtml}
      </div>
    `;
  }).join('');

  if (pendingMessage && pendingMessage.project === state.cloudProject) {
    const sent = document.createElement('p');
    sent.className = 'ml-auto max-w-lg milk-pill rounded-[22px] px-5 py-3.5 text-base whitespace-pre-wrap break-words';
    sent.textContent = pendingMessage.text;
    stream.append(sent, thinkingIndicator('导演正在思考…'));
  }
  const goEd = document.getElementById('btnChatGoEditor');
  if (goEd) goEd.addEventListener('click', () => { state.stage = 'editor'; renderAll(); });
  const goPr = document.getElementById('btnChatGoProduce');
  if (goPr) goPr.addEventListener('click', openConfirmModal);

  stream.querySelectorAll('[data-jump-shot]').forEach(c => {
    c.addEventListener('click', () => {
      state.activeShotId = c.dataset.jumpShot;
      state.stage = 'editor';
      renderAll();
    });
  });
}

export function initChat(renderAll) {
  document.getElementById('chatCloudBrief').addEventListener('click', event => {
    if (!canLeaveCloudProject()) event.preventDefault();
  });

  function syncComposerActionBtn() {
    const input = document.getElementById('chatInput');
    const voiceBtn = document.getElementById('btnOpenVoice');
    const sendBtn = document.getElementById('btnSendChat');
    if (!input || !voiceBtn || !sendBtn) return;
    const hasText = input.value.trim().length > 0;
    voiceBtn.classList.toggle('hidden', hasText);
    sendBtn.classList.toggle('hidden', !hasText);
    sendBtn.classList.toggle('flex', hasText);
  }

  async function sendChat() {
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text || input.disabled || state.cloudProject?.busy) return;
    if (state.creationFlow || (!state.cloudProject && location.pathname === '/')) {
      await sendCreationMessage(text, renderAll);
      return;
    }
    if (state.cloudProject) {
      input.disabled = true;
      const send = document.getElementById('btnSendChat');
      const scroller = document.getElementById('chatScroll');
      send.disabled = true;
      pendingMessage = {project: state.cloudProject, text};
      renderChat(renderAll);
      scroller.scrollTop = scroller.scrollHeight;
      try {
        await sendCloudChat(text);
        input.value = '';
      } catch (error) {
        showToast(error.message);
      } finally {
        pendingMessage = null;
        input.disabled = send.disabled = false;
        syncComposerActionBtn();
        renderAll();
        scroller.scrollTop = scroller.scrollHeight;
      }
      return;
    }
    input.value = '';
    syncComposerActionBtn();
    state.messages.push({ id: 'u-' + Date.now(), role: 'user', text });
    const res = applyDirectorInstruction(text);
    state.messages.push({ id: 'd-' + Date.now(), role: 'director', text: res.summary, showCards: true });
    renderAll();
    const sc = document.getElementById('chatScroll');
    sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' });
  }
  document.getElementById('btnSendChat').addEventListener('click', sendChat);
  document.getElementById('chatInput').addEventListener('input', syncComposerActionBtn);
  bindEnterToSend(document.getElementById('chatInput'), sendChat);

  // Quick mic dictation button inside pill composer
  let quickDictating = false;
  let quickDictateTimer = null;
  const quickSamples = [
    '把第1镜的口播改得更温柔自然，像清晨和熟客打招呼',
    '帮我把第2镜延长到5秒，慢慢推进特写细节',
    '整体节奏再舒缓一点，多留一点自然呼吸感'
  ];
  let quickSampleIdx = 0;
  const btnQuickDictate = document.getElementById('btnQuickDictate');
  if (btnQuickDictate) {
    btnQuickDictate.addEventListener('click', () => {
      const input = document.getElementById('chatInput');
      if (quickDictating) {
        quickDictating = false;
        clearTimeout(quickDictateTimer);
        btnQuickDictate.classList.remove('is-dictating');
        showToast('已停止语音听写');
        return;
      }
      quickDictating = true;
      btnQuickDictate.classList.add('is-dictating');
      showToast('正在听写你的语音...');
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.lang = 'zh-CN';
          rec.interimResults = false;
          rec.onresult = (ev) => {
            const spoken = ev.results?.[0]?.[0]?.transcript || '';
            if (spoken) {
              input.value = (input.value ? input.value + ' ' : '') + spoken;
              syncComposerActionBtn();
              input.focus();
            }
          };
          rec.onerror = () => {
            const sample = quickSamples[quickSampleIdx++ % quickSamples.length];
            input.value = sample;
            syncComposerActionBtn();
            input.focus();
            showToast('已填入示例语音转写，可直接发送');
          };
          rec.onend = () => {
            quickDictating = false;
            btnQuickDictate.classList.remove('is-dictating');
          };
          rec.start();
          return;
        } catch (err) {}
      }
      quickDictateTimer = setTimeout(() => {
        if (!quickDictating) return;
        quickDictating = false;
        btnQuickDictate.classList.remove('is-dictating');
        input.value = quickSamples[quickSampleIdx++ % quickSamples.length];
        syncComposerActionBtn();
        input.focus();
        showToast('语音已转写到输入框，按回车即可发送');
      }, 900);
    });
  }
}
