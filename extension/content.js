// OpenChat mikrofon kısayolu — sayfa köprüsü.
// Arka plandan gelen komutu sayfaya aynı-origin postMessage ile iletir; sayfa kaynağı ve komutu doğrular.
const OC_COMMANDS = ['toggle-mic', 'mic-on', 'mic-off'];
chrome.runtime.onMessage.addListener(msg => {
  if (msg && msg.type === 'openchat-cmd' && OC_COMMANDS.includes(msg.cmd)) {
    window.postMessage({ source: 'openchat-ext', cmd: msg.cmd }, location.origin);
  }
});
