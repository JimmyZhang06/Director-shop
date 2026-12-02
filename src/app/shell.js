import dock from '../features/panels/dock.html?raw';
import toolPage from '../features/panels/page.html?raw';
import chat from '../features/chat/view.html?raw';
import storyboard from '../features/storyboard/view.html?raw';
import production from '../features/production/view.html?raw';
import confirmation from '../features/production/confirmation.html?raw';
import voice from '../features/voice/view.html?raw';

export const skyBackground = `
    <div class="sky-backdrop" aria-hidden="true">
      <div class="sky-cycle-layer" data-sky-layer="morning"></div>
      <div class="sky-cycle-layer" data-sky-layer="afternoon"></div>
      <div class="sky-cycle-layer" data-sky-layer="evening"></div>
    </div>
    <div class="sky-grain" aria-hidden="true"></div>`;

export function mountShell(root) {
  root.innerHTML = `
    ${skyBackground}
    <div class="app-shell relative z-10 flex flex-col overflow-hidden">

      <header class="app-header lg:h-16 shrink-0 px-4 lg:px-10 flex items-center justify-between gap-3">
        <button id="btnBrandHome" class="floating-pill brand-pill hidden items-center gap-2.5 lg:flex">
          <span class="font-serif tracking-[0.26em] text-[15px] text-ink-primary font-normal">DIRECTOR</span>
          <span class="hidden sm:inline-block text-[11px] text-ink-secondary/80 font-light">小店导演</span>
        </button>

        <button id="btnMobileTools" type="button" class="mobile-tools-trigger floating-pill lg:hidden" aria-label="快捷工具" aria-controls="floatingBubbleDock" aria-expanded="false">
          <span>DIRECTOR</span><span class="mobile-tools-chevron" aria-hidden="true"></span>
        </button>

        <!-- 3-Step Core Flow -->
        <nav class="stage-nav floating-pill p-1 flex items-center gap-0.5" role="tablist" aria-label="创作步骤">
          <button data-stage="chat" class="stage-btn px-4 py-1.5 rounded-full text-xs transition-all">1 聊想法</button>
          <button data-stage="editor" class="stage-btn px-4 py-1.5 rounded-full text-xs transition-all">2 改分镜</button>
          <button data-stage="production" class="stage-btn px-4 py-1.5 rounded-full text-xs transition-all">3 看成片</button>
        </nav>

        <div class="flex shrink-0 items-center gap-2">
          <button data-bubble="profile" class="bubble-trigger hidden sm:inline-flex items-center gap-2 px-3.5 py-1.5 floating-pill text-[11px] font-mono text-ink-secondary hover:text-ink-primary transition-colors" title="查看预算与小店档案">
            <span class="w-1.5 h-1.5 rounded-full bg-warm-sage"></span>
            <span id="topBudgetText">¥0 / ¥100</span>
          </button>
          <a id="btnAccount" href="/login" class="floating-pill inline-flex shrink-0 items-center px-3 py-1.5 text-[11px] text-ink-primary">登录</a>
        </div>
      </header>
      ${chat}
      ${storyboard}
      ${production}
      ${toolPage}
      <div id="mobileToolsBackdrop" class="mobile-tools-backdrop" hidden aria-hidden="true"></div>
      ${dock}
    </div>
    ${voice}
    ${confirmation}
    <div id="toastBox" class="fixed bottom-5 right-5 z-50 space-y-2 pointer-events-none"></div>
  `;
}
