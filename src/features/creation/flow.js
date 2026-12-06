import { state } from '../../app/state.js';
import { currentRoute, goToStage, updateRoute, workbenchUrl } from '../../app/router.js';
import { creation } from '../../services/project-api.js';
import { thinkingIndicator } from '../../shared/conversation.js';
import { showToast } from '../../shared/dom.js';
import { archiveCard } from '../cases/shiguang.js';
import { canRebaseSegment, checkReceipt, draftKey, latest, revisionKey, saveRevisionDraft, setTarget } from './artifacts.js';
import { confirm, copyExampleProject, creators, generate, revise, saveBrief, sendCreationMessage, writers } from './operations.js';
import { readBoard, readScript, scriptDelivery, scriptEdits } from './reading.js';
import { historyItems, progressLabel } from './history.js';
import {
  artifactCard, briefFields, button, collection, copyFields, field, kinds, link, markdown, node, scriptChanges,
  scriptPanel, storyboardChanges, storyboardPanel, textPanel,
} from './views.js';
import './flow.css';

let disposePreview = () => {};
let view;
export function stopCreationView() {
  disposePreview();
  disposePreview = () => {};
  if (view) view.threadState = undefined;
}

function showBrief(flow, renderAll, editable, idle) {
  const brief = node('section', '', 'studio-brief');
  const heading = node('div', '', 'studio-brief-heading');
  heading.append(node('h2', '项目简报', 'font-serif'));
  brief.append(heading);
  const project = flow.project;
  if (!editable || !flow.showBrief) {
    if (editable) {
      const edit = button('编辑简报', () => {
        flow.showBrief = true;
        flow.briefSaved = false;
        renderAll();
        document.getElementById('studio-brief-title')?.focus();
      });
      edit.id = 'studio-edit-brief';
      edit.disabled = !idle;
      heading.append(edit);
    }
    const summary = node('dl', '', 'studio-brief-grid studio-brief-summary');
    for (const [key, label] of Object.entries(briefFields)) {
      const value = project.brief?.[key];
      if (!value) continue;
      const item = node('div', '', key === 'constraints' ? 'studio-brief-wide' : '');
      item.append(node('dt', label), node('dd', key === 'duration' ? value + ' 秒' : value));
      summary.append(item);
    }
    brief.append(summary.childElementCount ? summary : node('p', '尚未填写简报', 'studio-subtle'));
    if (flow.briefSaved) {
      const notice = node('p', '简报已保存', 'studio-status');
      notice.setAttribute('role', 'status');
      brief.append(notice);
    }
    if (project.director_chat && summary.childElementCount) {
      const folded = node('details', '', 'studio-brief studio-disclosure');
      folded.open = Boolean(flow.briefExpanded || flow.briefSaved);
      folded.append(node('summary', '项目简报'));
      heading.querySelector('h2').remove();
      folded.append(...brief.children);
      folded.addEventListener('toggle', () => { flow.briefExpanded = folded.open; });
      return folded;
    }
    return brief;
  }
  const form = node('form', '', 'studio-brief-grid studio-brief-form');
  const draft = flow.briefDraft ?? project;
  const title = field('项目名称', draft.title, {max: 120});
  title.control.id = 'studio-brief-title';
  title.control.required = true;
  title.control.disabled = !idle;
  const fields = Object.entries(briefFields).map(([key, label]) => {
    const value = field(key === 'duration' ? '目标时长（秒）' : label, draft.brief?.[key],
      {number: key === 'duration', max: key === 'duration' ? 120 : key === 'constraints' ? 2000 : 240, rows: key === 'constraints' ? 2 : 0});
    value.control.disabled = !idle;
    if (key === 'constraints') value.group.classList.add('studio-brief-wide');
    return [key, value];
  });
  const actions = node('div', '', 'studio-actions studio-brief-wide');
  const save = node('button', '保存简报', 'studio-button studio-primary');
  save.type = 'submit';
  const close = () => {
    flow.showBrief = false;
    flow.briefDraft = null;
    flow.briefError = '';
  };
  const cancel = button('取消编辑简报', () => {
    close();
    renderAll();
    document.getElementById('studio-edit-brief')?.focus();
  });
  save.disabled = cancel.disabled = !idle;
  actions.append(save, cancel);
  form.append(title.group, ...fields.map(([, value]) => value.group), actions);
  if (flow.briefError) {
    const error = node('p', flow.briefError, 'studio-status studio-brief-wide');
    error.setAttribute('role', 'alert');
    form.append(error);
  }
  const read = () => ({title: title.control.value, brief: Object.fromEntries(fields.map(([key, value]) =>
    [key, key === 'duration' ? Number(value.control.value) : value.control.value]))});
  form.addEventListener('input', () => { flow.briefDraft = read(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!idle) return;
    const data = flow.briefDraft = read();
    flow.briefError = '';
    await saveBrief(flow, data, renderAll);
    if (state.creationFlow !== flow) return;
    if (flow.error) {
      flow.briefError = flow.error;
      flow.error = '';
      renderAll();
    } else document.getElementById('studio-edit-brief')?.focus();
  });
  brief.append(form);
  return brief;
}

function editConflict(flow, record, draft, renderAll) {
  const block = node('section', '', 'studio-segment studio-edit-form');
  block.append(node('p', '云端已有更新。下方表单保留了你的修改，可先查看云端内容。'));
  const current = latest(flow, record.kind);
  if (current) {
    const saved = node('details');
    saved.append(node('summary', '查看云端' + kinds[record.kind] + ' v' + current.result.version));
    if (record.kind === 'script') {
      for (const segment of current.result.segments) {
        saved.append(node('p', [segment.label, segment.voiceover, segment.subtitle, segment.visual].filter(Boolean).join(' · ')));
      }
    } else if (record.kind === 'text') {
      for (const [key, label] of Object.entries(copyFields)) saved.append(node('p', label + ' · ' + current.result[key]));
    } else {
      const shot = current.result.shots.find(item => item.id === draft.payload?.shot_prompts?.shot_id);
      if (shot) saved.append(node('p', '关键帧 · ' + (shot.image_prompt || shot.prompt)),
        node('p', '视频 · ' + (shot.video_prompt || shot.prompt)));
    }
    block.append(saved);
  }
  const segmentIndex = draft.payload?.segment_index;
  if (segmentIndex != null && !canRebaseSegment(record, current, segmentIndex)) {
    block.append(node('p', '云端也改动了这一段。你可以从下方表单复制自己的修改，再打开当前稿核对。'));
  } else if (draft.payload && (record.kind !== 'storyboard' || (current && current.source_script_id === record.source_script_id &&
      current.result.shots.some(shot => shot.id === draft.payload.shot_prompts?.shot_id)))) {
    block.append(button('用我的修改另存草稿', () => void revise(flow, record, draft.payload, renderAll, true)));
  }
  return block;
}

export function renderCreationFlow(stream, renderAll) {
  const flow = state.creationFlow;
  const composerTarget = document.getElementById('chatCreationTarget');
  const composer = document.getElementById('chatComposerInput');
  const readingAction = document.getElementById('chatReadingAction');
  const readingNav = document.getElementById('chatReadingNav');
  const chatStage = document.getElementById('stage-chat');
  composerTarget.hidden = !flow;
  if (!flow) {
    composer.hidden = false;
    readingAction.hidden = true;
    readingAction.replaceChildren();
    readingNav.hidden = true;
    readingNav.replaceChildren();
    chatStage.removeAttribute('data-reading-view');
    stopCreationView();
    view = null;
    composerTarget.replaceChildren();
    if (stream.classList.contains('inline-creation')) {
      const input = document.getElementById('chatInput');
      input.placeholder = '今天想拍什么？';
      input.disabled = document.getElementById('btnSendChat').disabled = false;
    }
    stream.classList.remove('inline-creation');
    return;
  }
  const project = flow.project;
  const active = project?.records?.find(item => item.status === 'generating');
  const generation = flow.generation;
  const checking = Boolean(generation?.checkUntil);
  const idle = !flow.busy && !active && !checking;
  const editable = flow.example || writers.has(project?.role);
  const canGenerate = flow.example || creators.has(project?.role);
  const currentScript = latest(flow, 'script');
  const unified = project?.director_chat || flow.archive;
  const stageUrl = stage => workbenchUrl({project: project.id, stage});
  const boardUrl = item => workbenchUrl({project: project.id, stage: 'editor',
    draft: item.id === project.confirmed_storyboard_id ? undefined : item.id});
  const openArtifact = (item, {prompts = false} = {}) => {
    if (unified && !flow.reading) {
      flow.conversationScroll = scroll.scrollTop;
      flow.readingOrigin = item.id;
      flow.reading = true;
    }
    flow.selected = item.id;
    flow.edit = false;
    flow.success = '';
    flow.promptEdit = null;
    flow.readingTalk = false;
    flow.scriptEdit = flow.scriptOpen = null;
    flow.boardAdvanced = prompts;
    if (prompts) (flow.promptVisibility ??= new Map()).set(item.id, true);
    if (item === latest(flow, item.kind)) setTarget(flow, item.kind, item);
    renderAll();
    if (unified) scroll.scrollTop = 0;
    else document.getElementById('inline-creation-detail')?.scrollIntoView({block: 'nearest'});
  };
  const choose = kind => {
    const draft = latest(flow, kind);
    if (draft && !draft.result.question) openArtifact(draft);
    else {
      setTarget(flow, kind, draft);
      if (unified && kind === 'script') void sendCreationMessage('请按刚才的方向写一版剧本。', renderAll);
      else void generate(flow, kind, '', renderAll);
    }
  };
  const copy = async value => {
    try {
      await navigator.clipboard.writeText(value);
      flow.success = '已复制';
    } catch {
      flow.error = '浏览器未允许复制，可以选中文字后复制。';
    }
    if (flow.archive) {
      showToast(flow.error || flow.success);
      flow.error = flow.success = '';
      return;
    }
    renderAll();
  };

  const scroll = document.getElementById('chatScroll');
  const top = scroll.scrollTop;
  if (view?.flow !== flow) {
    stopCreationView();
    view = {flow, thread: node('div', '', 'studio-thread space-y-5'), status: node('div', '', 'studio-feedback space-y-5')};
    stream.classList.add('inline-creation');
    stream.replaceChildren(view.thread, view.status);
  }
  const threadState = JSON.stringify([
    idle, flow.selected, flow.edit, flow.promptEdit, flow.showBrief, flow.briefSaved, flow.briefError,
    flow.productIds, flow.products, flow.olderRecords?.length, flow.historyLoading, flow.reading,
    flow.readingTalk, flow.scriptEdit, flow.scriptOpen, flow.dismissedSuggestion, flow.boardAdvanced, flow.showVersions,
  ]);
  if (view.project !== project || view.threadState !== threadState) {
    view.project = project;
    view.threadState = threadState;
    disposePreview();
    disposePreview = () => {};
    view.thread.replaceChildren();
    view.readingAction = view.readingMenu = null;
    const intro = node('header', '', 'studio-intro');
    if (unified) intro.classList.add('studio-project-head');
    const introTop = node('div', '', 'studio-intro-top');
    introTop.append(node('h1', project?.title || '今天想拍什么？', 'font-serif'));
    const actions = node('div', '', 'studio-actions');
    actions.append(link('历史记录', '/history'));
    for (const [kind, label] of Object.entries({script: '当前剧本', storyboard: unified && !flow.archive ? '当前分镜' : '逐镜提示词', text: '当前文字稿'})) {
      const approvedId = kind === 'script' ? project?.confirmed_script_id : kind === 'storyboard' ? project?.confirmed_storyboard_id : null;
      const artifact = project?.records.find(item => item.id === approvedId) || latest(flow, kind);
      if (artifact && !artifact.result.question) {
        const open = flow.archive && kind === 'storyboard' ? () => goToStage('editor') : () => openArtifact(artifact);
        actions.append(button(label, open));
      }
    }
    if (flow.archive) {
      actions.append(button('看成片', () => goToStage('production')));
    } else if (project && !flow.example && !flow.reading) {
      const board = latest(flow, 'storyboard');
      if (board?.result.shots?.length) actions.append(link('进入改分镜', boardUrl(board)));
      else if (project.storyboard && !project.storyboard_needs_confirmation) actions.append(link('编辑分镜', stageUrl('editor')));
    }
    if (unified && project.confirmed_script_id && latest(flow, 'storyboard') && !latest(flow, 'text') && canGenerate) {
      const words = button('整理文字稿', () => choose('text'));
      words.disabled = !idle;
      actions.append(words);
    }
    if (flow.example) {
      actions.append(link('开始正式创作', '/workbench?mode=cloud'));
      const copyExample = button('用这个示例新建项目', () => void copyExampleProject(flow, renderAll));
      copyExample.disabled = !idle;
      actions.append(copyExample);
    }
    introTop.append(unified && !flow.archive ? collection('项目操作', actions, 'studio-project-menu') : actions);
    intro.append(introTop);
    if (project?.progress) intro.append(node('p', progressLabel(project.progress, Boolean(latest(flow, 'text'))), 'studio-project-progress'));
    if (!project?.idea && !project?.records?.length) {
      intro.append(node('p', unified ? '说说今天想拍什么，或希望观众看完做什么。' : '告诉导演拍摄对象、主题或目标，先写一版剧本。'));
    }
    view.thread.append(intro);
    if (project) {
      view.thread.append(showBrief(flow, renderAll, editable, idle));
      if (flow.products?.length) {
        const items = node('details', '', 'studio-brief studio-products');
        items.open = Boolean(flow.showProducts);
        items.addEventListener('toggle', () => { flow.showProducts = items.open; });
        items.append(node('summary', '引用商品资料' + (flow.productIds.length ? ' · ' + flow.productIds.length : '')));
        for (const product of flow.products) {
          const label = node('label', product.name, 'studio-product');
          const check = node('input');
          check.type = 'checkbox';
          check.checked = flow.productIds.includes(product.id);
          check.disabled = !idle || (!check.checked && flow.productIds.length >= 4);
          check.addEventListener('change', () => {
            flow.productIds = check.checked ? [...flow.productIds, product.id] : flow.productIds.filter(id => id !== product.id);
            renderAll();
          });
          label.prepend(check);
          items.append(label);
        }
        view.thread.append(items);
      }
      const cursor = flow.historyBefore === undefined ? project.history_before : flow.historyBefore;
      if (cursor) {
        const more = button(flow.historyLoading ? '正在加载…' : '查看更早的对话', async () => {
          flow.historyLoading = true;
          renderAll();
          const before = scroll.scrollHeight - scroll.scrollTop;
          try {
            const older = await creation.history(project.id, cursor);
            if (state.creationFlow !== flow) return;
            flow.olderRecords = [...older.records, ...(flow.olderRecords ?? [])];
            flow.historyBefore = older.history_before;
          } catch (error) {
            flow.error = error.message;
          } finally {
            flow.historyLoading = false;
            if (state.creationFlow === flow) {
              renderAll();
              scroll.scrollTop = Math.max(0, scroll.scrollHeight - before);
            }
          }
        });
        more.disabled = Boolean(flow.historyLoading);
        view.thread.append(more);
      }
      const history = unified ? historyItems(flow) : (project.records ?? []).map(item => ({item, instruction: item.instruction, attempts: []}));
      if (project.idea && !cursor && (unified ? history[0]?.instruction !== project.idea : true)) {
        view.thread.append(node('p', project.idea, 'studio-user-note'));
      }
      const selected = project.records.find(item => item.id === flow.selected);
      if (selected?.pinned && !history.some(entry => entry.item.id === selected.id)) {
        history.unshift({item: selected, attempts: [], instruction: ''});
      }
      for (const [index, {item, instruction, attempts}] of history.entries()) {
        if (instruction && (unified || index > 0 || instruction !== project.idea)) {
          const message = node('p', instruction, 'studio-user-note');
          if (item.channel === 'voice') message.prepend(node('span', '语音 · ', 'studio-subtle'));
          view.thread.append(message);
        }
        if (flow.archive && (item.kind === 'storyboard' || item.kind === 'archive')) {
          view.thread.append(archiveCard(item));
          continue;
        }
        if (item.status === 'generating') {
          if (attempts.length) view.thread.append(node('p', '正在重新处理这次请求…', 'studio-status'));
          continue;
        }
        if (!item.result) {
          const title = item.mode === 'director' ? '这次对话' : kinds[item.kind] + '生成';
          const message = item.status === 'stale' ? '项目在处理期间有更新，请查看当前版本。' :
            item.status === 'expired' ? title + '已超时，可以重试。' : title + '失败，可以重试。';
          const failure = node('div', '', 'director-reply studio-question');
          failure.append(node('p', message, 'studio-status'));
          if (item.status !== 'stale' && item === history.at(-1)?.item && idle && canGenerate) {
            const retry = node('div', '', 'studio-actions');
            retry.append(button('重试生成' + kinds[item.kind], () => {
              const payload = {kind: item.requested_kind ?? item.kind, instruction: item.instruction, expected_revision: project.revision,
                request_key: crypto.randomUUID(), product_ids: item.product_ids || []};
              if (unified) Object.assign(payload, {defer: true, retry_of: item.id});
              if (item.mode) Object.assign(payload, {mode: item.mode, channel: item.channel ?? 'text'});
              for (const key of ['field', 'base_artifact_id', 'source_script_id', 'shot_id', 'segment_index']) {
                if (item[key] != null) payload[key] = item[key];
              }
              void generate(flow, payload.kind, item.instruction, renderAll, payload);
            }));
            failure.append(retry);
          }
          view.thread.append(failure);
          continue;
        }
        if (item.kind === 'conversation') {
          const response = node('article', '', 'director-reply studio-question');
          response.append(markdown(item.result.message));
          const artifact = [...project.records, ...(flow.olderRecords ?? [])].find(record => record.id === item.result.artifact_id);
          if (artifact?.kind === 'storyboard' && artifact === latest(flow, 'storyboard') && !flow.example && !flow.archive) {
            response.append(link('进入改分镜', boardUrl(artifact)));
          } else if (artifact) response.append(button('打开成果', () => openArtifact(artifact)));
          const suggestion = item.result.script_suggestion;
          const base = suggestion && project.records.find(record => record.id === suggestion.artifact_id);
          if (base) response.append(button('查看本段建议', () => {
            openArtifact(base);
            flow.scriptOpen = suggestion.index;
            flow.dismissedSuggestion = null;
            renderAll();
          }));
          if (item.result.offer_script && item === history.at(-1)?.item && idle && canGenerate) {
            response.append(button('写一版剧本', () => {
              setTarget(flow, 'script', null);
              void sendCreationMessage('请按刚才的方向写一版剧本。', renderAll);
            }));
          }
          if (item.result.stage) response.append(link(item.result.stage === 'editor' ? '打开分镜' : '看成片', stageUrl(item.result.stage)));
          view.thread.append(response);
          continue;
        }
        if (item.result.question) {
          const question = node('div', '', 'director-reply studio-question');
          const prompt = markdown(item.result.question);
          question.append(prompt);
          if (item === currentScript && canGenerate && item.result.options?.length) {
            prompt.id = 'studio-question-' + item.id;
            const options = node('div', '', 'studio-actions studio-question-options');
            options.setAttribute('role', 'group');
            options.setAttribute('aria-labelledby', prompt.id);
            for (const option of item.result.options) {
              const control = button(option, () => {
                setTarget(flow, 'script', item);
                void generate(flow, 'script', option, renderAll);
              });
              control.disabled = !idle;
              options.append(control);
            }
            question.append(options);
          }
          view.thread.append(question);
          continue;
        }
        const approved = item.id === project.confirmed_script_id || item.id === project.confirmed_storyboard_id;
        const allowed = editable && idle && !approved && item.status === 'ready' &&
          (item.kind === 'script' || (item.kind === 'storyboard' && item.source_script_id === project.confirmed_script_id));
        const previous = history.slice(0, index).map(entry => entry.item).findLast(record => record.kind === item.kind &&
          record.status === 'ready' && record.source_script_id === item.source_script_id);
        const changes = item.kind === 'script' ? scriptChanges(previous?.result.segments, item.result.segments) :
          item.kind === 'storyboard' ? storyboardChanges(previous?.result.shots, item.result.shots) : [];
        const confirmItem = () => void confirm(flow, item, renderAll);
        const card = unified && item.kind === 'script' ? scriptDelivery(item, {title: project.title,
          status: approved ? '已确认' : item === currentScript ? '草稿' : '历史稿', open: () => openArtifact(item)}) :
          artifactCard(item, {sample: flow.example, compact: unified, changes, approved, canConfirm: allowed, expanded: flow.selected === item.id,
          confirm: confirmItem, open: () => {
            if (flow.selected !== item.id) openArtifact(item);
            else {
              flow.selected = flow.promptEdit = null;
              flow.edit = false;
              renderAll();
            }
          }});
        card.dataset.artifact = item.id;
        if (unified && !approved && item !== latest(flow, item.kind) && flow.selected !== item.id) {
          const older = node('details', '', 'studio-prior-artifact');
          older.append(node('summary', kinds[item.kind] + '历史版本 · v' + item.result.version), card);
          view.thread.append(older);
        } else view.thread.append(card);
        if (attempts.length) {
          const earlier = node('details', '', 'studio-prior-artifact');
          earlier.append(node('summary', '这次生成有 ' + attempts.length + ' 次较早的尝试'));
          for (const attempt of attempts) earlier.append(node('p', attempt.status === 'expired' ? '等待超时' : '生成失败', 'studio-subtle'));
          view.thread.append(earlier);
        }
        if (flow.selected !== item.id) continue;
        const current = item === latest(flow, item.kind);
        const segmentEdit = item.kind === 'script' ? flow.scriptEdit : null;
        const editing = flow.edit || Boolean(flow.promptEdit) || segmentEdit != null;
        const draftId = revisionKey(item, {shot_prompts: flow.promptEdit ? {shot_id: flow.promptEdit} : null, segment_index: segmentEdit});
        const savedDraft = flow.revisionDrafts.get(draftId);
        const draftChanged = payload => {
          const existing = flow.revisionDrafts.get(draftId) || {revision: project.revision};
          saveRevisionDraft(flow, draftId, {...existing, payload});
        };
        const settings = {edit: flow.edit, refined: unified, editable: editable && idle && item.status === 'ready' ? () => {
          if (!flow.revisionDrafts.has(item.id)) saveRevisionDraft(flow, item.id, {revision: project.revision});
          flow.edit = true;
          renderAll();
        } : null, cancel: () => {
          saveRevisionDraft(flow, draftId, null);
          flow.edit = false;
          flow.promptEdit = null;
          flow.scriptEdit = null;
          renderAll();
        }, draft: savedDraft?.payload, draftChanged,
        save: payload => void revise(flow, item, payload, renderAll), confirm: confirmItem, canConfirm: allowed, copy};
        const detail = node('div', '', 'director-reply studio-inline-detail');
        detail.id = 'inline-creation-detail';
        if (unified) detail.classList.add('studio-reading-section');
        const sourceScript = project.records.find(saved => saved.id === item.source_script_id);
        if (sourceScript?.result?.version && item.kind !== 'storyboard') detail.append(node('p', '来自剧本 v' + sourceScript.result.version, 'studio-subtle'));
        if (!current && !editing) detail.append(node('p', '正在查看历史版本。', 'studio-subtle'));
        if (editing && savedDraft && savedDraft.revision !== project.revision) {
          detail.append(editConflict(flow, item, savedDraft, renderAll));
        }
        if (item.kind === 'script') {
          const board = history.map(entry => entry.item).filter(entry => entry.kind === 'storyboard' && entry.source_script_id === item.id && entry.status === 'ready')
            .sort((a, b) => (b.result.version || 0) - (a.result.version || 0))[0];
          const storyboard = board ? {label: unified ? '查看分镜' : '查看逐镜提示词', open: () => openArtifact(board, {prompts: !unified})} :
            approved && idle && canGenerate ? {label: '生成分镜', open: () => choose('storyboard')} : null;
          if (unified && flow.reading) {
            const lastNote = project.records.findLast(record => record.result?.script_suggestion?.artifact_id === item.id ||
              (record.kind === 'conversation' && record.base_artifact_id === item.id && record.segment_index != null));
            const suggestion = lastNote?.id !== flow.dismissedSuggestion ? lastNote?.result?.script_suggestion : null;
            const reply = lastNote?.result && !lastNote.result.script_suggestion ?
              {index: lastNote.segment_index, message: lastNote.result.message} : null;
            const latestScript = currentScript?.result?.segments?.length && currentScript;
            const localUndo = flow.lastScriptChange?.saved === item.id && flow.lastScriptChange;
            const reader = readScript(item, {...settings, title: project.title, approved, current, storyboard, editIndex: segmentEdit,
              visibleIndex: flow.scriptOpen, busy: !idle, canConfirm: allowed && current, reply,
              openCurrent: latestScript && latestScript !== item ? () => openArtifact(latestScript) : null,
              showVersions: () => { flow.showVersions = !flow.showVersions; renderAll(); },
              edit: editable && idle && current ? index => {
                const key = revisionKey(item, {segment_index: index});
                if (!flow.revisionDrafts.has(key)) saveRevisionDraft(flow, key, {revision: project.revision});
                flow.scriptEdit = flow.scriptOpen = index;
                flow.readingTalk = false;
                renderAll();
                document.querySelector('#reading-segment-editor textarea')?.focus({preventScroll: true});
              } : null,
              onNotes: (index, open) => { if (open || flow.scriptOpen === index) flow.scriptOpen = open ? index : null; },
              talk: canGenerate && idle && current ? index => {
                flow.scriptOpen = index;
                flow.readingTalk = true;
                flow.scriptEdit = null;
                setTarget(flow, 'script', item, {segmentIndex: index});
                renderAll();
                document.getElementById('chatInput').focus();
              } : null,
              suggestion, apply: editable && idle && current ? payload => void revise(flow, item, payload, renderAll) : null,
              dismiss: () => { flow.dismissedSuggestion = suggestionRecord.id; renderAll(); },
              undo: localUndo && editable && idle && current ? {index: localUndo.index,
                run: () => void revise(flow, item, scriptEdits(item, localUndo.index, localUndo.before), renderAll)} : null});
            view.readingAction = reader.action;
            view.readingMenu = reader.menu;
            if (flow.showVersions) {
              const versions = node('section', '', 'reading-versions');
              versions.append(node('h2', '版本记录'));
              for (const record of project.records.filter(item => item.kind === 'script' && item.result?.segments?.length).reverse()) {
                const version = button(`剧本 v${record.result.version} · ${record.id === project.confirmed_script_id ? '已确认' : '草稿'}`, () => {
                  flow.showVersions = false;
                  openArtifact(record);
                });
                version.disabled = record.id === item.id;
                versions.append(version);
              }
              detail.append(versions);
            }
            detail.append(reader.body);
          } else detail.append(scriptPanel(item, {...settings, storyboard}));
        }
        else if (item.kind === 'text') detail.append(textPanel(item, {...settings, showStoryboard: () => choose('storyboard'),
          rewrite: idle && canGenerate && current ? key => {
            setTarget(flow, 'text', item, {field: key});
            renderAll();
            document.getElementById('chatInput').focus();
          } : null}));
        else {
          const inEditor = unified && !flow.example && !flow.archive;
          const boardOptions = {...settings, changes, sample: flow.example, editShot: flow.promptEdit,
          canConfirm: settings.canConfirm && !inEditor,
          editor: inEditor && current && !item.result.question ? boardUrl(item) : null,
          sourceVersion: sourceScript?.result?.version,
          showPrompts: flow.promptVisibility?.get(item.id) ?? !unified,
          setShowPrompts: open => { (flow.promptVisibility ??= new Map()).set(item.id, open); },
          viewedShot: flow.viewedShots.get(item.id), viewShot: id => { flow.viewedShots.set(item.id, id); },
          editPrompts: editable && idle && current ? id => {
            flow.boardAdvanced = true;
            const shotDraft = draftKey(item, id);
            if (!flow.revisionDrafts.has(shotDraft)) {
              saveRevisionDraft(flow, shotDraft, {revision: project.revision});
            }
            flow.promptEdit = id;
            renderAll();
            document.getElementById('inline-creation-detail')?.scrollIntoView({block: 'nearest'});
          } : null,
          askDirector: canGenerate && idle && current ? id => {
            flow.readingTalk = true;
            setTarget(flow, 'storyboard', item, {shotId: id});
            renderAll();
            document.getElementById('chatInput').focus();
          } : null,
          onDispose: dispose => { disposePreview = dispose; }};
          if (unified && flow.reading && !flow.boardAdvanced) {
            const reader = readBoard(item, {...boardOptions, title: project.title, approved, onView: boardOptions.viewShot,
              share: !flow.example && !flow.archive ? shot => copy(new URL(workbenchUrl({project: project.id, board: item.id, shot}), location.origin).href) : null,
              detail: !flow.archive ? () => { flow.boardAdvanced = true; (flow.promptVisibility ??= new Map()).set(item.id, true); renderAll(); } : null});
            view.readingAction = reader.action;
            view.readingMenu = reader.menu;
            detail.append(reader.body);
          } else {
            detail.append(storyboardPanel(item, boardOptions));
            if (boardOptions.editor) detail.append(link('进入改分镜', boardOptions.editor));
          }
        }
        view.thread.append(detail);
      }
      if (project.confirmed_script_id && (!project.storyboard || project.storyboard_needs_confirmation) &&
          (!unified || (!flow.reading && !latest(flow, 'storyboard')))) {
        const next = node('section', '', 'director-reply studio-question');
        next.append(node('h2', '剧本已确认，接下来想做什么？', 'font-serif text-lg'));
        const choices = node('div', '', 'studio-actions');
        for (const [label, kind] of [[unified ? '生成分镜' : '先看分镜', 'storyboard'], ['直接文字创作', 'text']]) {
          const control = button(label, () => choose(kind), kind === 'storyboard');
          control.disabled = !latest(flow, kind) && (!idle || !canGenerate);
          choices.append(control);
        }
        if (idle && canGenerate) choices.append(button('继续修改剧本', () => {
          setTarget(flow, 'script', latest(flow, 'script'));
          renderAll();
          document.getElementById('chatInput').focus();
        }));
        next.append(choices);
        view.thread.append(next);
      } else if (!unified && project.idea && !history.length && idle && canGenerate) {
        view.thread.append(button('生成剧本', () => choose('script'), true));
      }
    }
    const opened = unified && flow.reading && view.thread.querySelector('.studio-reading-section');
    if (opened) {
      const toolbar = node('nav', '', 'studio-reading-toolbar max-w-3xl mx-auto');
      toolbar.setAttribute('aria-label', '项目成果');
      const back = button('返回对话', () => {
        const {conversationScroll, readingOrigin} = flow;
        flow.reading = false;
        flow.readingTalk = false;
        flow.scriptEdit = flow.scriptOpen = null;
        flow.selected = flow.promptEdit = null;
        flow.edit = false;
        setTarget(flow, flow.kind, latest(flow, flow.kind));
        if (currentRoute().shot) updateRoute(stageUrl('chat'), {replace: true, notify: false});
        renderAll();
        scroll.scrollTop = conversationScroll ?? 0;
        if (readingOrigin) view?.thread.querySelector(`[data-artifact="${CSS.escape(readingOrigin)}"] button`)?.focus({preventScroll: true});
      });
      back.classList.add('studio-reading-back');
      toolbar.append(back, view.readingMenu || node('span', project.title, 'studio-reading-project'));
      readingNav.replaceChildren(toolbar);
      view.thread.replaceChildren(opened);
    } else {
      readingNav.replaceChildren();
    }
    scroll.scrollTop = top;
  }
  const input = document.getElementById('chatInput');
  input.disabled = !idle || (Boolean(project) && !canGenerate);
  const target = project?.records?.find(item => item.id === flow.targetId);
  const targetVersion = target?.result?.version;
  const targetShot = target?.result?.shots?.findIndex(shot => shot.id === flow.shotId);
  const targetLabel = flow.segmentIndex != null ? (target?.result?.segments?.[flow.segmentIndex]?.label || `第 ${flow.segmentIndex + 1} 段`) :
    targetShot >= 0 ? '第 ' + (targetShot + 1) + ' 镜' : copyFields[flow.field] || kinds[flow.kind];
  const outdated = Boolean(idle && target && target !== latest(flow, flow.kind));
  const composerState = JSON.stringify([target?.id, targetVersion, targetLabel, flow.kind, outdated]);
  if (view.composerState !== composerState) {
    view.composerState = composerState;
    composerTarget.replaceChildren();
    const scoped = flow.shotId || flow.field || flow.segmentIndex != null;
    if (target) composerTarget.append(node('span', (unified && !scoped ? '对话参考：' : '当前修改：') + targetLabel + (targetVersion ? ' · v' + targetVersion : '')));
    else if (!unified) composerTarget.append(node('span', '当前任务：' + kinds[flow.kind]));
    if (outdated) composerTarget.append(button('打开最新版本', () => choose(flow.kind)));
  }
  const focusedReader = Boolean(unified && flow.reading && view.thread.querySelector('.studio-reading-section'));
  chatStage.toggleAttribute('data-reading-view', focusedReader);
  readingNav.hidden = !focusedReader;
  if (focusedReader && flow.startReading) {
    scroll.scrollTop = 0;
    flow.startReading = false;
  }
  if (focusedReader && flow.linkedShot) {
    view.thread.querySelector(`[data-reading-shot="${CSS.escape(flow.linkedShot)}"] > details > summary`)?.scrollIntoView({block: 'start'});
    flow.linkedShot = null;
  }
  const reading = focusedReader && !flow.readingTalk;
  composer.hidden = reading || flow.archive;
  composerTarget.hidden = reading || flow.archive || (unified && !composerTarget.childElementCount);
  if (reading && view.readingAction) {
    view.readingAction.classList.add('reading-primary');
    if (readingAction.firstElementChild !== view.readingAction) readingAction.replaceChildren(view.readingAction);
  } else readingAction.replaceChildren();
  readingAction.hidden = !readingAction.childElementCount;
  if (outdated && !unified) input.disabled = true;
  input.placeholder = target === currentScript && target?.result.question ? '也可以在这里输入你的答案…' :
    flow.shotId || flow.field || flow.segmentIndex != null ? '说说想怎么改「' + targetLabel + '」' : unified ? '和导演聊怎么拍…' :
    project?.records?.length ? '说说想怎么改' + kinds[flow.kind] + '…' : '今天想拍什么？';
  document.getElementById('btnSendChat').disabled = input.disabled;
  const sent = flow.sent || (generation?.uncertain ? generation.payload.instruction : '');
  const statusState = JSON.stringify([sent, active?.id, active?.kind, checking, flow.busy,
    flow.statusUnavailable, generation?.uncertain, generation?.key, canGenerate, flow.error, flow.success]);
  if (view.statusState === statusState) return;
  view.statusState = statusState;
  view.status.replaceChildren();
  view.status.hidden = !(sent || active || checking || flow.busy || generation?.uncertain || flow.error || flow.success);
  if (sent && !active) view.status.append(node('p', sent, 'studio-user-note'));
  if (flow.busy || checking || active) {
    const waiting = checking || flow.statusUnavailable ? '还在确认这次生成的状态，请稍等…' :
      active?.mode === 'director' ? '导演正在想…' : '导演正在生成' + kinds[active?.kind] + '…';
    view.status.append(thinkingIndicator(flow.busy || waiting));
  } else if (generation?.uncertain) {
    const status = node('div', '', 'director-reply studio-question');
    const text = node('p', '暂时无法确认结果。可以重新查询，或用同一个请求重试。');
    text.setAttribute('role', 'status');
    const options = node('div', '', 'studio-actions');
    options.append(button('重新查询结果', () => {
      checkReceipt(generation);
      renderAll();
    }));
    if (canGenerate) options.append(button('重试原请求', () => {
      void generate(flow, generation.payload.kind, generation.payload.instruction, renderAll, generation.payload);
    }));
    status.append(text, options);
    view.status.append(status);
  }
  if (flow.error || flow.success) {
    const status = node('p', flow.error || flow.success, 'studio-status');
    status.setAttribute('role', 'status');
    view.status.append(status);
  }
}
