import DOMPurify from 'dompurify';
import { marked } from 'marked';

export const homepageIdeaKey = 'director-homepage-idea';

export function scrollChatToEnd(behavior = 'instant') {
  if (!document.getElementById('stage-chat').clientHeight) return;
  const scroller = matchMedia('(max-width: 1023px)').matches
    ? document.scrollingElement : document.getElementById('chatScroll');
  scroller.scrollTo({top: scroller.scrollHeight, behavior});
}

const markdownOptions = {breaks: true};
const safeMarkup = {
  ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'del', 'a', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
  ALLOWED_ATTR: ['href', 'title', 'start', 'align'],
  ALLOW_DATA_ATTR: false,
};

export function markdownHtml(text, inline = false) {
  const html = inline ? marked.parseInline(text || '', markdownOptions) : marked.parse(text || '', markdownOptions);
  return DOMPurify.sanitize(html, safeMarkup);
}

export function thinkingIndicator(message) {
  const status = document.createElement('div');
  status.className = 'director-thinking';
  status.setAttribute('role', 'status');
  const orb = document.createElement('span');
  orb.className = 'director-thinking-orb';
  orb.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.textContent = message;
  status.append(orb, label);
  return status;
}

export function bindEnterToSend(input, send) {
  let composing = false;
  input.enterKeyHint = 'send';
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.repeat || event.isComposing || composing || event.keyCode === 229) return;
    event.preventDefault();
    send();
  });
}
