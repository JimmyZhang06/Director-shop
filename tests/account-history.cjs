// Build first. Run with Playwright Core and Chromium installed.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');

const deployed = process.env.DIRECTOR_VERIFY_ORIGIN;
const origin = deployed || 'https://director-account.test';
const workspace = {id: 'a80730f5-afd4-43ab-b402-d62b04bee820', name: '我的小店', role: 'workspace_owner'};
const viewer = {id: 'c385b5e8-708c-4fd2-ad6c-c5c53d6aecd5', name: '只读空间', role: 'viewer'};
const user = {id: '7b5da284-575f-4b03-8e92-a738a20401a2', email: 'owner@example.test', platform_role: 'platform_super_admin'};
const existing = {id: '5ca1b7da-6a58-471f-8de6-6ee06a53bca7', title: '早餐短片', updated_at: '2026-11-30T12:00:00Z'};
const created = {id: '40a00199-1050-4c77-b24a-cdf3cfc9d202', title: '周末新品'};
const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png'};
const transcript = '给周末新品拍一条短片';
const spokenQuestion = '你希望这条短片拍多长？';

async function assertHeaderFits(page) {
  await page.locator('.app-header button img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  const geometry = await page.locator('.app-header').evaluate(header => {
    const controls = [...header.querySelectorAll('button, a')].filter(element => element.offsetWidth);
    const rectangles = controls.map(element => element.getBoundingClientRect());
    const colors = getComputedStyle(document.documentElement);
    return {
      logos: header.querySelectorAll('button img').length,
      loaded: [...header.querySelectorAll('button img')].every(image => image.complete && image.naturalWidth),
      fits: rectangles.every(({left, right, height, width}) =>
        left >= 0 && right <= innerWidth && height >= 44 && width >= 43.9),
      backdrop: colors.backgroundColor,
      gradient: colors.backgroundImage.includes('linear-gradient'),
      theme: document.querySelector('meta[name="theme-color"]').content
    };
  });
  assert.deepEqual(geometry, {logos: 2, loaded: true, fits: true, backdrop: 'rgb(244, 204, 166)',
    gradient: true, theme: '#f4cca6'});
  assert.equal(await page.locator('.app-header').getByText('DIRECTOR').count(), 0);
}

async function assertVoiceFits(dialog) {
  const fits = await dialog.evaluate(element => {
    const {top, bottom, width} = element.getBoundingClientRect();
    const footer = element.querySelector('footer').getBoundingClientRect();
    const viewport = window.visualViewport;
    return Math.abs(width - innerWidth) <= 1 &&
      Math.abs(top - viewport.offsetTop) <= 1 &&
      Math.abs(bottom - (viewport.offsetTop + viewport.height)) <= 1 &&
      footer.bottom <= bottom && element.scrollWidth <= element.clientWidth;
  });
  assert.ok(fits, 'Voice controls must fit inside the full visible viewport');
}

async function check(browser, width) {
  const page = await browser.newPage({viewport: {width, height: 850}, permissions: ['microphone']});
  await page.addInitScript(() => {
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => {
      const stream = await getUserMedia(options);
      window.testVoiceTrack = stream.getAudioTracks()[0];
      return stream;
    };
    const createAnalyser = AudioContext.prototype.createAnalyser;
    AudioContext.prototype.createAnalyser = function () {
      window.testVoiceContext = this;
      const analyser = createAnalyser.call(this);
      analyser.getFloatTimeDomainData = buffer => buffer.fill(
        window.testVoicePulses?.length ? window.testVoicePulses.shift() : window.testVoiceLevel || 0);
      return analyser;
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let signedIn = false;
  let loginAttempts = 0;
  let voiceReplies = 0;
  let transcriptions = 0;
  let failTranscription = false;
  let failSynthesis = false;
  let sessionInterruptions = 1;
  let outlookSender = null;
  let smtpSettings = {configured: false, source: 'environment', host: '', port: 587, sender: '', username: null, password_set: false};
  let identity = {...user, display_name: null};
  let shop = {shop_name: '初始店名'};
  let products = [{id: 'p1', name: '手冲咖啡', status: 'active', asset_ids: []}];
  let list = [existing];
  let workspaceUnavailable = false;
  const hiddenHistory = new Set();
  let rejectRemoval = true;
  try {
    await page.route(origin + '/**', async route => {
      const request = route.request();
      const {pathname, searchParams} = new URL(request.url());
      if (!pathname.startsWith('/api/v1/')) {
        if (deployed) return route.continue();
        const file = path.join('dist', path.extname(pathname) ? pathname.slice(1) : 'index.html');
        return route.fulfill({body: await fs.readFile(file), contentType: types[path.extname(file)] || 'application/octet-stream'});
      }
      const send = (json, status = 200) => route.fulfill({json, status});
      if (pathname.endsWith('/auth/login')) {
        signedIn = true;
        loginAttempts++;
        return send({error: {message: '服务暂不可用'}}, 502);
      }
      if (!signedIn) return send({error: {message: '需要登录'}}, 401);
      if (pathname.endsWith('/auth/me')) {
        if (request.method() === 'GET' && sessionInterruptions > 0) {
          sessionInterruptions--;
          return send({error: {message: '服务暂不可用'}}, 503);
        }
        if (request.method() === 'PUT') identity = {...identity, ...request.postDataJSON()};
        return send(identity);
      }
      if (pathname.endsWith('/admin/me')) return send({role: 'platform_super_admin'});
      if (pathname.endsWith('/admin/email')) {
        if (request.method() === 'PUT') {
          const {password, ...connection} = request.postDataJSON();
          if (connection.host !== 'smtp.qq.com' || connection.port !== 465 ||
            connection.username !== 'fixture@qq.com' || connection.sender !== 'fixture@qq.com' ||
            password !== 'fixture-qq-authorization') return send({}, 422);
          smtpSettings = {configured: true, source: 'admin', password_set: true, ...connection};
        }
        return send({...smtpSettings,
          allowed_hosts: ['smtp.resend.com', 'smtp.qq.com'], allowed_ports: [587, 2587],
          ports_by_host: {'smtp.qq.com': [465], 'smtp.resend.com': [587, 2587]},
          outlook: {redirect_uri: origin + '/admin/email', sender: outlookSender, client_id: null},
        });
      }
      if (pathname.endsWith('/admin/email/outlook/connect')) {
        const payload = request.postDataJSON();
        if (payload.code !== 'fixture-code' || payload.state !== 'fixture-state') return send({}, 400);
        outlookSender = 'shop@example.test';
        return send({sender: outlookSender});
      }
      if (pathname.endsWith('/workspaces')) return workspaceUnavailable
        ? send({error: {message: '暂时无法读取工作空间'}}, 503)
        : send([workspace, viewer]);
      if (pathname.endsWith('/usage')) {
        const isViewer = pathname.includes(viewer.id);
        return send({resets_at: '2026-12-04T00:00:00Z', items: [{capability: 'llm.chat',
          used: isViewer ? 0 : 3, limit: isViewer ? 0 : 8, remaining: isViewer ? 0 : 5}]});
      }
      if (pathname.endsWith('/projects')) {
        const records = searchParams.get('history') === 'true' ? list.filter(item => !hiddenHistory.has(item.id)) : list;
        return send(pathname.includes(viewer.id) ? [] : records);
      }
      if (pathname === `/api/v1/projects/${existing.id}/history`) {
        if (request.method() === 'DELETE') {
          if (rejectRemoval) {
            rejectRemoval = false;
            return send({error: {message: '暂时无法删除，请重试'}}, 503);
          }
          hiddenHistory.add(existing.id);
        } else if (request.method() === 'PUT') hiddenHistory.delete(existing.id);
        else return send({}, 405);
        return route.fulfill({status: 204});
      }
      if (pathname.endsWith('/speech/transcriptions')) {
        if (!request.url().endsWith('project_id=' + created.id) || !request.postDataBuffer()?.length) return send({}, 400);
        transcriptions++;
        if (failTranscription) {
          failTranscription = false;
          return send({error: {message: '语音识别暂不可用'}}, 502);
        }
        return send({text: transcript, mock: false});
      }
      if (pathname.endsWith('/creation/generate')) {
        const data = request.postDataJSON();
        if (!pathname.includes(created.id) || data.instruction !== transcript) return send({}, 400);
        return send({...created, workspace_id: workspace.id, role: workspace.role, revision: 2, brief: {}, records: [{
          id: data.request_key, kind: 'script', status: 'ready', instruction: transcript,
          result: {version: 1, message: '需要补充一个信息', question: spokenQuestion, options: [], segments: []},
        }]});
      }
      if (pathname.endsWith('/speech/synthesis')) {
        const data = request.postDataJSON();
        if (data.project_id !== created.id || data.text !== spokenQuestion) return send({}, 400);
        if (failSynthesis) {
          failSynthesis = false;
          return send({error: {message: '语音播报暂不可用'}}, 502);
        }
        voiceReplies++;
        const wav = Buffer.alloc(44 + 64000);
        wav.write('RIFF');
        wav.writeUInt32LE(wav.length - 8, 4);
        wav.write('WAVEfmt ', 8);
        wav.writeUInt32LE(16, 16);
        wav.writeUInt16LE(1, 20);
        wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(16000, 24);
        wav.writeUInt32LE(32000, 28);
        wav.writeUInt16LE(2, 32);
        wav.writeUInt16LE(16, 34);
        wav.write('data', 36);
        wav.writeUInt32LE(wav.length - 44, 40);
        return route.fulfill({body: wav, contentType: 'audio/wav'});
      }
      if (pathname.endsWith('/creation')) {
        if (request.method() === 'POST') {
          const input = request.postDataJSON();
          if (input.title !== created.title || !input.request_key) return send({}, 400);
          list = [created, existing];
          return send(created, 201);
        }
        const project = pathname.includes(created.id) ? created : existing;
        return send({...project, workspace_id: workspace.id, role: workspace.role, brief: {}, records: []});
      }
      if (pathname.endsWith('/shop-profile')) {
        if (request.method() === 'PUT') shop = request.postDataJSON();
        return send(shop);
      }
      if (pathname.endsWith('/products')) return send(products);
      if (pathname.endsWith('/products/p1') && request.method() === 'PUT') {
        products = [{...products[0], ...request.postDataJSON()}];
        return send(products[0]);
      }
      if (pathname.endsWith('/assets')) return send([]);
      return send({}, 404);
    });
    await page.goto(origin + '/');
    await page.locator('.app-header img:visible').waitFor();
    await assertHeaderFits(page);
    if (width < 1024) {
      const tools = page.getByRole('button', {name: '快捷工具与账号'});
      assert.ok(await page.locator('#btnAccount').isHidden());
      await tools.click();
      const signIn = page.locator('#floatingBubbleDock').getByRole('link', {name: '登录', exact: true});
      assert.ok(await signIn.evaluate(link => link === document.activeElement));
      await signIn.click();
      await page.getByRole('heading', {name: '登录', exact: true}).waitFor();
      await page.getByRole('link', {name: '返回工作台'}).click();
      await page.waitForURL(origin + '/');
      assert.ok(await tools.evaluate(button => button === document.activeElement));
    }
    const voice = page.getByRole('dialog', {name: '语音导演'});
    await page.getByRole('textbox', {name: '导演聊天输入'}).focus();
    await page.locator('#btnOpenVoice').click();
    await voice.getByRole('link', {name: '前往历史记录'}).waitFor();
    await assertVoiceFits(voice);
    assert.equal(await voice.getByRole('button', {name: '开始录音'}).count(), 0);
    await voice.getByRole('button', {name: '关闭', exact: true}).click();
    const history = page.getByRole('main', {name: '历史记录'});
    const historyEntry = page.getByRole('link', {name: '历史记录', exact: true});
    assert.equal(await page.getByRole('heading', {name: '历史记录', exact: true}).count(), 0);
    await page.locator('button[data-preset=boutique]').click();
    assert.equal(await page.getByText('示例简报', {exact: true}).count(), 0);
    assert.ok(await page.locator('#chatCloudBrief').isHidden());
    await historyEntry.press('Enter');
    await page.waitForURL(origin + '/login?next=%2Fhistory');
    await page.getByText('登录后继续查看历史记录。', {exact: true}).waitFor();
    await page.getByRole('textbox', {name: '邮箱'}).fill(user.email);
    await page.locator('input[name=password]').fill('Test-password-12345');
    await page.getByRole('button', {name: '登录', exact: true}).click();
    await page.waitForURL(origin + '/history');
    assert.equal(loginAttempts, 1);
    await history.getByRole('heading', {name: '历史记录', level: 1}).waitFor();
    assert.equal(await page.getByRole('textbox', {name: '导演聊天输入'}).count(), 0);
    await history.getByRole('link', {name: /早餐短片/}).waitFor();
    workspaceUnavailable = true;
    await page.reload();
    await history.getByText('暂时无法读取工作空间', {exact: true}).waitFor();
    assert.equal(page.url(), origin + '/history');
    workspaceUnavailable = false;
    await history.getByRole('button', {name: '重试'}).click();
    await history.getByRole('link', {name: /早餐短片/}).waitFor();
    await page.getByRole('link', {name: '返回首页', exact: true}).click();
    await page.waitForURL(origin + '/');
    await page.goto(origin + '/projects');
    await page.waitForURL(origin + '/history');
    await history.getByRole('link', {name: /早餐短片/}).waitFor();
    await page.goto(origin + '/#history');
    await page.waitForURL(origin + '/history');
    const existingLink = history.getByRole('link', {name: /早餐短片/});
    const removeExisting = history.getByRole('button', {name: '删除 早餐短片'});
    const deleteDialog = page.getByRole('dialog', {name: '删除这条记录？'});
    await removeExisting.click();
    await deleteDialog.getByRole('button', {name: '取消'}).click();
    await existingLink.waitFor();
    await removeExisting.click();
    await deleteDialog.getByRole('button', {name: '删除记录'}).click();
    await deleteDialog.getByText('暂时无法删除，请重试', {exact: true}).waitFor();
    await deleteDialog.getByRole('button', {name: '删除记录'}).click();
    await history.getByText('已删除「早餐短片」的历史记录。', {exact: true}).waitFor();
    await existingLink.waitFor({state: 'hidden'});
    await history.getByRole('button', {name: '撤销删除'}).click();
    await existingLink.waitFor();
    await removeExisting.click();
    await deleteDialog.getByRole('button', {name: '删除记录'}).click();
    await history.getByText('已删除「早餐短片」的历史记录。', {exact: true}).waitFor();
    await page.reload();
    await history.getByText('这里还没有项目。你可以先新建一个。', {exact: true}).waitFor();
    assert.equal(await existingLink.count(), 0);
    await page.goto(origin + '/workbench?project=' + existing.id);
    await page.getByRole('heading', {name: existing.title}).waitFor();
    await page.getByRole('link', {name: '历史记录', exact: true}).click();
    await history.getByText('新建项目', {exact: true}).click();
    await history.getByRole('textbox', {name: '项目名称'}).fill(created.title);
    await history.getByRole('button', {name: '创建并开始'}).click();
    await page.getByRole('heading', {name: created.title}).waitFor();
    const dictation = page.getByRole('dialog', {name: '语音听写'});
    const composer = page.getByRole('textbox', {name: '导演聊天输入'});
    const voiceInput = voice.getByRole('textbox', {name: '转写或输入指令'});
    await page.locator('#btnQuickDictate').click();
    await dictation.getByRole('button', {name: '开始录音'}).click();
    await dictation.getByRole('button', {name: '停止并转写'}).click();
    await dictation.getByText('转写完成，可编辑后发送。', {exact: true}).waitFor();
    assert.equal(await dictation.getByRole('textbox', {name: '转写或输入指令'}).inputValue(), transcript);
    await dictation.getByRole('button', {name: '填入聊天输入框'}).click();
    assert.equal(await composer.inputValue(), transcript);
    await composer.fill('');
    await composer.blur();
    await page.locator('#btnOpenVoice').click();
    await voice.locator('.voice-glow').waitFor();
    await assertVoiceFits(voice);
    await voice.getByText('正在聆听', {exact: true}).waitFor();
    assert.equal(await voiceInput.count(), 0);
    const backdrop = await voice.evaluate(element => [
      getComputedStyle(document.documentElement).backgroundColor,
      getComputedStyle(element, '::backdrop').backgroundColor,
    ]);
    assert.deepEqual(backdrop, ['rgb(203, 223, 255)', 'rgb(203, 223, 255)']);
    const setAudioLevel = level => page.evaluate(value => { window.testVoiceLevel = value; }, level);
    const speak = async () => {
      await voice.locator('[role=status]').waitFor();
      await page.waitForFunction(() => document.querySelector('dialog.cloud-voice').dataset.voiceStatus === 'listening');
      await setAudioLevel(0.2);
      await voice.getByText('正在听你说', {exact: true}).waitFor();
      await page.waitForTimeout(320);
      await setAudioLevel(0);
    };
    const saySomething = async () => {
      await speak();
      await voice.getByText('导演正在说话', {exact: true}).waitFor();
    };
    const beforeNoise = transcriptions;
    await page.waitForTimeout(950);
    assert.equal(transcriptions, beforeNoise, 'Silence must not call speech recognition');
    await page.evaluate(() => { window.testVoicePulses = [0.2, ...Array(8).fill(0), 0.2]; });
    await voice.getByText('正在听你说', {exact: true}).waitFor();
    await voice.getByText('正在聆听', {exact: true}).waitFor();
    assert.equal(transcriptions, beforeNoise, 'Brief noises separated by silence must not be sent');
    await saySomething();
    const beforePlayback = transcriptions;
    await setAudioLevel(0.2);
    await page.waitForTimeout(550);
    await setAudioLevel(0);
    assert.equal(await voice.getByText('导演正在说话', {exact: true}).count(), 1);
    assert.equal(transcriptions, beforePlayback, 'Playback echo must not trigger an upload');
    await voice.getByText('正在聆听', {exact: true}).waitFor();

    failTranscription = true;
    await speak();
    await voice.getByText('语音识别暂不可用', {exact: true}).waitFor();
    assert.equal(await page.evaluate(() => window.testVoiceTrack.readyState), 'live');
    failSynthesis = true;
    await speak();
    await voice.getByText('语音播报暂不可用', {exact: true}).waitFor();
    await voice.getByText(spokenQuestion, {exact: true}).waitFor();
    assert.equal(await page.evaluate(() => window.testVoiceTrack.readyState), 'live');

    await page.evaluate(() => window.testVoiceContext.suspend());
    await voice.getByRole('button', {name: '继续通话'}).click();
    await voice.getByText('正在聆听', {exact: true}).waitFor();
    await saySomething();
    await voice.getByText(spokenQuestion, {exact: true}).waitFor();
    await saySomething();
    assert.equal(voiceReplies, 3);
    await voice.getByRole('button', {name: '打断', exact: true}).click();
    await voice.getByText('正在聆听', {exact: true}).waitFor();
    await voice.getByRole('button', {name: '静音', exact: true}).click();
    await voice.getByText('麦克风已静音', {exact: true}).waitFor();
    assert.equal(await page.evaluate(() => window.testVoiceTrack.enabled), false);
    const beforeMute = transcriptions;
    await setAudioLevel(0.2);
    await page.waitForTimeout(950);
    await setAudioLevel(0);
    assert.equal(transcriptions, beforeMute, 'A muted microphone must not upload audio');
    await voice.getByRole('button', {name: '文字', exact: true}).click();
    await voiceInput.fill(transcript);
    if (width < 1024) {
      await page.evaluate(() => {
        for (const [key, value] of Object.entries({height: 350, offsetTop: 64})) {
          Object.defineProperty(window.visualViewport, key, {value, configurable: true});
        }
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.locator('.app-shell[data-keyboard]').waitFor();
      await assertVoiceFits(voice);
      await page.evaluate(() => {
        delete window.visualViewport.height;
        delete window.visualViewport.offsetTop;
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.locator('.app-shell[data-keyboard]').waitFor({state: 'detached'});
    }
    await voice.getByRole('button', {name: '发送给导演'}).click();
    await voice.getByText('导演正在说话', {exact: true}).waitFor();
    assert.equal(voiceReplies, 4);
    await voice.getByRole('button', {name: '挂断', exact: true}).click();
    await voice.waitFor({state: 'hidden'});
    assert.equal(await page.evaluate(() => window.testVoiceTrack.readyState), 'ended');
    await page.goto(origin + '/account');
    await page.getByRole('heading', {name: '我的账号'}).waitFor();
    await page.getByText(user.id, {exact: true}).waitFor();
    await page.getByText('已用 3 / 8 次 · 剩余 5 次', {exact: true}).waitFor();
    await page.getByRole('combobox', {name: '额度工作空间'}).click();
    await page.getByRole('option', {name: viewer.name, exact: true}).click();
    await page.getByText('未开通', {exact: true}).waitFor();
    await page.getByRole('textbox', {name: '显示名称'}).fill('小店主');
    await page.getByRole('button', {name: '保存名称'}).click();
    await page.getByText('名称已保存。').waitFor();
    const profileAdmin = page.getByRole('link', {name: '管理后台', exact: true});
    assert.equal(await profileAdmin.count(), width < 1024 ? 1 : 0);
    if (width < 1024) {
      assert.equal(await profileAdmin.getAttribute('href'), '/admin');
      identity.platform_role = null;
      await page.reload();
      await page.getByRole('heading', {name: '我的账号'}).waitFor();
      assert.equal(await profileAdmin.count(), 0);
      assert.ok(await page.locator('[data-account-admin]').isHidden());
      identity.platform_role = user.platform_role;
    }
    assert.equal(await page.getByRole('button', {name: '商家与商品'}).count(), 0);
    await page.reload();
    await page.getByRole('heading', {name: '我的账号'}).waitFor();
    assert.equal(await page.getByRole('textbox', {name: '显示名称'}).inputValue(), '小店主');
    await page.goto(origin + '/tools/memory');
    await page.getByRole('heading', {name: '商家记忆'}).waitFor();
    await page.getByText('商家档案', {exact: true}).click();
    await page.getByRole('textbox', {name: '店铺名称'}).fill('花间咖啡');
    await page.getByRole('button', {name: '保存档案'}).click();
    await page.getByText('商家档案已保存').waitFor();
    await page.getByText('商品目录', {exact: true}).click();
    await page.getByRole('combobox', {name: '选择商品'}).click();
    await page.getByRole('option', {name: '手冲咖啡', exact: true}).click();
    await page.getByRole('textbox', {name: '商品名称'}).fill('花香手冲');
    await page.getByRole('button', {name: '保存商品'}).click();
    await page.getByText('商品已保存').waitFor();
    await page.reload();
    await page.getByText('商家档案', {exact: true}).click();
    assert.equal(await page.getByRole('textbox', {name: '店铺名称'}).inputValue(), '花间咖啡');
    assert.equal(await page.getByText('历史作品与参考片', {exact: true}).count(), 0);
    await page.goto(origin + '/');
    await assertHeaderFits(page);
    if (width < 1024) {
      await page.setViewportSize({width: 320, height: 568});
      await assertHeaderFits(page);
      const tools = page.getByRole('button', {name: '快捷工具与账号'});
      const dock = page.locator('#floatingBubbleDock');
      assert.equal(await profileAdmin.count(), 0);
      await tools.click();
      await dock.getByRole('link', {name: '我的账号', exact: true}).waitFor();
      assert.equal(await dock.getByRole('link', {name: '管理后台'}).count(), 0);
      await tools.press('Escape');
      await dock.waitFor({state: 'hidden'});
      await tools.click();
      await dock.getByRole('link', {name: '我的账号', exact: true}).click();
      await page.getByRole('heading', {name: '我的账号'}).waitFor();
      await profileAdmin.click();
      await page.waitForURL(origin + '/admin');
      await page.setViewportSize({width, height: 850});
    } else {
      await page.locator('.app-header').getByRole('link', {name: '管理后台'}).waitFor();
      assert.ok(await page.locator('#btnMobileAccount').isHidden());
    }
    await page.goto(origin + '/admin/email');
    await page.getByRole('button', {name: '连接 Outlook', exact: true}).waitFor();
    const smtp = page.locator('section').filter({has: page.getByRole('heading', {name: 'SMTP 配置'})});
    const provider = smtp.getByRole('combobox', {name: 'SMTP 服务商'});
    await provider.click();
    await page.getByRole('option', {name: 'QQ 邮箱', exact: true}).click();
    await smtp.getByRole('combobox', {name: 'SMTP 端口'}).getByText('465 · SSL/TLS').waitFor();
    assert.ok(await smtp.getByLabel('SMTP 用户名').isHidden());
    await smtp.getByLabel('发件地址').fill('fixture@qq.com');
    await smtp.locator('input[name=password]').fill('fixture-qq-authorization');
    await smtp.getByRole('button', {name: '保存', exact: true}).click();
    await page.getByText('SMTP 配置已保存，可以发送测试邮件。').waitFor();
    assert.equal(await smtp.getByLabel('发件地址').inputValue(), 'fixture@qq.com');
    assert.equal(await smtp.locator('input[name=password]').inputValue(), '');
    assert.ok(await page.getByRole('button', {name: '发送测试邮件到当前账号'}).isEnabled());
    await page.goto(origin + '/');
    await page.goto(origin + '/admin/email#code=fixture-code&state=fixture-state');
    await page.getByText('已连接 shop@example.test', {exact: true}).waitFor();
    assert.equal(page.url(), origin + '/admin/email');
    assert.ok(await page.getByRole('button', {name: '发送测试邮件到当前账号'}).isEnabled());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log(width + 'px login recovery, Outlook callback, history and cloud voice passed');
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    headless: true, executablePath: process.env.CHROME_PATH || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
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
