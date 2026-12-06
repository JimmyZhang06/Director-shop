// Build first, then run with Playwright Core and Chromium. See docs/DIRECTOR_CREATION_REVIEW.md.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');

const deployed = process.env.DIRECTOR_VERIFY_ORIGIN;
const origin = deployed || 'https://director-shots.test';
const dist = process.env.DIRECTOR_VERIFY_DIST || 'dist';
const projectId = 'a9d63569-09fd-446e-a957-88471536a9c6';
const workspace = '87e40258-b5e6-4ec8-9dac-83aa5fc0d348';
const scriptId = 'f62cf176-bb7e-4ad0-907d-66c0086f001f';
const boardId = 'b2da649a-4e8c-4626-8c91-00843598914a';
const remoteId = '15d32174-3c2b-454e-b093-8d6755f14fe2';
const script = {id: scriptId, kind: 'script', status: 'ready', result: {version: 2, message: '剧本',
  segments: [{label: '开场', duration: 3, voiceover: '新来的绣球花。', subtitle: '今日到店', visual: '先拍花束全景'}]}};
const initialShots = [
  {id: 's1', role: '开场', duration: 4, shotSize: '中景', cameraMotion: '温柔定格', lighting: '自然光',
    script: '今日到店', prompt: '花束全景', image_prompt: '窗边花束', video_prompt: '定格花束', image: 'florist'},
  {id: 's2', role: '特写', duration: 5, shotSize: '近景', cameraMotion: '慢慢推进', lighting: '侧光',
    script: '看看花瓣上的水珠', prompt: '花瓣上的水珠', image_prompt: '侧光下的绣球花瓣', video_prompt: '慢推至水珠', image: 'florist'},
];
const board = {id: boardId, kind: 'storyboard', status: 'ready', source_script_id: scriptId,
  result: {version: 3, message: '分镜', shots: initialShots}};
const types = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.jpg':'image/jpeg'};

async function assertChatFits(page, scrollToEnd = false, safeBottom = 0) {
  await page.waitForFunction(() => getComputedStyle(document.getElementById('chatScroll')).paddingBottom ===
    `${document.querySelector('.chat-composer').offsetHeight}px`);
  const layout = await page.evaluate(scrollToEnd => {
    const chat = document.getElementById('chatScroll');
    const mobile = matchMedia('(max-width: 1023px)').matches;
    const composer = document.querySelector('.chat-composer');
    if (scrollToEnd) chat.scrollTop = chat.scrollHeight;
    const content = chat.getBoundingClientRect();
    const footer = composer.getBoundingClientRect();
    const messages = document.querySelectorAll(
      '#chatStream:not(.inline-creation) > :last-child, #chatStream.inline-creation > :not([hidden]) > :last-child',
    );
    const last = messages[messages.length - 1].getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? innerHeight);
    const shell = document.querySelector('.app-shell');
    const pill = composer.querySelector('.composer-pill');
    const {paddingTop, paddingBottom} = getComputedStyle(pill);
    const footerStyle = getComputedStyle(composer);
    const controls = [...pill.querySelectorAll('button, textarea')].filter(control => control.getClientRects().length);
    return {contentBottom: content.bottom, composerTop: footer.top, composerBottom: footer.bottom,
      lastTop: last.top, lastBottom: last.bottom, contentTop: content.top, shellTop: shell.getBoundingClientRect().top,
      viewportTop, viewportBottom, mobile, keyboard: shell.hasAttribute('data-keyboard'),
      pillBottom: pill.getBoundingClientRect().bottom, paddingTop, paddingBottom,
      footerBackground: footerStyle.backgroundImage, footerPointerEvents: footerStyle.pointerEvents,
      controlsBottom: Math.max(...controls.map(control => control.getBoundingClientRect().bottom))};
  }, scrollToEnd);
  assert.ok(layout.contentBottom > layout.composerTop, 'The composer should float above the scrolling area');
  assert.equal(layout.footerBackground, 'none');
  assert.equal(layout.footerPointerEvents, 'none', 'The transparent margins must allow scrolling');
  if (!layout.mobile) assert.ok(Math.abs(layout.shellTop - layout.viewportTop) <= 1);
  assert.ok(Math.abs(layout.composerBottom - layout.viewportBottom) <= 1, 'Composer must meet the visible viewport bottom');
  const gap = layout.mobile ? (layout.keyboard ? 8 : Math.max(10, safeBottom)) : 16;
  assert.ok(Math.abs(layout.viewportBottom - layout.pillBottom - gap) <= 1, 'Composer pill must sit at the intended bottom offset');
  assert.equal(layout.paddingBottom, layout.paddingTop, 'The safe area must not stretch the composer pill');
  assert.ok(layout.controlsBottom <= layout.viewportBottom - (layout.keyboard ? 0 : safeBottom) + 1,
    'All composer controls must clear the home indicator or keyboard');
  assert.ok(layout.lastTop >= Math.max(layout.contentTop, layout.viewportTop) - 1 &&
    layout.lastBottom <= layout.composerTop + 1,
    'The final controls must be fully visible at the end of the scroll');
}

async function assertProductionScrolls(page) {
  await page.setViewportSize({width: 390, height: 560});
  await page.goto(origin + '/');
  const composer = page.locator('.chat-composer');
  const originalBottom = await composer.evaluate(element => element.getBoundingClientRect().bottom);
  await page.getByRole('button', {name: '看成片', exact: true}).click();
  const stage = page.locator('#stage-production');
  const lastShot = stage.locator('[data-prod-jump]').last();
  const generate = stage.locator('#btnStartOrApprove');
  const exportButton = stage.locator('#btnExportPackage');
  await lastShot.scrollIntoViewIfNeeded();
  const layout = await stage.evaluate(element => ({
    windowScroll: window.scrollY,
    stageScroll: element.scrollTop,
    mask: getComputedStyle(element).maskImage,
    shellBottom: element.parentElement.getBoundingClientRect().bottom
  }));
  assert.ok(layout.windowScroll > 0, 'The preview must use native document scrolling');
  assert.equal(layout.stageScroll, 0, 'The stage must not trap vertical scrolling');
  assert.equal(layout.mask, 'none');
  assert.ok(layout.shellBottom >= 560, 'The stage shell must reach the bottom of the viewport');
  const previewOffset = await stage.evaluate(() => {
    document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
    return window.scrollY;
  });
  for (const control of [lastShot, generate, exportButton]) {
    const box = await control.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 560,
      `The last shot and bottom actions must be fully visible: ${control}, ${JSON.stringify(box)}`);
  }
  await stage.locator('#btnBackToEdit').click();
  await page.waitForFunction(() => window.scrollY === 0 &&
    document.querySelector('.app-shell').getBoundingClientRect().top === 0 &&
    getComputedStyle(document.getElementById('stage-editor')).display !== 'none');
  await page.getByRole('button', {name: '参数', exact: true}).click();
  await page.waitForFunction(() => {
    const panes = document.getElementById('editorPanes');
    return panes.dataset.activePane === '2' && Math.abs(panes.scrollLeft - 2 * panes.clientWidth) <= 2;
  });
  const editorScroll = await page.locator('.editor-parameters').evaluate(element => {
    document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
    return {page: window.scrollY, pane: element.scrollTop};
  });
  assert.ok(editorScroll.page > 0 && editorScroll.pane === 0, 'Shot parameters must use native vertical scrolling');
  await page.getByRole('button', {name: '看成片', exact: true}).click();
  assert.equal(await page.evaluate(() => window.scrollY), previewOffset,
    'Returning to the preview must restore its own scroll position');
  await page.getByRole('button', {name: '聊想法', exact: true}).click();
  assert.equal(await composer.evaluate(element => element.getBoundingClientRect().bottom), originalBottom,
    'Returning directly from the scrolled preview must keep the input at its original position');

  const chatInput = page.getByRole('textbox', {name: '导演聊天输入'});
  await chatInput.focus();
  await page.evaluate(() => {
    // Model a stale document-scroll reading during Safari's keyboard pan.
    Object.defineProperty(window, 'scrollY', {value: 420, configurable: true});
    Object.defineProperty(visualViewport, 'height', {value: 310, configurable: true});
    Object.defineProperty(visualViewport, 'offsetTop', {value: 90, configurable: true});
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.locator('.app-shell[data-keyboard]').waitFor();
  const position = await composer.evaluate(element => ({
    bottom: element.getBoundingClientRect().bottom,
    header: document.querySelector('.app-header').getBoundingClientRect().top
  }));
  assert.equal(position.bottom, 400, 'The input must remain above the keyboard even with stale scrollY');
  assert.ok(position.header >= 90 && position.header < 150, 'The app must remain visible when the viewport pans');
  await chatInput.fill('继续聊这个想法');
  assert.equal(await chatInput.inputValue(), '继续聊这个想法');
}

async function check(browser, width) {
  const page = await browser.newPage({viewport: {width, height: 850}});
  const errors = [];
  const records = [script, board];
  const edits = [];
  const generations = [];
  let revision = 3;
  let details = {title: '花束短片', brief: {subject: '新到的绣球', platform: '视频号', duration: 15}};
  let briefSaves = 0;
  const project = () => ({id: projectId, workspace_id: workspace, preset: 'florist', role: 'workspace_owner',
    idea: '介绍绣球花束', ...details, revision, records, confirmed_script_id: scriptId, storyboard: null});
  const button = name => page.getByRole('button', {name, exact: true});
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async value => { window.lastCopiedPrompt = value; }}});
  });
  try {
    await page.route(origin + '/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const send = (json, status = 200) => route.fulfill({json, status});
      if (url.pathname.startsWith('/api/v1/')) {
        if (url.pathname.endsWith('/auth/me')) return send({id: 'owner', email: 'owner@example.test'});
        if (url.pathname.endsWith('/workspaces')) return send([{id: workspace, name: '测试空间', role: 'workspace_owner'}]);
        if (url.pathname.endsWith('/products')) return send([]);
        if (url.pathname.endsWith('/creation')) return send(project());
        if (request.method() === 'PUT' && url.pathname.endsWith('/creation/details')) {
          const {expected_revision, ...change} = request.postDataJSON();
          if (expected_revision !== revision) return send({error: {message: '项目已有更新'}}, 409);
          if (++briefSaves === 1) return send({error: {message: '保存暂不可用'}}, 503);
          details = change;
          revision++;
          return send(project());
        }
        if (url.pathname.endsWith('/generate')) {
          const data = request.postDataJSON();
          generations.push(data);
          revision++;
          const latest = records.at(-1);
          records.push({...latest, id: data.request_key, instruction: data.instruction,
            result: {...latest.result, version: revision, shots: [latest.result.shots[0],
              {...latest.result.shots[1], video_prompt: '沿花瓣水平横移'}]}});
          return send(project());
        }
        if (request.method() === 'PUT' && url.pathname.includes('/artifacts/')) {
          const data = request.postDataJSON();
          const target = url.pathname.split('/').at(-1);
          edits.push({data, target});
          const latest = records.at(-1);
          revision++;
          if (edits.length === 1) {
            records.push({...latest, id: remoteId, result: {...latest.result, version: revision, shots: [
              {...latest.result.shots[0], image_prompt: '另一标签页已保存的第一镜'}, latest.result.shots[1],
            ]}});
            return send({error: {message: '项目已有更新'}}, 409);
          }
          const {image_prompt, video_prompt} = data.shot_prompts;
          records.push({...latest, id: data.request_key, result: {...latest.result, version: revision,
            shots: [latest.result.shots[0], {...latest.result.shots[1], image_prompt, video_prompt}]}});
          return send(project());
        }
        return send({}, 404);
      }
      if (deployed) return route.continue();
      const file = path.join(dist, path.extname(url.pathname) ? url.pathname.slice(1) : 'index.html');
      return route.fulfill({body: await fs.readFile(file), contentType: types[path.extname(file)] || 'application/octet-stream'});
    });
    await page.goto(origin + '/workbench?project=' + projectId);
    const brief = page.locator('.studio-brief').first();
    await brief.getByText('新到的绣球', {exact: true}).waitFor();
    assert.equal(await brief.getByText('15 秒', {exact: true}).count(), 1);
    assert.equal(await brief.getByRole('textbox').count(), 0);
    await button('当前剧本').click();
    await page.getByText('先拍花束全景', {exact: true}).waitFor();
    for (const selector of ['.studio-intro', '.studio-brief', '.studio-artifact', '#inline-creation-detail',
      '#inline-creation-detail .studio-segment']) {
      const surface = await page.locator(selector).first().evaluate(element => {
        const { backgroundColor, boxShadow } = getComputedStyle(element);
        return {backgroundColor, boxShadow};
      });
      assert.deepEqual(surface, {backgroundColor: 'rgba(0, 0, 0, 0)', boxShadow: 'none'});
    }
    await button('查看逐镜提示词').click();
    await button('跳到第 2 镜').click();
    await page.getByText('侧光下的绣球花瓣', {exact: true}).waitFor();
    await button('复制视频提示词').click();
    assert.match(await page.evaluate(() => window.lastCopiedPrompt), /慢推至水珠/);
    await button('用对话修改第 2 镜').click();
    const target = page.locator('#chatCreationTarget');
    await target.getByText('当前修改：第 2 镜 · v3', {exact: true}).waitFor();
    await page.reload();
    await target.getByText('当前修改：第 2 镜 · v3', {exact: true}).waitFor();
    const composer = page.getByRole('textbox', {name: '导演聊天输入'});
    await assertChatFits(page, true);
    if (width < 1024) {
      const devtools = await page.context().newCDPSession(page);
      await devtools.send('Emulation.setSafeAreaInsetsOverride', {insets: {bottom: 34}});
      // Browser controls can resize the viewport with no focused input.
      const updateViewport = async (height, top, event) => {
        await page.evaluate(({height, top, event}) => {
          const viewport = window.visualViewport;
          Object.defineProperty(viewport, 'height', {value: height, configurable: true});
          Object.defineProperty(viewport, 'offsetTop', {value: top, configurable: true});
          viewport.dispatchEvent(new Event(event));
        }, {height, top, event});
        await page.waitForFunction(({height, top}) => {
          const {style} = document.documentElement;
          return style.getPropertyValue('--mobile-height') === height + 'px' &&
            style.getPropertyValue('--mobile-top') === top + 'px';
        }, {height, top});
      };
      await updateViewport(780, 0, 'resize');
      await assertChatFits(page, true, 34);
      assert.equal(await page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--sky-paint-height')), '780px');
      await composer.focus();
      await updateViewport(510, 0, 'resize');
      await page.locator('.app-shell[data-keyboard]').waitFor();
      await updateViewport(510, 72, 'scroll');
      await assertChatFits(page, false, 34);
      const stream = page.locator('#chatScroll');
      const streamBox = await stream.boundingBox();
      const end = await stream.evaluate(element => element.scrollTop);
      assert.ok(end > 200, 'The conversation must scroll inside the visible viewport');
      await page.mouse.move(streamBox.x + streamBox.width / 2, streamBox.y + streamBox.height / 2);
      await page.mouse.wheel(0, -180);
      await page.waitForFunction(end => document.getElementById('chatScroll').scrollTop < end, end);
      const reading = await stream.evaluate(element => element.scrollTop);
      await updateViewport(510, 36, 'scroll');
      assert.equal(await stream.evaluate(element => element.scrollTop), reading,
        'Safari panning while the keyboard is open must preserve the reading position');
      assert.equal(await page.evaluate(() => document.scrollingElement.scrollTop), 0,
        'Scrolling messages must not move the document under the keyboard');
      assert.equal(await composer.evaluate(element => element === document.activeElement), true);
      await page.mouse.wheel(0, 180);
      await page.waitForFunction(() => {
        const stream = document.getElementById('chatScroll');
        return stream.scrollHeight - stream.clientHeight - stream.scrollTop <= 1;
      });
      await assertChatFits(page);
      const singleLineHeight = (await composer.boundingBox()).height;
      await composer.fill('第一行\n第二行\n第三行');
      assert.ok((await composer.boundingBox()).height > singleLineHeight, 'The composer must grow with multiline input');
      await composer.fill('');
      await composer.blur();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      assert.equal(await page.locator('.app-shell[data-keyboard]').count(), 1,
        'A blurred field must keep the keyboard layout until the visual viewport recovers');
      assert.equal(await page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--sky-paint-height')), '780px',
        'Opening the keyboard must not repaint the bottom edge against a shorter viewport');
      await updateViewport(780, 0, 'resize');
      await page.locator('.app-shell[data-keyboard]').waitFor({state: 'detached'});
      await assertChatFits(page, true, 34);
      await devtools.send('Emulation.setSafeAreaInsetsOverride', {insets: {bottom: 0}});
      await devtools.detach();
      await page.evaluate(() => {
        delete window.visualViewport.height;
        delete window.visualViewport.offsetTop;
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.waitForFunction(() =>
        document.documentElement.style.getPropertyValue('--mobile-height') === innerHeight + 'px');
      await assertChatFits(page, true);
    }
    await composer.fill('将运镜改为水平横移');
    await composer.press('Enter');
    await target.getByText('当前修改：第 2 镜 · v4', {exact: true}).waitFor();
    assert.equal(generations[0].shot_id, 's2');
    assert.equal(generations[0].base_artifact_id, boardId);
    assert.equal(generations[0].source_script_id, scriptId);
    await button('编辑第 2 镜提示词').click();
    const imagePrompt = page.getByRole('textbox', {name: '关键帧提示词', exact: true});
    await imagePrompt.fill('我还没保存的第二镜提示词');
    if (!deployed) {
      await page.reload();
      await imagePrompt.waitFor();
      assert.equal(await imagePrompt.inputValue(), '我还没保存的第二镜提示词');
    }
    await button('保存提示词草稿').click();
    await page.getByText('云端已有更新。', {exact: false}).waitFor();
    assert.equal(await imagePrompt.inputValue(), '我还没保存的第二镜提示词');
    await page.getByText('查看云端分镜 v5', {exact: true}).click();
    await page.getByText('关键帧 · 侧光下的绣球花瓣', {exact: true}).waitFor();
    await button('用我的修改另存草稿').click();
    await page.getByText('我还没保存的第二镜提示词', {exact: true}).waitFor();
    assert.equal(edits[1].data.expected_revision, 5);
    assert.equal(edits[1].target, remoteId);
    assert.equal(records.at(-1).result.shots[0].image_prompt, '另一标签页已保存的第一镜');
    await button('编辑简报').click();
    const title = brief.getByRole('textbox', {name: '项目名称'});
    await title.fill('未保存的名称');
    await button('取消编辑简报').click();
    assert.equal(await title.count(), 0);
    assert.equal(briefSaves, 0);
    await page.goto(origin + '/workbench?project=' + projectId + '&panel=brief');
    await title.fill('周末花束短片');
    await brief.getByRole('spinbutton', {name: '目标时长（秒）'}).fill('30');
    await button('保存简报').click();
    await brief.getByRole('alert').getByText('保存暂不可用', {exact: true}).waitFor();
    assert.equal(await title.inputValue(), '周末花束短片');
    await button('保存简报').click();
    await brief.getByRole('status').getByText('简报已保存', {exact: true}).waitFor();
    await page.getByRole('heading', {name: '周末花束短片', exact: true}).waitFor();
    assert.equal(await brief.getByText('30 秒', {exact: true}).count(), 1);
    assert.equal(await title.count(), 0);
    await page.goto(origin + '/example');
    await page.getByRole('heading', {name: '项目简报', exact: true}).waitFor();
    assert.equal(await page.locator('.studio-brief-summary').getByText('15 秒', {exact: true}).count(), 1);
    assert.equal(await page.locator('.studio-shell').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width < 1024) await assertProductionScrolls(page);
    assert.deepEqual(errors, []);
    console.log(width + 'px creation flow and responsive layout passed');
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH || undefined});
  try {
    const results = await Promise.allSettled([check(browser, 1366), check(browser, 390)]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
