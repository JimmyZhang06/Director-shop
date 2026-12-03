import dock from '../features/panels/dock.html?raw';
import toolPage from '../features/panels/page.html?raw';
import chat from '../features/chat/view.html?raw';
import storyboard from '../features/storyboard/view.html?raw';
import production from '../features/production/view.html?raw';
import confirmation from '../features/production/confirmation.html?raw';
import voice from '../features/voice/view.html?raw';
import { brandLogo, skyBackground } from './appearance.js';

export function mountShell(root) {
  root.innerHTML = `
    ${skyBackground}
    <div class="app-shell relative z-10 flex flex-col overflow-hidden">

      <header class="app-header shrink-0 items-center">
        <button id="btnBrandHome" type="button" class="floating-pill hidden lg:inline-flex" aria-label="小店导演工作台">
          ${brandLogo}
        </button>

        <button id="btnMobileTools" type="button" class="mobile-tools-trigger floating-pill lg:hidden" aria-label="快捷工具" aria-controls="floatingBubbleDock" aria-expanded="false">
          ${brandLogo}<span class="mobile-tools-chevron" aria-hidden="true"></span>
        </button>

        <!-- 3-Step Core Flow -->
        <nav class="stage-nav floating-pill flex items-center" aria-label="创作步骤">
          <button type="button" data-stage="chat" class="stage-btn rounded-full transition-colors">聊想法</button>
          <button type="button" data-stage="editor" class="stage-btn rounded-full transition-colors">改分镜</button>
          <button type="button" data-stage="production" class="stage-btn rounded-full transition-colors">看成片</button>
        </nav>

        <div class="header-actions flex shrink-0 items-center">
          <a id="btnAdmin" href="/admin" class="floating-pill text-ink-primary" aria-label="管理后台" title="管理后台" hidden>
            <i data-lucide="settings" class="h-[18px] w-[18px] lg:hidden" aria-hidden="true"></i>
            <span class="hidden lg:inline">管理后台</span>
          </a>
          <a id="btnAccount" href="/login" class="floating-pill inline-flex text-ink-primary">登录</a>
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
