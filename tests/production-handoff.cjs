const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');

const id = 'cb5e7a72-63fd-477d-8c80-1a10e37609c0';
const workspace = '76333295-58a0-44a3-9182-7db25cd204d6';
const frame = '4ebcd464-725a-4e2c-b2d6-97e590c4a136';
const clip = 'bd051872-c357-4b77-ba35-7ee880db184e';
const clipPath = `/api/v1/workspaces/${workspace}/assets/${clip}/content`;
const instruction = '新品是桂花拿铁，希望路过的人到店试喝。请写一版 12 秒剧本。';
const segments = [
  {label: '浓缩落杯', duration: 5, voiceover: '先看一杯刚做好的拿铁。', visual: '俯拍浓缩落杯。', subtitle: '桂花拿铁'},
  {label: '吧台递杯', duration: 7, voiceover: '路过就进来尝尝。', visual: '侧拍店员递杯。', subtitle: '欢迎试喝'},
];
const shots = segments.map((segment, index) => ({id: 's' + (index + 1), role: segment.label, duration: segment.duration,
  shotSize: '近景', cameraMotion: '温柔定格', transition: '软切', lighting: '窗光', script: segment.voiceover,
  prompt: segment.visual, image_prompt: '浅金色窗光', video_prompt: '跟随咖啡流动', image: 'cafe', altImage: 'cafe'}));
const types = {'.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json'};

async function verify(browser, origin, sampleClip) {
  const project = {id, workspace_id: workspace, title: '桂花拿铁', preset: 'cafe', role: 'workspace_owner',
    director_chat: true, revision: 1, idea: '上新', brief: {}, records: [], storyboard: null,
    confirmed_script_id: null, confirmed_storyboard_id: null, storyboard_needs_confirmation: false};
  const images = [];
  const videos = [];
  const submissions = [];
  let available = false;
  let boardDraft;
  const page = await browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack));
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const pathname = url.pathname;
    const method = request.method();
    const data = request.postDataJSON();
    const reply = (json, status = 200) => route.fulfill({json, status});
    if (pathname === '/api/v1/auth/me') return reply({id: 'reviewer', email: 'review@example.test'});
    if (pathname === '/api/v1/workspaces') return reply([{id: workspace, name: '验收空间', role: project.role}]);
    if (pathname.endsWith('/assets/' + frame + '/content')) {
      return route.fulfill({path: 'public/cases/shiguang/shot-02.jpg', contentType: 'image/jpeg'});
    }
    if (pathname === clipPath) return route.continue();
    if (pathname === '/api/v1/projects/' + id) {
      return reply({...project, turns: [], versions: project.storyboard ? [project.storyboard] : []});
    }
    if (pathname.endsWith('/creation')) return reply(project);
    if (pathname.endsWith('/creation/generate')) {
      assert.equal(data.expected_revision, project.revision);
      const kind = data.kind;
      if (kind === 'script') assert.equal(data.instruction, instruction);
      else assert.equal(data.source_script_id, project.confirmed_script_id);
      const version = ++project.revision;
      const record = {id: data.request_key, kind, status: 'ready', revision: version, instruction: data.instruction,
        source_script_id: data.source_script_id ?? null,
        result: {version, message: kind === 'script' ? '先拍萃取，再拍递杯。' : '先给浓缩特写，再用递杯作结。',
          ...(kind === 'script' ? {segments} : {shots})}};
      if (kind === 'storyboard') boardDraft = record;
      project.records.push(record);
      return reply(project);
    }
    if (pathname.endsWith('/confirm')) {
      assert.equal(data.expected_revision, project.revision);
      const artifact = project.records.find(item => pathname.endsWith(`${item.id}/confirm`));
      const version = ++project.revision;
      if (artifact.kind === 'script') {
        project.confirmed_script_id = artifact.id;
        project.storyboard_needs_confirmation = true;
      } else {
        assert.equal(artifact.id, boardDraft.id);
        assert.equal(data.shots[0].script, '这是我改过的第一镜口播。');
        assert.match(data.request_key, /^[\da-f-]{36}$/);
        project.confirmed_storyboard_id = data.request_key;
        project.storyboard = {number: version, label: '确认编辑后的分镜', shots: data.shots};
        project.records.push({...artifact, id: data.request_key, revision: version,
          result: {version, shots: data.shots, message: '分镜已确认。'}});
        project.storyboard_needs_confirmation = false;
      }
      return reply(project);
    }
    if (pathname.endsWith('/media-availability')) {
      return reply(Object.fromEntries(['image', 'reference_image', 'text_video', 'image_video'].map(mode =>
        [mode, {available, remaining: available ? 3 : 0, reason: available ? '' : '该生成方式尚未配置模型'}])));
    }
    if (pathname.endsWith('/images') || pathname.endsWith('/videos')) {
      const image = pathname.endsWith('/images');
      const jobs = image ? images : videos;
      if (method === 'GET') return reply(jobs);
      assert.ok(available && !project.storyboard_needs_confirmation);
      assert.equal(data.expected_revision, project.revision);
      submissions.push(data);
      const job = {id: `job-${submissions.length}`, version: project.storyboard.number, shot_id: data.shot_id,
        status: 'completed', asset_id: image ? frame : clip, created_at: new Date().toISOString(),
        ...(image ? {review: 'pending'} : {keyframe_asset_id: data.keyframe_asset_id})};
      jobs.unshift(job);
      return reply(job, 202);
    }
    if (pathname.endsWith('/images/job-1/review')) {
      assert.equal(data.review, 'approved');
      images[0].review = data.review;
      return reply(images[0]);
    }
    if (pathname.startsWith('/api/v1/') && method === 'GET') return reply([]);
    if (pathname.startsWith('/api/v1/')) throw new Error(`Unexpected request ${method} ${pathname}`);
    const type = types[path.extname(pathname)];
    const file = type ? pathname.slice(1) : 'index.html';
    return route.fulfill({path: path.join('dist', file), contentType: type || 'text/html'});
  });

  const capture = async name => {
    const directory = process.env.DIRECTOR_VERIFY_SCREENSHOTS;
    if (directory) {
      await fs.mkdir(directory, {recursive: true});
      await page.screenshot({path: path.join(directory, name + '.png'), animations: 'disabled'});
    }
  };
  const editor = page.locator('#stage-editor');
  const production = page.locator('#stage-production');
  const action = page.locator('#chatReadingAction');
  const stageTabs = page.locator('.stage-nav');
  const button = (scope, name) => scope.getByRole('button', {name, exact: true});
  const dialog = page.locator('dialog[open]');
  const submit = () => button(dialog, '提交生成');
  async function queue() {
    await dialog.getByRole('checkbox').check();
    await submit().click();
  }

  await page.goto(`${origin}/workbench?project=${id}`);
  await page.locator('#chatInput').fill(instruction);
  await page.locator('#btnSendChat').click();
  await page.locator('.reading-delivery-link').click();
  await button(action, '确认剧本').click();
  await button(action, '生成分镜').click();
  await action.getByRole('link', {name: '进入改分镜', exact: true}).click();
  await page.waitForURL(`**&stage=editor&draft=${boardDraft.id}`);
  await button(editor, '确认分镜').waitFor();
  await capture('01-改分镜草稿');
  await button(editor, '参数').click();
  await editor.locator('#editorPanes[data-active-pane="2"]').waitFor();
  await editor.locator('#fieldScript').fill('这是我改过的第一镜口播。');
  assert.equal(await editor.locator('#editorPreviewScript').textContent(), '这是我改过的第一镜口播。');
  await button(editor, '确认分镜').click();
  await button(editor, '看成片').waitFor();
  assert.equal(new URL(page.url()).searchParams.has('draft'), false);
  const keyframes = button(editor, '镜头关键帧');
  if (await editor.locator('#editorPanes').getAttribute('data-active-pane') === '2') {
    await button(editor.locator('.editor-parameters'), '返回预览').click();
  }
  await keyframes.click();
  await dialog.getByText('该生成方式尚未配置模型').waitFor();
  assert.equal(await submit().isDisabled(), true);
  await capture('02-生成能力未开通');
  await button(dialog, '关闭').click();
  available = true;
  await keyframes.click();
  await queue();
  await button(dialog, '采用此图').waitFor();
  assert.equal(submissions[0].shot_id, 's1');
  await button(dialog, '关闭').click();

  await button(editor, '看成片').click();
  const openVideos = production.locator('#btnStartOrApprove');
  await openVideos.click();
  await dialog.locator('[name=mode]').selectOption('image_video');
  await dialog.getByText(/采用这一镜的关键帧后再试/).waitFor();
  assert.equal(await submit().isDisabled(), true);
  await button(dialog, '关闭').click();
  await production.locator('#btnBackToEdit').click();
  await keyframes.click();
  await button(dialog, '采用此图').click();
  await dialog.getByText(/已通过/).waitFor();
  await capture('03-逐镜关键帧');
  await button(dialog, '关闭').click();

  await button(editor, '看成片').click();
  await openVideos.click();
  await dialog.locator('[data-frame-preview]').waitFor();
  assert.equal(await dialog.locator('[data-reference]').isVisible(), false);
  assert.equal(await dialog.locator('[name=keyframe]').inputValue(), frame);
  assert.equal(await dialog.locator('[name=ratio]').isDisabled(), true);
  await capture('04-图生视频');
  await queue();
  await dialog.locator('[data-id=job-2] video').waitFor();
  assert.equal(submissions[1].keyframe_asset_id, frame);
  assert.equal(submissions[1].aspect_ratio, '9:16');
  await dialog.locator('select[name=shot]').selectOption('s2');
  assert.equal(await dialog.locator('[name=mode]').inputValue(), 'text_video');
  assert.equal(await dialog.locator('[name=duration]').inputValue(), '7');
  await dialog.locator('[name=ratio]').selectOption('16:9');
  await queue();
  await dialog.locator('[data-id=job-3] video').waitFor();
  assert.equal(submissions[2].keyframe_asset_id, null);
  assert.equal(submissions[2].aspect_ratio, '16:9');
  assert.equal(submissions[2].shot_id, 's2');
  await button(dialog, '关闭').click();

  const firstShot = production.locator('[data-prod-jump=s1]');
  await button(firstShot, '播放单镜').click();
  await dialog.locator('video').waitFor();
  await page.waitForFunction(() => document.querySelector('dialog[open] video')?.currentTime > 0);
  await button(dialog, '关闭').click();
  const [clipDownload] = await Promise.all([page.waitForEvent('download'), firstShot.getByRole('link', {name: '下载单镜'}).click()]);
  assert.deepEqual(await fs.readFile(await clipDownload.path()), sampleClip);
  await capture('05-单镜视频列表');
  const [download] = await Promise.all([page.waitForEvent('download'), button(production, '导出脚本包').click()]);
  assert.match(download.suggestedFilename(), /\.json$/);

  project.storyboard_needs_confirmation = true;
  project.confirmed_script_id = 'e2961217-fd7c-4e17-98b9-3d9426fe56dd';
  project.revision += 1;
  await page.reload();
  await page.locator('#stage-chat').waitFor();
  await page.waitForURL('**&mode=cloud');
  await button(stageTabs, '看成片').click();
  assert.equal(await production.isVisible(), false);
  assert.equal(submissions.length, 3);
  assert.deepEqual(errors, []);
  console.log('Production handoff passed: edited confirmation, availability, image approval, both video modes, results and stale storyboard guard.');
}

(async () => {
  const sampleClip = await fs.readFile('public/cases/shiguang/shot-02.mp4');
  const server = http.createServer((request, response) => {
    if (request.url === clipPath) response.writeHead(200, {'Content-Type': 'video/mp4', 'Content-Length': sampleClip.length}).end(sampleClip);
    else response.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  let browser;
  try {
    browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH || undefined});
    await verify(browser, `http://127.0.0.1:${server.address().port}`, sampleClip);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
