// Points every "Download" button straight at the installer for this platform,
// taken from the latest GitHub release. Until the release data arrives (or if
// the request fails) the buttons keep their fallback link to the release page.
(() => {
  const API = 'https://api.github.com/repos/carlolomello/CharlieCode/releases/latest';
  const buttons = document.querySelectorAll('[data-download="auto"]');
  if (!buttons.length) return;

  const ua = navigator.userAgent;
  const isWindows = /Windows/i.test(ua);
  const isMac = /Mac/i.test(ua);

  function pick(assets) {
    const find = (pattern) => assets.find((asset) => pattern.test(asset.name));
    if (isWindows) return find(/Setup-.*\.exe$/i);
    if (isMac) return find(/arm64\.dmg$/i) || find(/-[0-9][^/]*\.dmg$/i);
    return null;
  }

  function apply(href) {
    for (const button of buttons) button.href = href;
  }

  if (!isWindows && !isMac) return;

  fetch(API, { headers: { Accept: 'application/vnd.github+json' } })
    .then((response) => (response.ok ? response.json() : null))
    .then((release) => {
      if (!release || !Array.isArray(release.assets)) return;
      const asset = pick(release.assets);
      if (asset && asset.browser_download_url) apply(asset.browser_download_url);
    })
    .catch(() => {});
})();
