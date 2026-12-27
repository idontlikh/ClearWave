window.CW_API = (() => {
  const LOCAL_KEY = 'clearwave_projects_local_v1';

  function toast(msg, isErr = false) {
    let wrap = document.getElementById('toastWrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'toastWrap';
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = 'toast' + (isErr ? ' err' : '');
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  async function call(payload) {
    try {
      const r = await fetch(window.CW_CONFIG.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await r.json();
      if (data.fallback || !r.ok) throw new Error('fallback');
      return data;
    } catch {
      const list = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
      if (payload.action === 'listProjects') return { success: true, projects: list, local: true };
      if (payload.action === 'saveProject') {
        const rec = { ...payload.project, id: payload.project.id || 'CW-' + Date.now(), createdAt: new Date().toISOString() };
        list.unshift(rec);
        localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
        return { success: true, project: rec, projects: list, local: true };
      }
      if (payload.action === 'deleteProject') {
        const next = list.filter(x => x.id !== payload.id);
        localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
        return { success: true, projects: next, local: true };
      }
      return { success: false, error: 'Storage error' };
    }
  }

  return { toast, call };
})();
