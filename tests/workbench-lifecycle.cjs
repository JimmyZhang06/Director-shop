const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');

const origin = 'https://director-workbench.test';
const projectId = '5ca1b7da-6a58-471f-8de6-6ee06a53bca7';
const otherId = 'a9d63569-09fd-446e-a957-88471536a9c6';
const projectUrl = '/workbench?project=' + projectId + '&stage=production&panel=brief';
const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json'};
const shot = {
  id: 's1', role: '开场', duration: 5, shotSize: '特写', cameraMotion: '温柔定格',
  transition: '直切', lighting: '自然光', script: '好久不见', prompt: '晨光里的手冲',
  image: 'cafe', altImage: 'cafe',
};

async function fixture(browser, width, run, options = {}) {
  const page = await browser.newPage({viewport: {width, height: 850}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let signedIn = options.signedIn ?? false;
  try {
    await page.route(origin + '/**', async route => {
      const {pathname} = new URL(route.request().url());
      if (!pathname.startsWith('/api/v1/')) {
        if (pathname === '/preview.mp4') return route.fulfill({status: 204});
        const file = path.join('dist', path.extname(pathname) ? pathname.slice(1) : 'index.html');
        return route.fulfill({body: await fs.readFile(file), contentType: types[path.extname(file)] || 'application/octet-stream'});
      }
      const user = {id: 'test-user', email: 'owner@example.test'};
      if (pathname.endsWith('/auth/login')) {
        signedIn = true;
        return route.fulfill({json: user});
      }
      if (!signedIn) return route.fulfill({status: 401, json: {error: {message: '需要登录'}}});
      if (pathname.endsWith('/auth/me')) return route.fulfill({json: user});
      if (pathname.endsWith('/workspaces')) return route.fulfill({json: []});
      const override = await options.api?.(route, pathname);
      if (override) return;
      const match = /\/projects\/([a-f0-9-]+)$/.exec(pathname);
      if (match) {
        const id = match[1];
        return route.fulfill({json: {
          id, title: id === projectId ? '早餐短片' : '花店短片', preset: 'cafe', role: 'viewer', turns: [],
          versions: [{number: 1, label: '初版分镜', shots: [shot]}],
        }});
      }
      return route.fulfill({status: 404, json: {}});
    });
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

const checks = {
  async readingWorkflow(browser) {
    const scriptId = 'reading-script';
    const boardId = 'reading-board';
    const segments = [
      {label: '开场 · 浓缩落杯', duration: 6, voiceover: '来，给你看杯刚做的。浓缩先落下去，这一步最香。',
        visual: '只拍杯口和浓缩流下的细节。', subtitle: '浓缩落杯，先香一步'},
      {label: '打奶泡', duration: 7, voiceover: '奶泡得打到绵一点。', visual: '拍吧台旁打奶泡的手。', subtitle: ''},
    ];
    const board = {id: boardId, source_script_id: scriptId, kind: 'storyboard', status: 'ready', result: {version: 3,
      shots: [{...shot, role: '浓缩落杯'}, {...shot, id: 's2', role: '用窗口光拍桂花和拉花成杯', prompt: '只保留奶流声和拉花的现场声。', script: ''}]}};
    const saved = {id: projectId, role: 'workspace_owner', title: '桂花拿铁验收样稿', director_chat: true, revision: 3,
      preset: 'cafe', brief: {}, confirmed_script_id: scriptId, records: [
        {id: scriptId, kind: 'script', status: 'ready', result: {message: '先给浓缩落杯一个特写。', segments, version: 2}}, board,
      ]};
    let pending;
    const suggestions = [];
    const writes = [];
    async function api(route, pathname) {
      if (pathname.endsWith('/creation')) {
        if (pending) Object.assign(pending, {status: 'ready', kind: 'conversation', result: {message: '开场建议可对照。',
          script_suggestion: {artifact_id: scriptId, index: 0, segment: {...segments[0], voiceover: '来，尝一口刚做的。'}}}});
        pending = null;
        await route.fulfill({json: saved});
        return true;
      }
      if (pathname.endsWith('/creation/generate')) {
        const data = route.request().postDataJSON();
        suggestions.push(data);
        pending = {id: data.request_key, mode: 'director', kind: 'script', status: 'generating', instruction: data.instruction};
        saved.records.push(pending);
        await route.fulfill({json: saved});
        return true;
      }
      if (pathname.endsWith('/creation/artifacts/' + scriptId)) {
        const data = route.request().postDataJSON();
        writes.push(data);
        saved.revision += 1;
        saved.records.push({id: data.request_key, kind: 'script', status: 'ready', result: {version: saved.revision, segments: data.segments}});
        await route.fulfill({json: saved});
        return true;
      }
    }
    await fixture(browser, 320, async page => {
      await page.goto(origin + '/workbench?project=' + projectId);
      await page.locator('.reading-delivery-link').click();
      const reader = page.locator('.reading-script');
      await reader.getByText(segments[0].voiceover, {exact: true}).waitFor();
      assert.equal(await page.locator('#chatComposerInput').isVisible(), false);
      const first = reader.locator('.reading-beat').first();
      assert.equal(await first.getByText(segments[0].subtitle, {exact: true}).isVisible(), false);
      await first.getByText('拍摄备注', {exact: true}).click();
      await first.getByText(segments[0].subtitle, {exact: true}).waitFor();
      await first.getByRole('button', {name: '请导演改'}).click();
      await page.locator('#chatInput').fill('把这段口播换得自然一点');
      await page.locator('#btnSendChat').click();
      await reader.getByText('口播建议 · 来，尝一口刚做的。', {exact: true}).waitFor();
      assert.equal(suggestions[0].segment_index, 0);
      assert.equal(suggestions[0].base_artifact_id, scriptId);
      assert.equal(writes.length, 0);
      await page.getByRole('button', {name: '应用这句', exact: true}).click();
      await reader.getByText('来，尝一口刚做的。', {exact: true}).waitFor();
      assert.equal(writes[0].segment_index, 0);
      assert.deepEqual(writes[0].segments[1], segments[1]);
      await page.getByRole('button', {name: '返回对话', exact: true}).click();
      await page.locator('[data-artifact="reading-board"] button').click();
      const boardReader = page.locator('.reading-board');
      assert.equal(await boardReader.locator('.reading-shot').count(), 2);
      await boardReader.getByText('用窗口光拍桂花和拉花成杯', {exact: true}).click();
      await boardReader.getByText('现场声 · 奶流声和拉花', {exact: true}).waitFor();
      await page.goto(origin + '/workbench?project=' + projectId + '&board=' + boardId + '&shot=s2');
      await boardReader.getByText('现场声 · 奶流声和拉花', {exact: true}).waitFor();
      await page.locator('.reading-more > summary').click();
      await page.getByText('镜头目录', {exact: true}).click();
      await page.getByRole('button', {name: '1 · 浓缩落杯', exact: true}).click();
      await boardReader.locator('[data-reading-shot="s1"] details[open]').waitFor();
      await boardReader.getByText('现场声 · 奶流声和拉花', {exact: true}).waitFor({state: 'hidden'});
    }, {signedIn: true, api});
  },
  async directorWorkflow(browser) {
    const id = projectId;
    const board = {number: 3, shots: [shot, {...shot, id: 's2'}, {...shot, id: 's3'}]};
    const eligible = {id, role: 'workspace_owner', title: 'Apple 测试短片', preset: 'cafe', revision: 3};
    const detail = {...eligible, director_chat: true, storyboard: board, confirmed_script_id: 'script-current',
      confirmed_storyboard_id: 'board-current', progress: {script_confirmed: true, shots: 3, duration: 15,
        production_started: false}, idea: '拍一杯新拿铁', legacy_turns: [], records: []};
    const requests = [];
    const update = {...shot, id: 's3', video_prompt: '保留打奶泡的现场声'};
    async function api(route, pathname) {
      if (pathname.endsWith(`/${id}`)) {
        await route.fulfill({json: {...eligible, turns: [], versions: [board]}});
        return true;
      }
      if (pathname.endsWith('/creation')) {
        const pending = detail.records.find(item => item.status === 'generating');
        if (pending) Object.assign(pending, pending.kind === 'script' ? {kind: 'conversation', status: 'ready',
          result: {message: '先拍咖啡液，再留一点现场声。'}} : {status: 'ready', result: {
          message: '第三镜保留打奶泡的声音。', version: 4, shot_id: 's3', shots: [...board.shots.slice(0, 2), update],
        }});
        await route.fulfill({json: detail});
        return true;
      }
      if (pathname.endsWith('/creation/generate')) {
        const body = route.request().postDataJSON();
        requests.push(body);
        detail.records.push({id: body.request_key, instruction: body.instruction, kind: body.kind, mode: body.mode,
          channel: body.channel, status: 'generating', revision: detail.revision});
        await route.fulfill({json: detail});
        return true;
      }
    }
    await fixture(browser, 390, async page => {
      await page.goto(origin + '/workbench?project=' + id);
      await page.locator('.studio-project-progress').getByText('尚未制作', {exact: false}).waitFor();
      await page.locator('#chatInput').fill('你觉得画面应该怎么拍？');
      await page.locator('#btnSendChat').click();
      await page.getByText('先拍咖啡液，再留一点现场声。', {exact: true}).waitFor();
      assert.equal(requests[0].mode, 'director');
      assert.equal(requests[0].defer, true);
      assert.equal(await page.locator('.studio-artifact').count(), 0);
      await page.locator('.stage-btn[data-stage=editor]').click();
      await page.locator('#editorPanes[data-active-pane="1"]').waitFor();
      await page.locator('#editorPreview').getByRole('button', {name: '对话', exact: true}).click();
      await page.locator('#editorPanes[data-active-pane="0"]').waitFor();
      await page.locator('#copilotStream').getByText('先拍咖啡液，再留一点现场声。').waitFor();
      await page.locator('#copilotInput').fill('只改第三镜，保留打奶泡现场声');
      await page.locator('#btnSendCopilot').click();
      await page.locator('#copilotStream').getByText('第三镜保留打奶泡的声音。').waitFor();
      assert.equal(requests[1].kind, 'storyboard');
      assert.equal(requests[1].mode, 'director');
      await page.locator('#copilotStream').getByRole('button', {name: '查看成果'}).click();
      await page.locator('#inline-creation-detail').waitFor();
    }, {signedIn: true, api});
  },
  async voicePreroll(browser) {
    const files = await fs.readdir(path.join('dist', 'assets'));
    const module = files.find(file => file.startsWith('voice-preroll-') && file.endsWith('.js'));
    assert.ok(module, 'Build must emit a same-origin voice worklet');
    const source = await fs.readFile(path.join('dist', 'assets', module));
    const server = http.createServer((request, response) => {
      if (request.url === '/assets/' + module) {
        response.writeHead(200, {'Content-Type': 'text/javascript'}).end(source);
      } else {
        response.writeHead(200, {'Content-Type': 'text/html'}).end('<button>测试语音前置缓冲</button>');
      }
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const page = await browser.newPage();
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.getByRole('button').click();
      const frames = await page.evaluate(async module => {
        const context = new AudioContext();
        try {
          await context.audioWorklet.addModule('/assets/' + module);
          const capture = new AudioWorkletNode(context, 'director-voice-preroll');
          const oscillator = context.createOscillator();
          oscillator.connect(capture).connect(context.destination);
          oscillator.start();
          await context.resume();
          return await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('No voice worklet audio received')), 4000);
            capture.port.onmessage = ({data}) => {
              clearTimeout(timeout);
              resolve({count: data.length, useful: data.some(value => value !== 0)});
            };
          });
        } finally {
          await context.close();
        }
      }, module);
      assert.deepEqual(frames, {count: 480, useful: true});
    } finally {
      await page.close();
      await new Promise(resolve => server.close(resolve));
    }
  },
  async installation(browser) {
    await fixture(browser, 390, async page => {
      await page.goto(origin + '/account');
      const manifest = await page.evaluate(async () => {
        const path = document.querySelector('link[rel="manifest"]').href;
        return (await fetch(path)).json();
      });
      assert.equal(manifest.display, 'standalone');
      assert.equal(manifest.start_url, '/');
      assert.equal(manifest.scope, '/');
      const iconType = await page.evaluate(async path => (await fetch(path)).headers.get('content-type'), manifest.icons[0].src);
      assert.equal(iconType, 'image/png');
    });
  },
  async historySafeArea(browser) {
    await fixture(browser, 390, async page => {
      const cdp = await page.context().newCDPSession(page);
      await page.goto(origin + '/history');
      await page.getByRole('heading', {name: '历史记录', exact: true}).waitFor();
      const header = page.locator('.projects-history-nav');
      async function verify(insets) {
        await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets});
        const controlsFit = await header.getByRole('link').evaluateAll((links, area) => links.length === 2 &&
          links.every(link => {
            const {top, left, right} = link.getBoundingClientRect();
            return top >= area.top && left >= area.left && right <= innerWidth - area.right;
          }), insets);
        assert.ok(controlsFit, 'Both history navigation links must clear the system safe area');
        const bottom = await page.locator('.projects-history-page').evaluate(page => getComputedStyle(page).paddingBottom);
        assert.equal(bottom, insets.bottom + 'px');
      }
      await verify({top: 62, right: 0, bottom: 34, left: 0});
      await page.setViewportSize({width: 844, height: 390});
      await verify({top: 0, right: 62, bottom: 21, left: 62});
    }, {signedIn: true});
  },
  async standaloneChatViewport(browser) {
    await fixture(browser, 390, async page => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'standalone', {value: true});
        Object.defineProperty(visualViewport, 'height', {value: innerHeight - 62, configurable: true});
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 62, bottom: 34}});
      await page.goto(origin + '/');
      const input = page.locator('#chatInput');
      const composer = page.locator('#stage-chat .chat-composer');
      await input.waitFor();
      const statusFade = await page.locator('.app-header').evaluate(header => {
        const bounds = header.getBoundingClientRect();
        const tint = getComputedStyle(header, '::before');
        const capsule = header.querySelector('.stage-nav').getBoundingClientRect();
        return {start: bounds.top + parseFloat(tint.top), end: bounds.bottom - parseFloat(tint.bottom),
          capsuleBottom: capsule.bottom, fade: tint.backgroundImage};
      });
      assert.equal(statusFade.start, 0);
      assert.match(statusFade.fade, /rgba\(0, 0, 0, 0\) 100%\)$/);
      assert.ok(statusFade.end - statusFade.capsuleBottom >= 16, 'The status tint must extend below the mobile navigation capsule');
      const layoutBottom = await page.evaluate(() => document.documentElement.clientHeight);
      assert.equal(await composer.evaluate(element => element.getBoundingClientRect().bottom), layoutBottom);
      assert.ok(await input.evaluate(element => element.getBoundingClientRect().bottom <= document.documentElement.clientHeight - 34));

      async function resizeVisualViewport(height, offsetTop) {
        await page.evaluate(({height, offsetTop}) => {
          Object.defineProperty(visualViewport, 'height', {value: height, configurable: true});
          Object.defineProperty(visualViewport, 'offsetTop', {value: offsetTop, configurable: true});
          visualViewport.dispatchEvent(new Event('resize'));
        }, {height, offsetTop});
      }

      await input.focus();
      await resizeVisualViewport(430, 90);
      const keyboardShell = page.locator('.app-shell[data-keyboard]');
      await keyboardShell.waitFor();
      assert.equal(await composer.evaluate(element => element.getBoundingClientRect().bottom), 520);
      await input.blur();
      await resizeVisualViewport(layoutBottom - 62, 0);
      await keyboardShell.waitFor({state: 'detached'});
      assert.equal(await composer.evaluate(element => element.getBoundingClientRect().bottom), layoutBottom);
    });
  },
  async resumeConversationWithoutDraft(browser) {
    const project = {id: projectId, role: 'workspace_owner', title: '新品拿铁', director_chat: true, revision: 1,
      preset: 'cafe', brief: {}, confirmed_script_id: null, records: [
        {id: 'past-advice', kind: 'conversation', mode: 'director', status: 'ready', source_script_id: null,
          instruction: '这杯拿铁怎么拍？', result: {message: '先拍浓缩落杯。'}},
      ]};
    let sent;
    async function api(route, pathname) {
      if (pathname.endsWith('/creation')) {
        await route.fulfill({json: project});
        return true;
      }
      if (pathname.endsWith('/creation/generate')) {
        sent = route.request().postDataJSON();
        const reply = {id: sent.request_key, kind: 'conversation', mode: 'director', status: 'ready',
          source_script_id: null, instruction: sent.instruction, result: {message: '留一声杯底轻碰。'}};
        await route.fulfill({json: {...project, records: [...project.records, reply]}});
        return true;
      }
    }
    await fixture(browser, 390, async page => {
      await page.goto(origin + '/workbench?project=' + projectId);
      await page.getByText('先拍浓缩落杯。', {exact: true}).waitFor();
      assert.equal(await page.locator('#chatCreationTarget').isVisible(), false);
      await page.locator('#chatInput').fill('要加一点现场声吗？');
      await page.locator('#btnSendChat').click();
      await page.getByText('留一声杯底轻碰。', {exact: true}).waitFor();
      assert.equal(sent.kind, 'script');
      assert.equal(sent.base_artifact_id, undefined);
    }, {signedIn: true, api});
  },
  async editorSnapping(browser) {
    await fixture(browser, 390, async page => {
      await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value: true}));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: true});
      await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 62, bottom: 34}});
      await page.goto(origin + '/workbench?stage=editor');
      const panes = page.locator('#editorPanes');
      async function waitForPane(index) {
        await page.waitForFunction(index => {
          const viewport = document.getElementById('editorPanes');
          if (viewport?.dataset.activePane !== String(index)) return false;
          const panel = viewport.querySelectorAll('.editor-pane')[index];
          return !panel.inert &&
            Math.abs(panel.getBoundingClientRect().left - viewport.getBoundingClientRect().left) <= 2;
        }, index, {timeout: 6000});
      }
      await waitForPane(1);
      assert.equal(await panes.locator('section[inert]').count(), 2);
      const previewHeight = await panes.evaluate(element => element.clientHeight);

      const preview = await page.locator('#editorPreview .editor-preview-frame').boundingBox();
      const y = Math.floor(preview.y + 100);
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: 50, y}]});
      for (const x of [80, 120, 160, 200, 240, 280, 320]) {
        await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x, y}]});
      }
      await page.waitForFunction(() => {
        const viewport = document.getElementById('editorPanes');
        return viewport.scrollLeft < viewport.clientWidth / 2;
      }, undefined, {timeout: 5000});
      await page.waitForTimeout(200);
      assert.equal(await panes.getAttribute('data-active-pane'), '1');
      assert.equal(await panes.evaluate(element => element.clientHeight), previewHeight);
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
      await waitForPane(0);

      const input = page.locator('#copilotInput');
      const composer = page.locator('.editor-chat-composer');
      assert.ok(await composer.evaluate(element => Math.abs(element.getBoundingClientRect().bottom - innerHeight) <= 2));
      await input.fill('让这一镜更柔和');
      await page.evaluate(() => {
        Object.defineProperty(visualViewport, 'height', {value: 430, configurable: true});
        Object.defineProperty(visualViewport, 'offsetTop', {value: 70, configurable: true});
        visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.locator('.app-shell[data-keyboard]').waitFor();
      await page.waitForFunction(() => Math.abs(document.querySelector('.editor-chat-composer').getBoundingClientRect().bottom - 500) <= 2);
      assert.equal(await input.inputValue(), '让这一镜更柔和');
      await waitForPane(0);

      await input.blur();
      await page.evaluate(() => {
        delete visualViewport.height;
        delete visualViewport.offsetTop;
        visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.locator('.app-shell[data-keyboard]').waitFor({state: 'detached'});
      await page.locator('.editor-chat').getByRole('button', {name: '返回预览'}).click();
      await waitForPane(1);
      await page.getByRole('button', {name: '参数', exact: true}).click();
      await waitForPane(2);
      await page.setViewportSize({width: 320, height: 750});
      await waitForPane(2);
      await page.setViewportSize({width: 1280, height: 850});
      await page.waitForFunction(() => document.querySelectorAll('#editorPanes section[inert]').length === 0);
    });
  },
  async login(browser) {
    await fixture(browser, 390, async page => {
      await page.goto(origin + projectUrl);
      await page.waitForURL('**/login?*');
      assert.equal(new URL(page.url()).searchParams.get('next'), projectUrl);
      await page.locator('input[name=email]').fill('owner@example.test');
      await page.locator('input[name=password]').fill('test-password');
      await page.getByRole('button', {name: '登录', exact: true}).click();
      await page.waitForURL(origin + projectUrl);
      await page.locator('#prodProjectTitle').getByText('早餐短片').waitFor();
      await page.goto(origin + '/create/' + projectId + '?stage=production&panel=brief');
      await page.locator('#prodProjectTitle').getByText('早餐短片').waitFor();
      assert.equal(new URL(page.url()).pathname, '/workbench');
      assert.equal(new URL(page.url()).searchParams.get('stage'), 'production');
      assert.equal(new URL(page.url()).searchParams.get('panel'), 'brief');
    });
  },
  async demo(browser) {
    await fixture(browser, 1280, async page => {
      await page.goto(origin + '/workbench');
      await page.locator('.stage-btn[data-stage=production]').click();
      await page.locator('#btnStartOrApprove').click();
      await page.locator('#rightsCheck').check();
      await page.locator('#btnRunProduction').click();
      await page.locator('.stage-btn[data-stage=chat]').click();
      await page.evaluate(() => {
        window.previewFinished = false;
        new MutationObserver(() => {
          if (document.body.innerText.includes('短片已生成并通过自动 QC')) window.previewFinished = true;
        }).observe(document.getElementById('toastBox'), {subtree: true, childList: true, attributes: true});
      });
      await page.locator('.preset-btn[data-preset=florist]').click();
      await page.waitForTimeout(4900);
      assert.equal(await page.evaluate(() => window.previewFinished), false);
      assert.equal(await page.locator('#btnPlayPause [data-lucide=pause]').count(), 0);
      await page.locator('.stage-btn[data-stage=production]').click();
      assert.equal(await page.locator('#prodStatusLabel').textContent(), '确认预算后开始生成');
      assert.equal(await page.locator('#monitorGenOverlay').isVisible(), false);
      await page.locator('#btnStartOrApprove').click();
      await page.locator('#btnRunProduction').click();
      await page.waitForFunction(() => document.getElementById('prodStatusLabel').textContent.includes('等待审片'));
      await page.locator('#btnStartOrApprove').click();
      const received = page.waitForEvent('download');
      await page.locator('#btnExportPackage').click();
      const download = await received;
      const file = await download.path();
      const exported = JSON.parse(await fs.readFile(file, 'utf8'));
      assert.equal(exported.review_status, 'approved');
      assert.ok(exported.shots.length > 0);
    });
  },
  async navigation(browser) {
    for (const width of [320, 390, 1023, 1024]) {
      await fixture(browser, width, async page => {
        await page.goto(origin + '/workbench');
        const input = page.locator('#chatInput');
        await input.fill('下次拍店里新上的甜点');
        await input.evaluate(element => { window.composer = element; });
        await page.locator('.stage-btn[data-stage=editor]').click();
        await page.waitForURL('**/workbench?stage=editor');
        await page.goBack();
        assert.equal(await input.inputValue(), '下次拍店里新上的甜点');
        assert.equal(await input.evaluate(element => element === window.composer), true);
        await page.goForward();
        await page.locator('#stage-editor').waitFor();
        await page.evaluate(() => { location.hash = '#/tools/reference'; });
        await page.getByText('上传参考视频', {exact: true}).waitFor();
        const geometry = await page.locator('#toolTitle, #btnReturnToStage').evaluateAll(elements =>
          elements.map(element => {
            const {top, bottom, left, right} = element.getBoundingClientRect();
            return top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth;
          }));
        assert.deepEqual(geometry, [true, true], 'reference title and back button fit at ' + width);
        if (process.env.DIRECTOR_VERIFY_SCREENSHOTS) {
          const directory = process.env.DIRECTOR_VERIFY_SCREENSHOTS;
          await fs.mkdir(directory, {recursive: true});
          await page.screenshot({path: path.join(directory, 'reference-' + width + '.png')});
        }
        await page.locator('#btnReturnToStage').click();
        await page.locator('#stage-editor').waitFor();
        await page.goBack();
        await page.getByText('上传参考视频', {exact: true}).waitFor();
        await page.reload();
        await page.getByText('上传参考视频', {exact: true}).waitFor();
        if (width === 390 && process.env.DIRECTOR_REFERENCE_FIXTURE) {
          await page.locator('#localMediaUpload').setInputFiles(process.env.DIRECTOR_REFERENCE_FIXTURE);
          await page.locator('[data-frame]').first().waitFor();
          assert.equal(await page.locator('[data-frame]').count(), 4);
          await page.locator('[data-frame]').first().click();
          await page.locator('#stage-editor').waitFor();
          assert.ok(await page.locator('.editor-preview-frame img').first().getAttribute('src').then(src => src.startsWith('data:image/')));
        }
      });
    }
  },
  async cloud(browser) {
    let completed = false;
    let releaseOther;
    let startedOther;
    const otherStarted = new Promise(resolve => { startedOther = resolve; });
    const otherReady = new Promise(resolve => { releaseOther = resolve; });
    await fixture(browser, 1024, async page => {
      await page.goto(origin + projectUrl);
      await page.locator('#prodProjectTitle').getByText('早餐短片').waitFor();
      await page.locator('#btnStartOrApprove').click();
      const dialog = page.getByRole('dialog', {name: 'AI 镜头生成'});
      await dialog.getByText('排队中').waitFor();
      assert.equal(await dialog.getByRole('button', {name: '提交生成'}).isVisible(), false);
      await dialog.getByRole('button', {name: '关闭'}).click();
      await page.locator('.stage-btn[data-stage=editor]').click();
      completed = true;
      await page.goBack();
      await page.locator('#btnStartOrApprove').click();
      await dialog.getByText('已完成').waitFor();
      assert.equal(await dialog.locator('video').count(), 1);
      await dialog.getByRole('button', {name: '关闭'}).click();
      await page.evaluate(url => {
        history.pushState(null, '', url);
        dispatchEvent(new PopStateEvent('popstate'));
      }, '/workbench?project=' + otherId + '&stage=production');
      await otherStarted;
      await page.goBack();
      await page.locator('#prodProjectTitle').getByText('早餐短片').waitFor();
      releaseOther();
      await page.waitForTimeout(150);
      assert.equal(await page.locator('#prodProjectTitle').textContent(), '早餐短片');
    }, {
      signedIn: true,
      async api(route, pathname) {
        if (pathname.endsWith('/projects/' + otherId)) {
          startedOther();
          await otherReady;
          return false;
        }
        if (pathname.endsWith('/images')) {
          await route.fulfill({json: []});
          return true;
        }
        if (pathname.endsWith('/videos')) {
          await route.fulfill({json: [{
            id: 'job1', version: 1, shot_id: 's1', status: completed ? 'completed' : 'queued',
            created_at: '2026-12-03T12:00:00Z', video_url: completed ? origin + '/preview.mp4' : null,
          }]});
          return true;
        }
        return false;
      },
    });
  },
};

(async () => {
  const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH || undefined});
  try {
    const selected = process.argv.slice(2);
    for (const name of selected.length ? selected : Object.keys(checks)) {
      await checks[name](browser);
      console.log('workbench ' + name + ' passed');
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
