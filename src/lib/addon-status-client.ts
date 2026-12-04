type StatusResult = { status: string; message?: string; checkedAt?: string; metadata?: { version?: string; resources?: string[]; languages?: string[]; configurationRequired?: boolean } };
const labels: Record<string, string> = { catalog: 'Catalogs', meta: 'Metadata', stream: 'Playback sources', subtitles: 'Subtitles' };
for (const panel of document.querySelectorAll<HTMLElement>('[data-addon-status]')) {
  const slug = panel.dataset.addonSlug || '';
  const button = panel.querySelector<HTMLButtonElement>('[data-check-addon]');
  const message = panel.querySelector<HTMLElement>('[data-status-message]');
  const checked = panel.querySelector<HTMLElement>('[data-checked-at]');
  const facts = panel.querySelector<HTMLElement>('[data-manifest-facts]');
  const alternatives = panel.querySelector<HTMLElement>('.addon-status__alternatives');
  const key = `sam.addon-status.v1:${slug}`;
  function display(result: StatusResult) {
    if (!message) return;
    panel.dataset.availability = result.status;
    message.textContent = result.status === 'active' ? 'Manifest reachable. Streams and other features have not been tested.'
      : ['inactive', 'invalid'].includes(result.status) ? 'Manifest unavailable or invalid. Check similar addons on the addon page.'
      : result.message || 'Could not confirm availability. Try again later.';
    if (alternatives) alternatives.hidden = !['inactive', 'invalid'].includes(result.status);
    if (checked && result.checkedAt) checked.textContent = `Last checked: ${new Date(result.checkedAt).toLocaleString()}`;
    const meta = result.metadata;
    if (facts) facts.textContent = meta
      ? `Provides: ${meta.resources?.map(resource => labels[resource] || resource).join(', ') || 'Not declared'}.${meta.languages?.length ? ` Language declared by addon: ${meta.languages.join(', ')}.` : ''} Setup: ${meta.configurationRequired ? 'Configuration required; check developer instructions for account or key requirements' : 'Account or key requirements not verified'}. Version: ${meta.version || 'Not declared'}.`
      : 'Features, languages and account requirements have not been verified. Check the addon description and developer instructions.';
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved && Date.now() - Date.parse(saved.checkedAt) < 15 * 60 * 1000) display(saved);
  } catch { /* Storage is optional. */ }
  button?.addEventListener('click', async () => {
    if (!button || !message) return;
    button.disabled = true;
    message.textContent = 'Checking public manifest…';
    try {
      const response = await fetch(`/blog/api/addon-status?slug=${encodeURIComponent(slug)}`, { signal: AbortSignal.timeout(40000), headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error('status_unavailable');
      const result = await response.json();
      display(result);
      try { sessionStorage.setItem(key, JSON.stringify(result)); } catch { /* Storage is optional. */ }
    } catch { display({ status: 'unknown', message: 'Status service unavailable. Try again later.', checkedAt: new Date().toISOString() }); }
    finally { button.disabled = false; }
  });
}
