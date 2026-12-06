import { goToStage } from '../../app/router.js';
import { state } from '../../app/state.js';

export function takeIdeaToChat(idea) {
  if (state.creationFlow) state.creationFlow.reading = false;
  goToStage('chat');
  const input = document.getElementById('chatInput');
  input.value = [input.value.trim(), idea].filter(Boolean).join('\n\n');
  input.dispatchEvent(new Event('input', {bubbles: true}));
  input.focus({preventScroll: true});
}
