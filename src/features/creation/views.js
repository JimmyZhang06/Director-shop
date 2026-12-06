import { ASSETS } from '../../data/assets.js';
import { markdownHtml } from '../../shared/conversation.js';

export const kinds = {script: '剧本', storyboard: '分镜', text: '文字稿'};
export const copyFields = {voiceover: '口播', subtitles: '字幕', title: '发布标题', caption: '发布配文'};
export const briefFields = {subject: '拍摄对象', goal: '创作目标', platform: '发布平台', tone: '语气',
  duration: '目标时长', constraints: '持续遵守的要求'};

export function node(tag, text = '', className = '') {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

export function markdown(text, className = '', inline = false) {
  const element = node(inline ? 'span' : 'div', '', 'director-markdown ' + className);
  element.innerHTML = markdownHtml(text, inline);
  return element;
}

export function button(text, click, primary = false) {
  const control = node('button', text, primary ? 'studio-button studio-primary' : 'studio-button');
  control.type = 'button';
  control.addEventListener('click', click);
  return control;
}

export function link(text, href, primary = false) {
  const anchor = node('a', text, primary ? 'studio-button studio-primary' : 'studio-button');
  anchor.href = href;
  return anchor;
}

export function collection(label, content, className = '') {
  const menu = node('details', '', 'studio-collection ' + className);
  menu.append(node('summary', label), content);
  return menu;
}

export function time(seconds) {
  const value = Math.round(seconds || 0);
  return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
}

export function total(items = []) {
  return Math.round(items.reduce((seconds, item) => seconds + item.duration, 0) * 100) / 100;
}

export function thumbnail(shot, className) {
  const photo = node('img', '', className);
  photo.src = ASSETS[shot.image] || shot.image;
  photo.alt = '示意画面 · ' + (shot.role || shot.shotSize || '镜头');
  photo.loading = 'lazy';
  return photo;
}

export function field(label, value, {rows = 0, max = 240, number = false} = {}) {
  const group = node('label', label, 'studio-field');
  const control = node(rows ? 'textarea' : 'input');
  if (rows) control.rows = rows;
  if (number) {
    control.type = 'number';
    control.min = '0';
    control.max = String(max);
  } else {
    control.maxLength = max;
  }
  control.value = value ?? '';
  group.append(control);
  return {group, control};
}

export function storyboardChanges(before, after) {
  if (!before?.length) return [];
  const base = new Map(before.map((shot, index) => [shot.id, {shot, index}]));
  const currentIds = new Set(after.map(shot => shot.id));
  const changes = [];
  for (const [index, shot] of after.entries()) {
    const original = base.get(shot.id);
    if (!original) changes.push('新增第 ' + (index + 1) + ' 镜');
    else {
      const parts = [];
      if (original.shot.duration !== shot.duration) parts.push(original.shot.duration + ' 秒 → ' + shot.duration + ' 秒');
      if (original.shot.script !== shot.script) parts.push('口播更新');
      if (original.shot.cameraMotion !== shot.cameraMotion) parts.push('运镜更新');
      if (original.shot.prompt !== shot.prompt) parts.push('画面更新');
      if (original.shot.image_prompt !== shot.image_prompt) parts.push('关键帧提示词更新');
      if (original.shot.video_prompt !== shot.video_prompt) parts.push('视频提示词更新');
      if (original.index !== index) parts.push('顺序调整');
      if (parts.length) changes.push('第 ' + (index + 1) + ' 镜 · ' + parts.join('，'));
    }
  }
  for (const [id, {index}] of base) {
    if (!currentIds.has(id)) changes.push('移除原第 ' + (index + 1) + ' 镜');
  }
  if (total(before) !== total(after)) changes.push('总时长 ' + total(before) + ' 秒 → ' + total(after) + ' 秒');
  return changes;
}

export function scriptChanges(before = [], after = []) {
  return after.flatMap((segment, index) => {
    const old = before[index];
    if (!old) return before.length ? ['新增' + (segment.label || '段落')] : [];
    return JSON.stringify(old) !== JSON.stringify(segment) ? [(segment.label || '第 ' + (index + 1) + ' 段') + '有修改'] : [];
  }).concat(before.length > after.length ? ['移除 ' + (before.length - after.length) + ' 个原段落'] : []);
}

export function cardTitle(record, approved, sample) {
  const text = kinds[record.kind] + (approved ? '已确认' : '草稿');
  const version = record.result?.version ?? '';
  return sample ? text + ' · 示例' : text + (version ? ' · v' + version : '');
}

export function sceneTitle(label) {
  const title = label?.trim() || '';
  return title.replace(/^(?:开场|主体[一二三四五六七八九\d]*|中段|延续|收尾|结尾)[：:]\s*/, '') || title;
}

export function artifactCard(record, {open, confirm, canConfirm, approved, sample, changes, compact, expanded}) {
  const result = record.result;
  const card = node('article', '', 'director-reply studio-artifact');
  const viewLabel = {script: '查看完整剧本', storyboard: '查看分镜', text: '查看文字稿'};
  const view = button(compact && expanded ? '收起' + kinds[record.kind] : viewLabel[record.kind], () => open(record));
  view.setAttribute('aria-expanded', String(Boolean(expanded)));
  const top = node('div', '', 'studio-artifact-top');
  if (compact) {
    card.classList.add('studio-work-card');
    card.dataset.kind = record.kind;
    const title = node('div', '', 'studio-work-title');
    title.append(node('h3', kinds[record.kind]), node('span', approved ? '已确认' : '草稿', 'studio-card-state'));
    if (result.mock && !sample) title.append(node('span', 'Mock', 'studio-chip'));
    view.classList.add('studio-card-open');
    top.append(title, view);
  } else {
    top.append(node('h3', cardTitle(record, approved, sample)));
    if (result.mock && !sample) top.append(node('span', 'Mock', 'studio-chip'));
  }
  card.append(top);
  if (record.status === 'stale') card.append(node('p', '基于旧版本生成，可查看和比较。', 'studio-subtle'));
  if (!compact && result.message) card.append(markdown(result.message, 'studio-summary'));
  if (compact && record.kind === 'script') {
    const {segments} = result;
    const opening = segments.find(item => item.voiceover);
    card.append(node('p', total(segments) + ' 秒 · ' + segments.length + ' 段', 'studio-subtle'));
    if (opening) card.append(node('p', opening.voiceover, 'studio-card-excerpt'));
  } else if (compact && record.kind === 'storyboard') {
    card.append(node('p', total(result.shots) + ' 秒 · ' + result.shots.length + ' 镜', 'studio-subtle'));
    const story = result.shots.slice(0, 3).map(shot => sceneTitle(shot.role)).filter(Boolean);
    if (story.length) card.append(node('p', story.join(' → ') + (result.shots.length > story.length ? '…' : ''), 'studio-card-excerpt'));
  } else if (record.kind === 'script') {
    const rows = node('div', '', 'studio-snippets');
    for (const item of result.segments.slice(0, 3)) {
      const line = node('div');
      line.append(node('strong', item.label), markdown(item.voiceover, '', true));
      rows.append(line);
    }
    card.append(node('p', result.segments.length + ' 段 · 约 ' + total(result.segments) + ' 秒', 'studio-subtle'), rows);
  } else if (record.kind === 'storyboard') {
    const strip = node('div', '', 'studio-mini-strip');
    for (const [index, shot] of result.shots.slice(0, 4).entries()) {
      const frame = node('div');
      frame.append(thumbnail(shot), node('span', '第 ' + (index + 1) + ' 镜 · ' + shot.duration + ' 秒'));
      strip.append(frame);
    }
    card.append(node('p', result.shots.length + ' 镜 · ' + total(result.shots) + ' 秒 · ' + (sample ? '示例素材' : '示意画面'), 'studio-subtle'), strip);
  } else {
    card.append(markdown(result.title || result.caption, 'studio-copy-preview'));
  }
  if (compact && changes.length) card.append(node('p', changes[0] + (changes.length > 1 ? '等 ' + changes.length + ' 处改动' : ''), 'studio-subtle'));
  else if (changes.length) {
    const list = node('ul', '', 'studio-changes');
    for (const change of changes.slice(0, 5)) list.append(node('li', change));
    card.append(list);
  }
  if (!compact) {
    const actions = node('div', '', 'studio-actions');
    actions.append(view);
    if (canConfirm) actions.append(button(record.kind === 'script' ? '确认剧本' : changes.length ? '应用修改' : '确认分镜', () => confirm(record), true));
    card.append(actions);
  }
  return card;
}

function editActions(label, cancel) {
  const actions = node('div', '', 'studio-actions');
  const submit = node('button', label, 'studio-button studio-primary');
  submit.type = 'submit';
  actions.append(submit, button('取消编辑', cancel));
  return actions;
}

function bindEdit(form, read, draftChanged, save) {
  form.addEventListener('input', () => draftChanged(read()));
  form.addEventListener('submit', event => {
    event.preventDefault();
    save(read());
  });
}

function labeledMarkdown(label, value) {
  const section = node('div', '', 'studio-labeled-copy');
  section.append(node('strong', label), value ? markdown(value) : node('p', '未填写', 'studio-subtle'));
  return section;
}

export function scriptPanel(record, {editable, save, edit, cancel, draft, draftChanged, confirm, canConfirm, copy, storyboard, refined}) {
  const body = node('section', '', 'studio-detail');
  const actions = node('div', '', 'studio-actions');
  const segments = record.result.segments;
  const form = node('form', '', 'studio-edit-form');
  if (edit) {
    const inputs = (draft?.segments || segments).map((item, index) => {
      const group = node('fieldset', '', 'studio-segment');
      group.append(node('legend', '第 ' + (index + 1) + ' 段'));
      const fields = {label: field('段落名', item.label), duration: field('时长（秒）', item.duration, {number: true, max: 30}),
        voiceover: field('口播原文', item.voiceover, {rows: 3, max: 2000}),
        subtitle: field('屏幕字幕', item.subtitle, {rows: 2, max: 2000}),
        visual: field('拍摄画面', item.visual, {rows: 2, max: 2000})};
      fields.duration.control.min = '2';
      fields.duration.control.required = fields.voiceover.control.required = true;
      group.append(...Object.values(fields).map(({group}) => group));
      form.append(group);
      return fields;
    });
    form.append(editActions('保存剧本修改', cancel));
    bindEdit(form, () => ({segments: inputs.map(fields => ({
      ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.control.value])),
      duration: Number(fields.duration.control.value),
    }))}), draftChanged, save);
    body.append(form);
    return body;
  }
  if (refined) body.classList.add('studio-sheet');
  const head = node('header', '', 'studio-reading-head studio-reading-actions');
  const title = node('div', '', 'studio-reading-head');
  title.append(node('h3', '完整剧本'), node('p', total(segments) + ' 秒 · ' + segments.length + ' 段', 'studio-subtle'));
  head.append(title);
  if (canConfirm) head.append(button('确认剧本', confirm, true));
  else if (storyboard) head.append(button(storyboard.label, storyboard.open, true));
  body.append(head);
  let offset = 0;
  for (const [index, item] of segments.entries()) {
    const segment = node('article', '', 'studio-segment studio-script-beat');
    const heading = node('header', '', 'studio-beat-head');
    heading.append(node('h4', item.label || '第 ' + (index + 1) + ' 段'),
      node('span', time(offset) + '–' + time(offset + item.duration), 'studio-time'));
    segment.append(heading);
    const content = node('div', '', 'studio-beat-content');
    if (item.voiceover) {
      const voice = node('blockquote', '', 'studio-script-voice');
      voice.append(markdown(item.voiceover));
      content.append(voice);
    }
    if (item.visual) content.append(labeledMarkdown('怎么拍', item.visual));
    if (item.subtitle) {
      const subtitles = node('details', '', 'studio-disclosure studio-subtitle');
      subtitles.append(node('summary', '字幕'), markdown(item.subtitle));
      content.append(subtitles);
    }
    segment.append(content);
    offset += item.duration;
    body.append(segment);
  }
  if (editable) actions.append(button('修改剧本', editable));
  actions.append(button('复制口播', () => copy(segments.map(item => item.voiceover).join('\n'))));
  if (canConfirm && storyboard) actions.append(button(storyboard.label, storyboard.open));
  body.append(refined ? collection('剧本工具', actions, 'studio-sheet-tools') : actions);
  return body;
}

export function textPanel(record, {edit, editable, save, cancel, draft, draftChanged, copy, rewrite, showStoryboard, refined}) {
  const body = node('section', '', 'studio-detail');
  const form = node('form', '', 'studio-edit-form');
  const inputs = {};
  if (refined && !edit) body.classList.add('studio-sheet');
  for (const [key, label] of Object.entries(copyFields)) {
    if (edit) {
      const entry = field(label, draft?.text?.[key] ?? record.result[key], {rows: key === 'title' ? 1 : 3, max: key === 'title' ? 240 : 2000});
      inputs[key] = entry.control;
      form.append(entry.group);
    } else {
      const section = node('article', '', 'studio-segment');
      const head = node('div', '', 'studio-artifact-top');
      const actions = node('div', '', 'studio-actions');
      actions.append(button('复制', () => copy(record.result[key])));
      if (rewrite) actions.append(button('请导演改写', () => rewrite(key)));
      head.append(node('h3', label), refined ? collection('编辑与复制', actions, 'studio-inline-tools') : actions);
      section.append(head, markdown(record.result[key]));
      body.append(section);
    }
  }
  if (edit) {
    form.append(editActions('保存文字稿', cancel));
    bindEdit(form, () => ({text: {message: '已保存你的文字修改。',
      ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]))}}), draftChanged, save);
    body.append(form);
  } else {
    const actions = node('div', '', 'studio-actions');
    if (editable) actions.append(button('编辑文字稿', editable));
    actions.append(button('复制整份文字稿', () => copy(Object.entries(copyFields).map(([key, label]) => label + '\n' + record.result[key]).join('\n\n'))));
    if (showStoryboard && !refined) actions.append(button('根据剧本生成分镜', showStoryboard));
    if (refined) {
      const footer = node('div', '', 'studio-sheet-footer');
      footer.append(collection('文字稿工具', actions));
      if (showStoryboard) footer.append(button('根据剧本生成分镜', showStoryboard, true));
      body.append(footer);
    } else body.append(actions);
  }
  return body;
}

export function storyboardPanel(record, {
  sample, canConfirm, confirm, production, changes, onDispose, viewedShot, viewShot, editShot, sourceVersion, refined,
  editPrompts, askDirector, save, cancel, draft, draftChanged, copy, showPrompts, setShowPrompts,
}) {
  const shots = record.result.shots;
  const body = node('section', '', 'studio-detail studio-storyboard');
  if (refined) body.classList.add('studio-film');
  const preview = node('div', '', 'studio-preview');
  const timeline = node('div', '', 'studio-timeline');
  const shotPrompts = node('details', '', 'studio-disclosure studio-shot-resources');
  const prompts = node('div', '', 'studio-shot-prompts');
  shotPrompts.open = Boolean(showPrompts || editShot);
  shotPrompts.append(node('summary', '生成提示词'), prompts);
  shotPrompts.addEventListener('toggle', () => setShowPrompts?.(shotPrompts.open));
  timeline.setAttribute('aria-label', '镜头时间轴');
  timeline.toggleAttribute('data-wrap-shots', shots.length <= 6);
  const actions = node('div', '', 'studio-actions');
  const shotActions = node('div', '', 'studio-film-actions');
  const toolsPanel = node('div', '', 'studio-film-tools-panel');
  const referenceGroup = node('div');
  const tools = collection('镜头工具', toolsPanel, 'studio-film-tools');
  tools.open = Boolean(showPrompts || editShot);
  let current = 0;
  let timer = null;
  let referenceVisible = false;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    play.textContent = '逐镜播放';
  };
  const play = button('逐镜播放', () => {
    if (timer) { stop(); return; }
    referenceVisible = true;
    show(current === shots.length - 1 ? 0 : current);
    play.textContent = '暂停预览';
    advance();
  });
  if (refined) play.classList.add('studio-text-button');
  play.disabled = Boolean(editShot);
  const advance = () => {
    timer = setTimeout(() => {
      if (current + 1 >= shots.length) { stop(); return; }
      show(current + 1);
      advance();
    }, shots[current].duration * 1000);
  };
  let offset = 0;
  const offsets = shots.map(shot => {
    const start = offset;
    offset += shot.duration;
    return start;
  });
  const frames = shots.map((shot, index) => {
    const frame = button('', () => { stop(); show(index); });
    frame.className = 'studio-frame';
    frame.disabled = Boolean(editShot);
    frame.setAttribute('aria-label', '跳到第 ' + (index + 1) + ' 镜');
    frame.append(node('span', refined ? String(index + 1).padStart(2, '0') : '第 ' + (index + 1) + ' 镜'),
      node('strong', sceneTitle(shot.role) || '未命名镜头'));
    timeline.append(frame);
    return frame;
  });
  function show(index) {
    current = index;
    frames.forEach((frame, position) => frame.setAttribute('aria-current', position === index ? 'true' : 'false'));
    const shot = shots[index];
    viewShot(shot.id);
    const summary = node('div', '', 'studio-preview-copy');
    const heading = node('div', '', 'studio-beat-head');
    const range = time(offsets[index]) + '–' + time(offsets[index] + shot.duration);
    heading.append(node('h4', sceneTitle(shot.role) || '第 ' + (index + 1) + ' 镜'));
    if (!refined) heading.append(node('span', range, 'studio-time'));
    summary.append(heading);
    if (shot.prompt) summary.append(labeledMarkdown('怎么拍', shot.prompt));
    if (shot.script) summary.append(labeledMarkdown('口播', shot.script));
    else summary.append(node('p', '无口播', 'studio-ambient'));
    const setup = [shot.shotSize, shot.cameraMotion].filter(Boolean).join(' · ');
    if (setup) summary.append(node('p', setup, 'studio-subtle'));
    const options = node('div', '', 'studio-actions');
    if (askDirector && !editShot) {
      const label = '用对话修改第 ' + (index + 1) + ' 镜';
      const request = button(refined ? '用对话改这一镜' : label, () => askDirector(shot.id));
      if (refined) {
        request.setAttribute('aria-label', label);
        request.classList.add('studio-text-button');
        shotActions.replaceChildren(request);
      } else options.append(request);
    }
    const reference = node('details', '', 'studio-disclosure studio-reference');
    reference.open = referenceVisible;
    reference.addEventListener('toggle', () => {
      if (reference.isConnected) referenceVisible = reference.open;
    });
    reference.append(node('summary', sample ? '查看示例图' : '查看示意图'), thumbnail(shot, 'studio-preview-image'));
    if (refined) {
      const frame = node('figure', '', 'studio-hero-frame');
      const photo = thumbnail(shot, 'studio-hero-image');
      photo.alt = '';
      photo.loading = 'eager';
      const caption = node('figcaption', '', 'studio-hero-caption');
      caption.append(node('span', range, 'studio-hero-time'), node('span', sample ? '示例图' : '示意图', 'studio-hero-source'));
      frame.append(photo, caption);
      preview.replaceChildren(frame, summary);
      referenceGroup.replaceChildren(reference);
    } else preview.replaceChildren(summary, options, reference);
    prompts.replaceChildren();
    if (editShot === shot.id) {
      const form = node('form', '', 'studio-edit-form studio-segment');
      const values = draft?.shot_prompts?.shot_id === shot.id ? draft.shot_prompts : shot;
      const image = field('关键帧提示词', values.image_prompt, {rows: 3, max: 2500});
      const video = field('视频提示词', values.video_prompt, {rows: 3, max: 2500});
      form.append(node('h4', '第 ' + (index + 1) + ' 镜提示词'), image.group, video.group,
        node('p', '留空时沿用拍摄内容。生成视频时还会附上景别、运镜和光线。', 'studio-subtle'),
        editActions('保存提示词草稿', cancel));
      bindEdit(form, () => ({shot_prompts: {shot_id: shot.id, image_prompt: image.control.value,
        video_prompt: video.control.value}}), draftChanged, save);
      prompts.append(form);
      return;
    }
    const imagePrompt = shot.image_prompt || shot.prompt || [shot.role, shot.shotSize, shot.lighting].join(' ');
    const videoPrompt = [shot.video_prompt || shot.prompt, shot.role, shot.shotSize, shot.cameraMotion, shot.lighting].filter(Boolean).join('\n');
    const grid = node('div', '', 'studio-prompt-grid');
    for (const [label, text, custom] of [
      ['关键帧提示词', imagePrompt, shot.image_prompt], ['视频提示词', videoPrompt, shot.video_prompt],
    ]) {
      const section = node('section', '', 'studio-segment');
      const heading = node('div', '', 'studio-artifact-top');
      heading.append(node('h4', label), button('复制' + label, () => copy(text)));
      section.append(heading, node('p', text, 'studio-prompt-text'));
      if (!custom) section.append(node('p', '使用此镜头的默认描述', 'studio-subtle'));
      grid.append(section);
    }
    if (editPrompts) grid.append(button('编辑第 ' + (index + 1) + ' 镜提示词', () => editPrompts(shot.id)));
    prompts.append(grid);
  }
  show(Math.max(0, shots.findIndex(shot => shot.id === (editShot || viewedShot))));
  onDispose(stop);
  actions.append(play);
  const head = node('header', '', 'studio-reading-head studio-reading-actions');
  const intro = node('div', '', 'studio-reading-head');
  const info = [total(shots) + ' 秒', shots.length + ' 镜'];
  if (sourceVersion) info.push('剧本 v' + sourceVersion);
  intro.append(node('h3', '分镜'), node('p', info.join(' · '), 'studio-subtle'));
  head.append(intro);
  if (canConfirm && !editShot) head.append(button(changes.length ? '应用修改' : '确认分镜', confirm, true));
  else if (production && !editShot) head.append(link('进入制作工作台', production, true));
  if (refined) {
    toolsPanel.append(actions, referenceGroup, shotPrompts);
    const footer = node('div', '', 'studio-sheet-footer studio-film-footer');
    footer.append(shotActions, tools);
    body.append(head, timeline, preview, footer);
  } else body.append(head, timeline, preview, shotPrompts, actions);
  if (changes.length) {
    const list = node('ul', '', 'studio-changes');
    for (const change of changes) list.append(node('li', change));
    body.append(list);
  }
  return body;
}
