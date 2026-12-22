/* The session's right panel: the call and the chat as two tabs, a column on wide screens and a mini window on narrow ones.
   It opens on the call; the chat tab only hides the call section, so the peer's sound keeps playing.
   Collapsing is remembered between visits, the tab is not. */
(() => {
  'use strict';

  const COLLAPSED_KEY = 'easyclass.sessionCallCollapsed';
  const TABS = ['call', 'chat'];

  // The library preview also uses the mini panel, without creating a live call.
  const wide = window.matchMedia('(min-width: 981px)');
  function sizePanel() {
    document.body.classList.toggle('lesson-call-compact', !wide.matches);
  }
  wide.addEventListener('change', sizePanel);
  sizePanel();

  function readCollapsed() {
    try {
      return window.localStorage.getItem(COLLAPSED_KEY) === '1';
    } catch (_error) {
      return false;
    }
  }

  function writeCollapsed(collapsed) {
    try {
      window.localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
    } catch (_error) {
      // The panel still opens and closes; only the next visit forgets the choice.
    }
  }

  // role is 'teacher' or 'student'; notify(text) shows the lesson page's toast; group says the session is a group's.
  // Returns what the lesson socket feeds in: call presence and chat messages, a chat sync after each snapshot,
  // and whether a group student is waiting for a place.
  function create({ sessionId, role, notify, group = false }) {
    const byId = id => document.getElementById(id);
    const panel = byId('call-panel');
    const toggle = byId('call-toggle');
    const toggleLabel = byId('call-toggle-label');
    const toggleBadge = byId('call-toggle-badge');
    const tabBadge = byId('chat-tab-badge');
    const tabs = { call: byId('call-tab'), chat: byId('chat-tab') };
    const sections = { call: byId('call-section'), chat: byId('chat-section') };
    let tab = 'call';
    let unread = 0;
    let waiting = false;
    let callState = { joined: false, peerIn: false, peerName: '' };

    function render() {
      const open = !panel.hidden;
      document.body.classList.toggle('lesson-call-open', open);
      document.body.classList.toggle('lesson-chat-open', open && tab === 'chat');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.dataset.call = callState.joined ? 'joined' : (callState.peerIn ? 'peer' : '');
      toggleLabel.textContent = callState.joined ? 'В звонке' : 'Звонок';
      toggle.title = !callState.joined && callState.peerIn ? `${callState.peerName} уже в звонке` : toggleLabel.textContent;
      TABS.forEach(name => {
        tabs[name].setAttribute('aria-selected', String(tab === name));
        tabs[name].tabIndex = tab === name ? 0 : -1;
        sections[name].hidden = tab !== name;
      });
      const count = unread > 99 ? '99+' : (unread ? String(unread) : '');
      tabBadge.hidden = !unread;
      tabBadge.textContent = count;
      // The tab shows the count while the panel is open; the header button only while it is collapsed.
      toggleBadge.hidden = !unread || open;
      toggleBadge.textContent = count;
      toggle.setAttribute('aria-label', unread && !open ? `${toggleLabel.textContent}, новых сообщений: ${count}` : toggleLabel.textContent);
    }

    const chat = window.CallChat.create({
      container: sections.chat, params: { role },
      endpoint: `/api/sessions/${sessionId}/chat`,
      onUnread: count => { unread = count; render(); },
    });
    const call = window.SessionCall.create({
      sessionId, role, notify, group,
      onState: state => { callState = state; render(); },
    });

    // Each section learns whether it is on screen: the chat counts unread messages, the call closes its menus.
    function show() {
      const open = !panel.hidden;
      call.setVisible(open && tab === 'call');
      chat.setVisible(open && tab === 'chat');
      render();
    }

    function setCollapsed(collapsed) {
      const hadFocus = panel.contains(document.activeElement);
      panel.hidden = collapsed;
      writeCollapsed(collapsed);
      show();
      if (collapsed && hadFocus) toggle.focus();
    }

    // A group student without a place in the lesson can neither chat nor call: the panel and its button step aside.
    function setWaiting(value) {
      if (value === waiting) return;
      waiting = value;
      toggle.hidden = waiting;
      panel.hidden = waiting || readCollapsed();
      show();
    }

    function select(name, focus = false) {
      tab = name;
      show();
      if (focus) tabs[name].focus();
    }

    toggle.hidden = false;
    toggle.addEventListener('click', () => setCollapsed(!panel.hidden));
    byId('call-panel-collapse').addEventListener('click', () => setCollapsed(true));
    TABS.forEach(name => tabs[name].addEventListener('click', () => select(name)));
    byId('call-panel-tabs').addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      select(event.key === 'Home' ? 'call' : event.key === 'End' ? 'chat' : TABS[(TABS.indexOf(tab) + 1) % TABS.length], true);
    });

    panel.hidden = readCollapsed();
    show();

    return { presence: call.presence, disableCall: call.disable, collapseStage: call.collapseStage, receiveChat: message => chat.receive(message), syncChat: chat.sync, setWaiting };
  }

  window.SessionPanel = { create };
})();
