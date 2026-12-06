import { button, field, markdown, node, sceneTitle, time, total } from './views.js';

const quietly = control => {
  control.classList.add('reading-link');
  return control;
};

function disclosure(title) {
  const panel = node('details', '', 'reading-notes');
  panel.append(node('summary', title));
  return panel;
}

function shortDescription(text) {
  const description = text?.trim();
  if (!description) return '';
  const first = description.split(/[。；;]/, 1)[0];
  if (first.length <= 56) return first;
  return first.slice(0, 56).replace(/[，、\s]+$/, '') + '…';
}

export function scriptEdits(record, index, replacement) {
  return {segment_index: index, segments: record.result.segments.map((segment, position) => position === index ? replacement : segment)};
}

export function scriptDelivery(record, {title, status, open}) {
  const entry = node('article', '', 'director-reply reading-delivery');
  if (record.result.message) entry.append(markdown(record.result.message));
  const link = button(`${title} · 剧本`, open);
  link.className = 'reading-delivery-link';
  link.append(node('span', `约 ${total(record.result.segments)} 秒 · ${record.result.segments.length} 段 · ${status}`, 'reading-meta'));
  entry.append(link);
  return entry;
}

function segmentEditor(segment, options) {
  const {draftChanged, save, cancel, talk} = options;
  const form = node('form', '', 'reading-segment-form');
  const label = field('段落名称', segment.label);
  const voiceover = field('口播原文', segment.voiceover, {rows: 3, max: 2000});
  const duration = field('时长（秒）', segment.duration, {number: true, max: 30});
  duration.control.min = '2';
  duration.control.required = true;
  const visual = field('完整拍法', segment.visual, {rows: 2, max: 2000});
  const subtitle = field('屏幕字幕', segment.subtitle, {rows: 2, max: 2000});
  const read = () => ({label: label.control.value, voiceover: voiceover.control.value, duration: Number(duration.control.value),
    visual: visual.control.value, subtitle: subtitle.control.value});
  const actions = node('div', '', 'reading-tools');
  if (talk) actions.append(quietly(button('请导演改', talk)));
  actions.append(quietly(button('取消编辑', cancel)));
  const fields = disclosure('段名、时长和字幕');
  fields.append(label.group, duration.group, visual.group, subtitle.group);
  duration.control.addEventListener('invalid', () => { fields.open = true; });
  form.append(voiceover.group, fields, actions);
  form.addEventListener('input', () => draftChanged(read()));
  form.addEventListener('submit', event => { event.preventDefault(); save(read()); });
  return form;
}

export function readScript(record, options) {
  const {title, approved, current, canConfirm, confirm, openCurrent, storyboard, copy, editIndex, visibleIndex, edit, talk,
    suggestion, reply, apply, dismiss, undo, onNotes, draft, draftChanged, save, cancel} = options;
  const {segments, version} = record.result;
  const body = node('section', '', 'reading-page reading-script');
  const header = node('header', '', 'reading-heading');
  const status = approved ? '剧本已确认' : current ? '剧本草稿' : '历史剧本';
  header.append(node('h2', title), node('p', `${status} · 约 ${total(segments)} 秒 · ${segments.length} 段`, 'reading-meta'));
  body.append(header);
  const menu = disclosure('更多');
  menu.classList.add('reading-more');
  menu.append(node('p', `剧本 v${version ?? '—'}`, 'reading-meta'),
    quietly(button('复制全文', () => copy(segments.map(segment => segment.voiceover).filter(Boolean).join('\n')))));
  if (openCurrent) menu.append(quietly(button('查看当前稿', openCurrent)));
  if (options.showVersions) menu.append(quietly(button('版本记录', options.showVersions)));
  let offset = 0;
  let action;
  for (const [index, item] of segments.entries()) {
    const end = offset + item.duration;
    const section = node('article', '', 'reading-beat');
    section.dataset.scriptSegment = String(index);
    const heading = node('header', '', 'reading-beat-heading');
    heading.append(node('h3', item.label || `第 ${index + 1} 段`), node('span', `${time(offset)}–${time(end)}`, 'reading-time'));
    section.append(heading);
    offset = end;
    if (index === editIndex) {
      const form = segmentEditor(draft?.segments?.[index] || item, {
        save: segment => save(scriptEdits(record, index, segment)),
        draftChanged: segment => draftChanged(scriptEdits(record, index, segment)), cancel,
        talk: talk && (() => talk(index)),
      });
      form.id = 'reading-segment-editor';
      section.append(form);
      action = node('button', '保存这段', 'reading-primary');
      action.type = 'submit';
      action.setAttribute('form', form.id);
      action.disabled = Boolean(options.busy);
    } else {
      if (item.voiceover) {
        const voice = node('blockquote', '', 'reading-voice');
        voice.append(markdown(item.voiceover));
        section.append(voice);
      } else section.append(node('p', '无口播', 'reading-meta'));
      if (item.visual) section.append(node('p', shortDescription(item.visual), 'reading-direction'));
      const notes = disclosure('拍摄备注');
      notes.open = index === visibleIndex || suggestion?.index === index;
      notes.addEventListener('toggle', () => { if (notes.isConnected) onNotes(index, notes.open); });
      if (item.visual) notes.append(markdown(item.visual));
      if (item.subtitle) notes.append(node('p', '字幕', 'reading-meta'), markdown(item.subtitle));
      if (!item.visual && !item.subtitle) notes.append(node('p', '这一段还没有拍摄备注。', 'reading-meta'));
      const links = node('div', '', 'reading-tools');
      if (edit) links.append(quietly(button('改这一段', () => edit(index))));
      if (talk) links.append(quietly(button('请导演改', () => talk(index))));
      if (item.voiceover) links.append(quietly(button('复制这段', () => copy(item.voiceover))));
      notes.append(links);
      section.append(notes);
    }
    if (reply?.index === index && reply.message) {
      const response = node('aside', '', 'reading-comparison');
      response.append(node('h4', '导演'), markdown(reply.message));
      section.append(response);
    }
    if (suggestion?.index === index) {
      const comparison = node('aside', '', 'reading-comparison');
      comparison.append(node('h4', '导演建议'));
      for (const [key, label] of [['voiceover', '口播'], ['visual', '拍法'], ['subtitle', '字幕'], ['duration', '时长'], ['label', '标题']]) {
        if (item[key] === suggestion.segment[key]) continue;
        const suffix = key === 'duration' ? ' 秒' : '';
        comparison.append(node('p', `${label}原稿 · ${item[key] || '空'}${suffix}`, 'reading-meta'),
          node('p', `${label}建议 · ${suggestion.segment[key] || '空'}${suffix}`));
      }
      comparison.append(quietly(button('收起建议', dismiss)));
      section.append(comparison);
      if (editIndex === null && apply) action = button('应用这句', () => apply(scriptEdits(record, index, suggestion.segment)));
    }
    if (undo?.index === index) {
      const updated = node('div', '', 'reading-tools');
      updated.append(node('span', '这段已更新', 'reading-meta'), quietly(button('撤销这段修改', undo.run)));
      section.append(updated);
    }
    body.append(section);
  }
  if (!action && canConfirm) action = button('确认剧本', confirm);
  if (!action && !current && openCurrent) action = button('查看当前稿', openCurrent);
  if (!action && approved && storyboard) action = button(storyboard.label, storyboard.open);
  return {body, menu, action};
}

export function readBoard(record, options) {
  const {title, approved, canConfirm, confirm, production, detail, viewedShot, onView, share, renderShotMedia} = options;
  const {shots} = record.result;
  const body = node('section', '', 'reading-page reading-board');
  const header = node('header', '', 'reading-heading');
  header.append(node('h2', title), node('p', `分镜${approved ? '已确认' : '草稿'} · ${total(shots)} 秒 · ${shots.length} 镜`, 'reading-meta'));
  body.append(header);
  let offset = 0;
  const list = node('ol', '', 'reading-shot-list');
  const entries = [];
  for (const [index, shot] of shots.entries()) {
    const row = node('li', '', 'reading-shot');
    row.dataset.readingShot = shot.id;
    const panel = node('details');
    const summary = node('summary');
    const clock = node('span', `${time(offset)}–${time(offset + shot.duration)}`, 'reading-time');
    const text = node('span', '', 'reading-shot-text');
    const shotTitle = sceneTitle(shot.role) || `第 ${index + 1} 镜`;
    const ambient = !shot.script && /(?:只保留|只留|仅保留)([^，。；]{0,28}(?:现场声|环境声))/.exec(shot.prompt || '');
    text.append(node('strong', shotTitle));
    if (shot.prompt) text.append(node('span', shortDescription(shot.prompt), 'reading-direction'));
    if (ambient) text.append(node('span', '现场声', 'reading-time'));
    summary.append(clock, text);
    const content = node('div', '', 'reading-shot-detail');
    panel.append(summary, content);
    row.append(panel);
    list.append(row);
    panel.open = shot.id === viewedShot;
    entries.push({panel, summary, shotTitle});
    offset += shot.duration;
    const fill = () => {
      if (content.childElementCount) return;
      if (shot.prompt) content.append(markdown(shot.prompt));
      if (shot.script) content.append(node('p', '口播', 'reading-meta'), markdown(shot.script));
      else content.append(node('p', ambient ? `现场声 · ${ambient[1].replace(/的?(?:现场声|环境声)$/, '')}` : '无口播', 'reading-meta'));
      const camera = [shot.shotSize, shot.cameraMotion].filter(Boolean).join(' · ');
      if (camera) content.append(node('p', camera, 'reading-meta'));
      if (renderShotMedia) content.append(renderShotMedia(shot, index));
      if (options.askDirector || options.editPrompts || share) {
        const tools = disclosure('镜头工具');
        if (options.askDirector) tools.append(quietly(button('请导演改这一镜', () => options.askDirector(shot.id))));
        if (options.editPrompts) tools.append(quietly(button('编辑提示词', () => options.editPrompts(shot.id))));
        if (share) tools.append(quietly(button('复制此镜链接', () => share(shot.id))));
        content.append(tools);
      }
    };
    if (panel.open) fill();
    panel.addEventListener('toggle', () => {
      if (!panel.isConnected) return;
      if (!panel.open) {
        content.querySelector('video')?.pause();
        return;
      }
      entries.forEach(other => { if (other.panel !== panel) other.panel.open = false; });
      onView(shot.id);
      fill();
    });
  }
  body.append(list);
  const menu = disclosure('更多');
  menu.classList.add('reading-more');
  const directory = disclosure('镜头目录');
  for (const [index, {panel, summary, shotTitle}] of entries.entries()) {
    directory.append(quietly(button(`${index + 1} · ${shotTitle}`, () => {
      menu.open = directory.open = false;
      panel.open = true;
      summary.scrollIntoView({block: 'start'});
      summary.focus({preventScroll: true});
    })));
  }
  menu.append(directory);
  if (detail) menu.append(quietly(button('逐镜预览与提示词', detail)));
  const action = canConfirm && !approved ? button('确认分镜', confirm) :
    production ? node('a', '去制作', 'reading-primary') : null;
  if (production && action?.tagName === 'A') action.href = production;
  return {body, menu, action};
}
