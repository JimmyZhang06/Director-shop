// Build first. Run with Playwright Core and Chromium installed. CHROME_PATH can point to an existing browser.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');

const deployed = process.env.DIRECTOR_VERIFY_ORIGIN;
const origin = deployed || 'https://director-test.invalid';
const projectId = '8d622230-298c-4006-aaa9-88b6c0ee5df0';
const workspace = 'bc322790-ec31-4d70-9a5b-beca9d195c7b';
const existingKey = 'f5d0b75d-ded1-49ed-b6ca-89328b7924e4';
const prompt = '给今天到店的绣球拍一条 15 秒短片';
const question = '这条视频计划做多长？';
const durations = ['15秒', '30秒', '45秒', '60秒'];
const contentTypes = {'.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg'};

function responseFor(key, status) {
  return {
    id: key, kind: 'script', status, instruction: prompt,
    result: status === 'ready' ? {version: 2, message: '新剧本', question: '', options: [],
      segments: [{label: '开场', duration: 4, voiceover: '今天，看看新来的绣球花。'}]} : null,
  };
}

async function check(browser, scenario, width) {
  const page = await browser.newPage({viewport: {width, height: 840}});
  const errors = [];
  const postedKeys = [];
  let reads = 0;
  let clarification;
  let record = scenario === 'refresh' ? responseFor(existingKey, 'generating') : null;
  const project = () => ({id: projectId, workspace_id: workspace, title: '绣球短片', revision: record?.result ? 2 : 1,
    role: 'workspace_owner', preset: 'florist', brief: {}, idea: '', records: [clarification, record].filter(Boolean), storyboard: null});
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route(origin + '/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const send = (json, status = 200) => route.fulfill({json, status});
      if (url.pathname.startsWith('/api/v1/')) {
        if (url.pathname.endsWith('/auth/me')) return send({id: 'tester', email: 'test@example.test'});
        if (url.pathname.endsWith('/workspaces')) return send([{id: workspace, name: '测试空间', role: 'workspace_owner'}]);
        if (url.pathname.endsWith('/products')) return send([]);
        if (url.pathname === '/api/v1/projects/' + projectId + '/creation') {
          reads++;
          if (scenario === 'late' && postedKeys.length) {
            if (reads === 2) return route.abort('failed');
            if (reads === 4) record = responseFor(postedKeys[0], 'generating');
            if (reads === 5) record = responseFor(postedKeys[0], 'ready');
          }
          if (scenario === 'refresh' && reads === 2) record = responseFor(existingKey, 'ready');
          return send(project());
        }
        if (url.pathname === '/api/v1/projects/' + projectId + '/creation/generate') {
          const { request_key, instruction, base_artifact_id } = request.postDataJSON();
          postedKeys.push(request_key);
          if (scenario === 'clarify' && postedKeys.length === 1) {
            clarification = {...responseFor(request_key, 'ready'),
              result: {version: 1, message: '', question, options: durations, segments: []}};
            return send(project());
          }
          if (scenario === 'clarify' && (base_artifact_id !== clarification.id || instruction !== '30秒')) {
            return send({error: {message: '未收到所选时长或原问题'}}, 400);
          }
          if (postedKeys.length === 1 && scenario === 'late') return route.abort('failed');
          if (postedKeys.length === 1 && scenario === 'unknown') return send({error: {message: '服务暂不可用'}}, 503);
          record = responseFor(request_key, scenario === 'failed' && postedKeys.length === 1 ? 'failed' : 'ready');
          return send(project());
        }
        return send({}, 404);
      }
      if (deployed) return route.continue();
      const file = path.join('dist', path.extname(url.pathname) ? url.pathname.slice(1) : 'index.html');
      return route.fulfill({body: await fs.readFile(file), contentType: contentTypes[path.extname(file)] || 'application/octet-stream'});
    });
    await page.goto(origin + '/workbench?mode=cloud&project=' + projectId);
    await page.getByRole('heading', {name: '绣球短片', exact: true}).waitFor();
    if (scenario !== 'refresh') {
      const composer = page.getByRole('textbox', {name: '导演聊天输入'});
      await composer.fill(prompt);
      await composer.press('Enter');
    }
    if (scenario === 'late') {
      const pending = page.getByText('还在确认这次生成的状态，请稍等…', {exact: true});
      const error = page.getByText('连接服务失败，请稍后重试', {exact: true});
      await pending.or(error).first().waitFor();
      assert.equal(await error.count(), 0, 'A lost response must not be displayed as a failed generation');
      assert.equal(await page.locator('.studio-user-note').getByText(prompt, {exact: true}).count(), 1);
    } else if (scenario === 'unknown') {
      await page.getByText('暂时无法确认结果。', {exact: false}).waitFor({timeout: 26000});
      await page.getByRole('button', {name: '重试原请求'}).click();
    } else if (scenario === 'failed') {
      await page.getByText('剧本生成失败，可以重试。', {exact: true}).waitFor();
      await page.getByRole('button', {name: '重试生成剧本'}).click();
    } else if (scenario === 'clarify') {
      const choices = page.getByRole('group', {name: question});
      await choices.getByRole('button', {name: '30秒'}).waitFor();
      assert.deepEqual(await choices.getByRole('button').allTextContents(), durations);
      assert.equal(await page.getByText('已保存在云端', {exact: true}).count(), 0);
      assert.equal(await page.getByRole('textbox', {name: '导演聊天输入'}).getAttribute('placeholder'),
        '也可以在这里输入你的答案…');
      const buttons = await choices.getByRole('button').all();
      const boxes = await Promise.all(buttons.map(choice => choice.boundingBox()));
      assert.ok(boxes.every(box => box.x >= 0 && box.x + box.width <= width && box.height >= 44));
      for (const [index, box] of boxes.slice(1).entries()) {
        const previous = boxes[index];
        assert.ok(box.y - previous.y - previous.height >= 7 || box.x - previous.x - previous.width >= 7);
      }
      await choices.getByRole('button', {name: '30秒'}).click();
    }
    await page.getByRole('heading', {name: '剧本草稿 · v2'}).waitFor({timeout: 14000});
    if (scenario === 'late') {
      assert.equal(postedKeys.length, 1);
      assert.ok(reads >= 5);
    } else if (scenario === 'failed') {
      assert.equal(postedKeys.length, 2);
      assert.notEqual(postedKeys[0], postedKeys[1]);
    } else if (scenario === 'unknown') {
      assert.equal(postedKeys.length, 2);
      assert.equal(postedKeys[0], postedKeys[1]);
    } else if (scenario === 'clarify') {
      assert.equal(postedKeys.length, 2);
      assert.equal(await page.getByRole('group', {name: question}).count(), 0);
      await page.getByText('已保存在云端', {exact: true}).waitFor();
    } else {
      assert.equal(postedKeys.length, 0);
    }
    assert.deepEqual(errors, []);
    console.log(width + 'px ' + scenario + ' passed');
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH || undefined});
  try {
    const cases = [['late', 1366], ['unknown', 390], ['failed', 390], ['refresh', 1366],
      ['clarify', 1366], ['clarify', 320]];
    const selected = cases.filter(([scenario]) => !process.argv[2] || process.argv[2] === scenario);
    assert.ok(selected.length, 'Unknown recovery case');
    const results = await Promise.allSettled(selected.map(([scenario, width]) => check(browser, scenario, width)));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
